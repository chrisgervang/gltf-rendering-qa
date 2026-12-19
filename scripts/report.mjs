// Builds the report page from what is already in the project: the tracker and issue drafts in
// issues/, the case files in cases/, and the images and numbers in results/. Nothing is rendered
// or measured here; run `npm run qa` first when a case changes.
//
// Writes two files with the same content:
//   report/index.html  a page fragment (no doctype, html, head or body tags) whose images are at
//                      results/..., for a host that wraps the fragment and serves results/ beside it
//   report/local.html  a complete document whose images are at ../results/..., to open from disk
// and report/files.json, the list of image files the page refers to.

import {existsSync, mkdirSync, openSync, readSync, closeSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {posix, resolve} from 'node:path';
import {Marked} from 'marked';
import {ROOT} from './aliases.mjs';
import {listCaseIds} from './cases.mjs';

const ASSET = '@@ASSET@@'; // replaced by each output's path to the project root
const NOISE = 0.001; // differences at or below this are run-to-run noise (README, "Reading a result")
const BACKEND_NAMES = {webgl: 'WebGL', webgpu: 'WebGPU'};

const read = path => readFileSync(resolve(ROOT, path), 'utf8');
const readJSON = path => JSON.parse(read(path));
const exists = path => existsSync(resolve(ROOT, path));
const esc = text =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = value => (value === 0 ? '0' : value < 0.001 ? value.toFixed(5) : value.toFixed(3));
const slug = text =>
  text
    .replace(/<[^>]+>/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\- ]/g, '')
    .trim()
    .replace(/ +/g, '-');

// ---------- inputs

const issueIds = readdirSync(resolve(ROOT, 'issues'))
  .filter(name => name.endsWith('.md') && name !== 'TRACKER.md')
  .map(name => name.replace(/\.md$/, ''));
const trackerSource = read('issues/TRACKER.md');
const versions = readJSON('versions.json');
/** Issue draft id to the URL of the issue filed upstream for it. */
const filed = exists('issues/filed.json') ? readJSON('issues/filed.json') : {};
/** Issue draft id to the URL of the pull request opened upstream for it. */
const pulls = exists('issues/pulls.json') ? readJSON('issues/pulls.json') : {};

/** Where the tracker first links each issue draft: section 1 to 3, and the row number or letter. */
function readTrackerOrder() {
  const order = new Map();
  let section = 0;
  let letter = '';
  for (const line of trackerSource.split('\n')) {
    const h2 = line.match(/^## (\d+)\./);
    if (h2) section = Number(h2[1]);
    const h3 = line.match(/^### ([A-Z])\./);
    if (h3) letter = h3[1];
    if (section < 1 || section > 3) continue;
    const row = line.match(/^\| (\d+) \|/);
    for (const link of line.matchAll(/\]\(([a-z0-9-]+)\.md\)/g)) {
      const id = link[1];
      if (!issueIds.includes(id) || order.has(id)) continue;
      const status = section === 1 ? 'fix' : section === 2 ? 'decision' : 'open';
      const label = section === 1 ? `Fix ${row ? row[1] : ''}`.trim() : section === 2 ? `Decision ${letter}` : 'No fix yet';
      order.set(id, {status, label, position: order.size});
    }
  }
  return order;
}
const trackerOrder = readTrackerOrder();
const orderedIssueIds = [...issueIds].sort((a, b) => {
  const pa = trackerOrder.get(a)?.position ?? 1e6;
  const pb = trackerOrder.get(b)?.position ?? 1e6;
  return pa - pb || a.localeCompare(b);
});

/** The issue draft a case belongs to: the longest draft name the case id starts with. */
function issueOfCase(caseId) {
  return issueIds
    .filter(id => caseId === id || caseId.startsWith(`${id}-`))
    .sort((a, b) => b.length - a.length)[0];
}

function pngSize(path) {
  const fd = openSync(resolve(ROOT, path), 'r');
  const header = Buffer.alloc(24);
  readSync(fd, header, 0, 24, 0);
  closeSync(fd);
  return {width: header.readUInt32BE(16), height: header.readUInt32BE(20)};
}

// ---------- markdown

const assets = new Set();
const useAsset = path => {
  assets.add(path);
  return `${ASSET}${path}`;
};

/** A renderer for one markdown file in issues/. `shift` moves heading levels down. */
function markdown(shift, {headingIds = false} = {}) {
  const md = new Marked({gfm: true});
  md.use({
    renderer: {
      heading(text, level) {
        const tag = `h${Math.min(6, level + shift)}`;
        return `<${tag}${headingIds ? ` id="${slug(text)}"` : ''}>${text}</${tag}>\n`;
      },
      html(html) {
        return esc(html);
      },
      link(href, title, text) {
        if (/^https?:/.test(href)) return `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>`;
        if (href.startsWith('#')) return `<a href="${esc(href)}">${text}</a>`;
        const path = posix.normalize(posix.join('issues', href));
        if (path.startsWith('results/') && exists(path)) {
          return `<a href="${useAsset(path)}" target="_blank" rel="noopener">${text}</a>`;
        }
        const draft = path.match(/^issues\/([A-Za-z0-9-]+)\.md$/);
        if (draft && issueIds.includes(draft[1])) return `<a href="#${draft[1]}">${text}</a>`;
        if (draft && draft[1] === 'TRACKER') return `<a href="#tracker">${text}</a>`;
        return `<span class="path" title="${esc(path)} in the project">${text}</span>`;
      },
      table(header, body) {
        return `<div class="scroll"><table><thead>${header}</thead><tbody>${body}</tbody></table></div>\n`;
      }
    }
  });
  return source => md.parse(source);
}

function splitDraft(source) {
  const lines = source.split('\n');
  const title = (lines.find(line => line.startsWith('# ')) ?? '# (untitled)').slice(2).trim();
  const body = lines.slice(lines.findIndex(line => line.startsWith('# ')) + 1).join('\n');
  const start = body.search(/^## Summary\s*$/m);
  if (start === -1) return {title, summary: '', rest: body};
  const afterHeading = body.indexOf('\n', start) + 1;
  const next = body.slice(afterHeading).search(/^## /m);
  const end = next === -1 ? body.length : afterHeading + next;
  return {title, summary: body.slice(afterHeading, end).trim(), rest: (body.slice(0, start) + body.slice(end)).trim()};
}

// ---------- cases

function figure(path, caption, {open = true, wide = true} = {}) {
  const {width, height} = pngSize(path);
  const src = useAsset(path);
  const image = `<a href="${src}" target="_blank" rel="noopener"><img src="${src}" width="${width}" height="${height}" loading="lazy" decoding="async" alt="${esc(caption.replace(/<[^>]+>/g, ''))}"></a>`;
  if (!open) return `<details class="quiet"><summary>${caption}</summary><figure class="fig">${image}</figure></details>`;
  return `<figure class="fig${wide ? ' wide' : ''}">${image}<figcaption>${caption}</figcaption></figure>`;
}

function timingTable(caseId) {
  const path = `results/${caseId}/timing.json`;
  if (!exists(path)) return '';
  const timing = readJSON(path);
  const rows = [];
  for (const [backend, data] of Object.entries(timing.backends ?? {})) {
    const {before, after, afterOverBefore} = data.summary ?? {};
    if (!before || !after) continue;
    rows.push(
      `<tr><td>${BACKEND_NAMES[backend]}</td><td class="num">${before.drawsPerFrame.toLocaleString('en-US')}</td>` +
        `<td class="num">${before.medianOfRoundMedians} ms</td><td class="num">${after.medianOfRoundMedians} ms</td>` +
        `<td class="num">${afterOverBefore.toFixed(2)}</td></tr>`
    );
  }
  if (!rows.length) return '';
  const load = timing.machine?.loadavgAtStart?.[0];
  return (
    `<p class="tablenote">Main-thread time per frame, with before and after interleaved over ${timing.spec.rounds} rounds.` +
    (load ? ` The 1-minute load average was ${load} on ${timing.machine.cpus} cores at the start.` : '') +
    `</p><div class="scroll"><table><thead><tr><th>Backend</th><th class="num">Draws per frame</th><th class="num">before</th><th class="num">after</th><th class="num">after / before</th></tr></thead>` +
    `<tbody>${rows.join('')}</tbody></table></div>`
  );
}

function renderCase(caseId) {
  const spec = readJSON(`cases/${caseId}.json`);
  const resultPath = `results/${caseId}/result.json`;
  const result = exists(resultPath) ? readJSON(resultPath) : {backends: {}};
  const dir = `results/${caseId}`;
  const isFix = spec.branch !== null;
  const backends = Object.keys(result.backends);
  const parts = [];
  const differences = {};

  if (isFix) {
    const changed = backends.filter(b => (result.backends[b].rmse ?? 0) > NOISE);
    backends.forEach((backend, index) => {
      const rmse = result.backends[backend].rmse;
      if (rmse === undefined || !exists(`${dir}/${backend}-sheet.png`)) return;
      differences[backend] = rmse;
      const name = BACKEND_NAMES[backend];
      const diff = exists(`${dir}/${backend}-diff.png`)
        ? ` · <a href="${useAsset(`${dir}/${backend}-diff.png`)}" target="_blank" rel="noopener">difference image</a>`
        : '';
      const isChanged = changed.includes(backend);
      const open = isChanged || (changed.length === 0 && index === 0);
      const caption = isChanged
        ? `<b>${name}</b> · before and after differ by ${fmt(rmse)}${diff}`
        : `<b>${name}</b> · unchanged (difference ${fmt(rmse)})`;
      parts.push(figure(`${dir}/${backend}-sheet.png`, caption, {open}));
      if (isChanged && exists(`${dir}/${backend}-sheet-crop.png`)) {
        const crop = result.backends[backend].rmseCrop;
        parts.push(figure(`${dir}/${backend}-sheet-crop.png`, `<b>${name}</b> · enlarged crop${crop === undefined ? '' : `, differs by ${fmt(crop)}`}`));
      }
    });
  } else {
    const singles = [];
    for (const backend of backends) {
      const name = BACKEND_NAMES[backend];
      const run = result.backends[backend].before ?? {};
      if (exists(`${dir}/${backend}-reference-sheet.png`)) {
        parts.push(figure(`${dir}/${backend}-reference-sheet.png`, `<b>${name}</b> · master beside the screenshot shipped with the model`));
      } else if (exists(`${dir}/${backend}-before.png`)) {
        singles.push(figure(`${dir}/${backend}-before.png`, `<b>${name}</b> · master`, {wide: false}));
      } else {
        const message = String(run.error ?? 'no image and no error recorded').split('\n')[0];
        parts.push(`<p class="pageerror"><b>${name}</b> · the page reported: ${esc(message)}</p>`);
      }
    }
    if (singles.length) parts.push(`<div class="pair">${singles.join('')}</div>`);
  }

  const across = [];
  for (const variant of ['before', 'after']) {
    const path = `${dir}/backends-${variant}-sheet.png`;
    if (!exists(path)) continue;
    const rmse = result.rmseBackends?.[variant];
    across.push(
      figure(path, `WebGL beside WebGPU, ${variant === 'before' ? 'master' : 'with the fix'}${typeof rmse === 'number' ? ` (differ by ${fmt(rmse)})` : ''}`, {open: false})
    );
  }

  return {
    spec,
    isFix,
    differences,
    backends,
    html:
      `<section class="case" id="case-${caseId}">` +
      `<h4>${esc(spec.title)}</h4>` +
      `<p class="caseid"><code>${caseId}</code> · ${esc(spec.model.split('/')[0])} · <code>npm run qa -- --case ${caseId}</code></p>` +
      `<p class="review">${esc(spec.review)}</p>` +
      parts.join('') +
      timingTable(caseId) +
      across.join('') +
      `</section>`
  };
}

function patchOf(issueId, repo) {
  const path = `patches/${repo}/${issueId}.patch`;
  if (!exists(path)) return '';
  // Only each commit's subject and its diff: no mail headers, message bodies or trailers.
  const kept = [];
  let inDiff = false;
  let subject = false;
  for (const line of read(path).split('\n')) {
    if (/^From [0-9a-f]{40} /.test(line) || line === '-- ') inDiff = false;
    else if (line.startsWith('diff --git ')) inDiff = true;
    if (inDiff) kept.push(line);
    else if (line.startsWith('Subject: ')) {
      kept.push(`# ${line.slice(9).replace(/^\[PATCH[^\]]*\] /, '')}`);
      subject = true;
      continue;
    } else if (subject && line.startsWith(' ')) {
      kept[kept.length - 1] += line; // a long subject continues on the next line
      continue;
    }
    subject = false;
  }
  const text = kept.join('\n').trim();
  const added = (text.match(/^\+(?!\+\+)/gm) ?? []).length;
  const removed = (text.match(/^-(?!--)/gm) ?? []).length;
  return `<details class="more"><summary>Patch (<code>${path}</code>, +${added} −${removed})</summary><pre class="patch">${esc(text)}</pre></details>`;
}

// ---------- issues

const casesByIssue = new Map(issueIds.map(id => [id, []]));
const orphanCases = [];
for (const caseId of listCaseIds()) {
  const issue = issueOfCase(caseId);
  if (issue) casesByIssue.get(issue).push(caseId);
  else orphanCases.push(caseId);
}
if (orphanCases.length) throw new Error(`cases without an issue draft: ${orphanCases.join(', ')}`);

const renderDraft = markdown(3);
const issues = orderedIssueIds.map(id => {
  const draft = splitDraft(read(`issues/${id}.md`));
  const caseIds = casesByIssue.get(id).sort((a, b) => (a === id ? -1 : b === id ? 1 : a.localeCompare(b)));
  const cases = caseIds.map(renderCase);
  const repo = cases[0]?.spec.repo ?? (id.startsWith('deck-') || id.startsWith('model-') ? 'deck.gl' : id.startsWith('luma-') ? 'luma.gl' : 'loaders.gl');
  const tracker = trackerOrder.get(id) ?? {status: 'open', label: 'Not in the tracker'};

  const changed = new Set();
  let largest = 0;
  for (const c of cases) {
    for (const [backend, rmse] of Object.entries(c.differences)) {
      if (rmse > NOISE) changed.add(backend);
      largest = Math.max(largest, rmse);
    }
  }
  const shown = new Set(cases.flatMap(c => c.backends));
  const hasFixCase = cases.some(c => c.isFix);
  const backendSet = hasFixCase && changed.size ? changed : shown;
  const backendLabel = backendSet.size === 2 ? 'WebGL and WebGPU' : backendSet.size === 1 ? BACKEND_NAMES[[...backendSet][0]] : '';
  const effect = !cases.length
    ? 'design note'
    : !hasFixCase
      ? 'master only'
      : largest > NOISE
        ? fmt(largest)
        : 'same picture';

  const html =
    `<article class="issue" id="${id}" data-repo="${repo}" data-status="${tracker.status}">` +
    `<header><p class="chips"><span class="chip ${tracker.status}">${esc(tracker.label)}</span><span class="chip repo">${repo}</span>` +
    (backendLabel ? `<span class="chip backend">${backendLabel}</span>` : '') +
    (filed[id] ? `<a class="chip filed" href="${filed[id]}" target="_blank" rel="noopener">${filed[id].replace('https://github.com/', '').replace('/issues/', '#')}</a>` : '') +
    (pulls[id] ? `<a class="chip filed" href="${pulls[id]}" target="_blank" rel="noopener">PR ${pulls[id].replace('https://github.com/', '').replace('/pull/', '#')}</a>` : '') +
    `</p><h3><a href="#${id}">${esc(draft.title)}</a></h3></header>` +
    (draft.summary ? `<div class="summary">${renderDraft(draft.summary)}</div>` : '') +
    cases.map(c => c.html).join('') +
    `<details class="more"><summary>${draft.summary ? 'Full issue draft' : 'Design note'} (<code>issues/${id}.md</code>)</summary><div class="draft">${renderDraft(draft.rest)}</div></details>` +
    patchOf(id, repo) +
    `</article>`;
  return {id, title: draft.title, repo, tracker, backendLabel, effect, caseCount: cases.length, html};
});

// ---------- page

const results = listCaseIds().map(id => readJSON(`results/${id}/result.json`));
const generated = results.map(r => r.generatedAt).sort().at(-1).slice(0, 10);
const browser = results[0].browser.version.replace('/', ' ');
const comparisons = results.reduce((n, r) => n + Object.values(r.backends).filter(b => b.rmse !== undefined).length, 0);
const commit = repo => versions.baseline.libraries[repo].commit.slice(0, 7);
const commitLink = repo =>
  `<a href="https://github.com/visgl/${repo}/commit/${versions.baseline.libraries[repo].commit}" target="_blank" rel="noopener">${repo} <code>${commit(repo)}</code></a>`;

const overviewRows = issues
  .map(
    issue =>
      `<tr data-repo="${issue.repo}" data-status="${issue.tracker.status}"><td><span class="chip ${issue.tracker.status}">${esc(issue.tracker.label)}</span></td>` +
      `<td>${issue.repo}</td><td><a href="#${issue.id}">${esc(issue.title)}</a></td><td>${issue.backendLabel}</td>` +
      `<td class="num">${issue.effect}</td><td class="num">${issue.caseCount || ''}</td></tr>`
  )
  .join('');

const trackerBody = trackerSource.split('\n').slice(trackerSource.split('\n').findIndex(line => line.startsWith('# ')) + 1).join('\n');
const trackerTitle = trackerSource.match(/^# (.*)$/m)[1];
const trackerHtml = markdown(1, {headingIds: true})(trackerBody);

const count = status => issues.filter(issue => issue.tracker.status === status && issue.caseCount).length;
const notes = issues.filter(issue => !issue.caseCount).length;

const head = `<title>glTF Rendering QA</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>
:root {
  --bg: #f6f7f9; --surface: #ffffff; --fg: #171b22; --muted: #5a6473; --line: #dde2e9; --accent: #0b62c4;
  --code-bg: #edf0f4; --mat: #ffffff;
  --fix: #17693f; --fix-bg: #dff3e7; --decision: #8a5200; --decision-bg: #fbecd0; --open: #3f4d63; --open-bg: #e6eaf1;
  --err: #a12622; --err-bg: #fbe6e4;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #0f1216; --surface: #171b21; --fg: #e6e9ee; --muted: #9ba5b3; --line: #2a313b; --accent: #72b4ff;
    --code-bg: #1f252d; --mat: #ffffff;
    --fix: #74d6a0; --fix-bg: #12301f; --decision: #f0c067; --decision-bg: #3a2a0a; --open: #b6c2d4; --open-bg: #222a35;
    --err: #ff9c96; --err-bg: #3a1614; color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --bg: #0f1216; --surface: #171b21; --fg: #e6e9ee; --muted: #9ba5b3; --line: #2a313b; --accent: #72b4ff;
  --code-bg: #1f252d; --mat: #ffffff;
  --fix: #74d6a0; --fix-bg: #12301f; --decision: #f0c067; --decision-bg: #3a2a0a; --open: #b6c2d4; --open-bg: #222a35;
  --err: #ff9c96; --err-bg: #3a1614; color-scheme: dark;
}
body {
  background: var(--bg); color: var(--fg);
  font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
.page {
  max-width: 1180px; margin: 0 auto; padding-block: 32px 72px;
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px));
  display: flex; flex-direction: column; gap: 36px; overflow-wrap: anywhere;
}
h1, h2, h3, h4, h5, h6 { margin: 0; line-height: 1.25; text-wrap: balance; }
h1 { font-size: 30px; letter-spacing: -0.01em; }
h2 { font-size: 21px; padding-bottom: 8px; border-bottom: 1px solid var(--line); }
h3 { font-size: 18px; }
h4 { font-size: 15.5px; }
h5 { font-size: 14.5px; margin-top: 18px; }
h6 { font-size: 13.5px; margin-top: 14px; }
p, ul, ol { margin: 0; }
a { color: var(--accent); text-decoration-thickness: 1px; text-underline-offset: 2px; }
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 0.88em; }
code { background: var(--code-bg); padding: 0.1em 0.35em; border-radius: 4px; overflow-wrap: anywhere; }
pre { background: var(--code-bg); padding: 12px 14px; border-radius: 8px; overflow-x: auto; margin: 0; line-height: 1.45; }
pre code { background: none; padding: 0; font-size: 1em; overflow-wrap: normal; }
.lede { max-width: 72ch; color: var(--muted); font-size: 16px; margin-top: 8px; }
.facts { display: flex; flex-wrap: wrap; gap: 8px 20px; margin-top: 16px; color: var(--muted); font-size: 13.5px; }
.facts b { color: var(--fg); font-weight: 600; }
nav.toc { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 18px; font-size: 14px; }
section.block { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.prose { max-width: 78ch; display: flex; flex-direction: column; gap: 10px; }
.prose ul, .draft ul, .draft ol, .tracker ul, .tracker ol, .summary ul { padding-left: 22px; display: flex; flex-direction: column; gap: 6px; }
.scroll { overflow-x: auto; max-width: 100%; }
table { border-collapse: collapse; font-size: 13.5px; width: 100%; overflow-wrap: break-word; }
.tablenote { color: var(--muted); font-size: 13px; }
th, td { text-align: left; vertical-align: top; padding: 7px 10px; border-bottom: 1px solid var(--line); }
th { font-weight: 600; color: var(--muted); white-space: nowrap; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { display: inline-block; font-size: 12px; font-weight: 600; line-height: 1; padding: 5px 8px; border-radius: 999px; white-space: nowrap; background: var(--open-bg); color: var(--open); }
.chip.fix { background: var(--fix-bg); color: var(--fix); }
.chip.decision { background: var(--decision-bg); color: var(--decision); }
.chip.repo, .chip.backend { background: none; border: 1px solid var(--line); color: var(--muted); font-weight: 500; }
.chip.filed { background: none; border: 1px solid var(--accent); color: var(--accent); text-decoration: none; }
.filters { display: flex; flex-wrap: wrap; gap: 8px 22px; align-items: center; font-size: 13.5px; color: var(--muted); }
.filters .group { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.filters button {
  font: inherit; color: var(--fg); background: var(--surface); border: 1px solid var(--line); border-radius: 999px;
  padding: 4px 11px; cursor: pointer;
}
.filters button[aria-pressed="true"] { background: var(--fg); color: var(--bg); border-color: var(--fg); }
.issues { display: flex; flex-direction: column; gap: 22px; min-width: 0; }
.issue {
  background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 22px;
  display: flex; flex-direction: column; gap: 16px; min-width: 0; scroll-margin-top: 12px;
}
.issue header { display: flex; flex-direction: column; gap: 10px; }
.issue h3 a { color: inherit; text-decoration: none; }
.issue h3 a:hover { text-decoration: underline; }
.summary { max-width: 82ch; display: flex; flex-direction: column; gap: 10px; }
.case { border-top: 1px solid var(--line); padding-top: 16px; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.caseid { color: var(--muted); font-size: 13px; }
.review { max-width: 92ch; font-size: 14px; }
figure { margin: 0; }
.fig { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.fig img { display: block; width: 100%; height: auto; background: var(--mat); border: 1px solid var(--line); border-radius: 6px; }
.fig figcaption { font-size: 13px; color: var(--muted); }
.fig figcaption b { color: var(--fg); }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 14px; }
details > summary { cursor: pointer; font-size: 13.5px; color: var(--muted); }
details.quiet[open] > summary, details.more[open] > summary { margin-bottom: 8px; }
details.more { border-top: 1px solid var(--line); padding-top: 12px; }
.draft, .tracker { display: flex; flex-direction: column; gap: 10px; min-width: 0; font-size: 14px; }
.draft > p, .draft > ul, .draft > ol, .tracker > p, .tracker > ul, .tracker > ol { max-width: 92ch; }
.tracker h3 { margin-top: 22px; font-size: 18px; }
.tracker h4 { margin-top: 14px; }
.patch { max-height: 420px; overflow: auto; font-size: 12.5px; }
.path { border-bottom: 1px dotted var(--muted); }
.pageerror { background: var(--err-bg); color: var(--err); border-radius: 8px; padding: 10px 12px; font-size: 13.5px; overflow-wrap: anywhere; }
.pageerror b { color: inherit; }
.empty { color: var(--muted); }
@media (max-width: 600px) {
  h1 { font-size: 25px; }
  .issue { padding: 16px; border-radius: 10px; }
  th, td { padding: 6px 8px; }
}
</style>
`;

const body = `<div class="page">
<header>
  <h1>glTF rendering QA</h1>
  <p class="lede">This page shows before and after renders of rendering fixes for deck.gl and luma.gl on Khronos glTF test models. deck.gl, luma.gl and loaders.gl run from source at upstream master. Each card links the issue and the pull request opened upstream.</p>
  <p class="facts">
    <span><b>${issues.length - issues.filter(i => !i.caseCount).length}</b> issue drafts</span>
    <span><b>${listCaseIds().length}</b> cases</span>
    <span><b>${comparisons}</b> before and after comparisons</span>
    <span>${commitLink('deck.gl')}</span><span>${commitLink('luma.gl')}</span><span>${commitLink('loaders.gl')}</span>
    <span>models <a href="https://github.com/KhronosGroup/glTF-Sample-Assets/tree/${versions.models.commit}" target="_blank" rel="noopener">glTF-Sample-Assets <code>${versions.models.commit.slice(0, 7)}</code></a></span>
    <span>${esc(browser)} headless, Apple M1 Max</span>
    <span>rendered ${generated} (UTC)</span>
  </p>
  <nav class="toc" aria-label="Sections"><a href="#overview">Overview</a><a href="#issues">Issues and evidence</a><a href="#tracker">Tracker draft</a><a href="#method">Method</a></nav>
</header>

<section class="block" id="overview">
  <h2>Overview</h2>
  <p class="prose">The table follows the tracker's order. It has ${count('fix')} fixes with evidence, ${count('decision')} drafts${notes ? ` and ${notes === 1 ? 'a design note' : `${notes} design notes`}` : ''} that need a decision before a fix can be reviewed, and ${count('open')} findings with no fix yet. "Largest difference" is the largest image difference between before and after over the issue's cases, on a scale from 0 to 1.</p>
  <div class="scroll"><table>
    <thead><tr><th>Tracker</th><th>Repo</th><th>Issue</th><th>Backend</th><th class="num">Largest difference</th><th class="num">Cases</th></tr></thead>
    <tbody>${overviewRows}</tbody>
  </table></div>
</section>

<section class="block" id="issues">
  <h2>Issues and evidence</h2>
  <div class="filters" role="group" aria-label="Filter issues">
    <span class="group" data-filter="status">Status
      <button type="button" data-value="" aria-pressed="true">All</button>
      <button type="button" data-value="fix" aria-pressed="false">Fix</button>
      <button type="button" data-value="decision" aria-pressed="false">Needs a decision</button>
      <button type="button" data-value="open" aria-pressed="false">No fix yet</button>
    </span>
    <span class="group" data-filter="repo">Repo
      <button type="button" data-value="" aria-pressed="true">All</button>
      <button type="button" data-value="deck.gl" aria-pressed="false">deck.gl</button>
      <button type="button" data-value="luma.gl" aria-pressed="false">luma.gl</button>
      <button type="button" data-value="loaders.gl" aria-pressed="false">loaders.gl</button>
    </span>
  </div>
  <div class="issues">${issues.map(issue => issue.html).join('\n')}</div>
  <p class="empty" id="no-match" hidden>No issue matches both filters.</p>
</section>

<section class="block" id="tracker">
  <h2>Tracker draft: ${esc(trackerTitle)}</h2>
  <div class="tracker">${trackerHtml}</div>
</section>

<section class="block" id="method">
  <h2>Method</h2>
  <ul class="prose">
    <li>Each case draws one Khronos test model with deck.gl's <code>ScenegraphLayer</code> in headless Chrome, once per backend, with a fixed camera, light and environment from the case file.</li>
    <li><b>Before</b> is upstream master of all three libraries at the commits above, run from source. <b>After</b> is the same, except that the library the fix belongs to runs from the fix's branch. A fix stacked on another fix uses that fix's branch as its before.</li>
    <li>The difference is the normalized root-mean-square error between the before and after images, on a scale from 0 to 1. ImageMagick computes it with <code>compare -metric RMSE</code>. From run to run, WebGL images are identical and WebGPU images differ by about 0.0001, so a difference at or below ${NOISE} counts as unchanged.</li>
    <li>A case without a fix shows master alone, or master beside the screenshot shipped in the model's folder.</li>
    <li>One machine rendered everything. The six fixes with pull requests passed their library's tests in CI. The other patches have not been run against the libraries' own unit tests. The tracker's last sections list what is not verified and what already exists upstream.</li>
    <li>Run <code>npm run qa -- --case &lt;case id&gt;</code> to rerun a case, and <code>npm run report</code> to rebuild this page.</li>
  </ul>
</section>
</div>
<script>
(function () {
  var state = {status: '', repo: ''};
  var cards = Array.prototype.slice.call(document.querySelectorAll('.issue'));
  var rows = Array.prototype.slice.call(document.querySelectorAll('#overview tbody tr'));
  var empty = document.getElementById('no-match');
  function matches(el) {
    return (!state.status || el.dataset.status === state.status) && (!state.repo || el.dataset.repo === state.repo);
  }
  function apply() {
    var shown = 0;
    cards.forEach(function (card) { card.hidden = !matches(card); if (!card.hidden) shown++; });
    rows.forEach(function (row) { row.hidden = !matches(row); });
    empty.hidden = shown > 0;
    document.querySelectorAll('.filters .group').forEach(function (group) {
      group.querySelectorAll('button').forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.value === state[group.dataset.filter]));
      });
    });
  }
  document.querySelectorAll('.filters button').forEach(function (button) {
    button.addEventListener('click', function () {
      state[button.parentElement.dataset.filter] = button.dataset.value;
      apply();
    });
  });
  function showTarget() {
    var id = location.hash.slice(1);
    var target = id && document.getElementById(id);
    if (!target) return;
    var card = target.closest('.issue');
    if (card && card.hidden) { state.status = ''; state.repo = ''; apply(); }
    var parent = target.closest('details');
    while (parent) { parent.open = true; parent = parent.parentElement.closest('details'); }
    target.scrollIntoView();
  }
  window.addEventListener('hashchange', showTarget);
  showTarget();
})();
</script>
`;

const outDir = resolve(ROOT, 'report');
mkdirSync(outDir, {recursive: true});
const fragment = head + body;
writeFileSync(resolve(outDir, 'index.html'), fragment.replaceAll(ASSET, ''));
writeFileSync(
  resolve(outDir, 'local.html'),
  `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n` +
    `<style>:root{color-scheme:light}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>\n` +
    `${head.replaceAll(ASSET, '../')}</head>\n<body>\n${body.replaceAll(ASSET, '../')}</body>\n</html>\n`
);
writeFileSync(resolve(outDir, 'files.json'), `${JSON.stringify([...assets].sort(), null, 2)}\n`);

const kb = Math.round(Buffer.byteLength(fragment) / 1024);
console.log(`report: ${issues.length - notes} issue drafts, ${listCaseIds().length} cases, ${assets.size} images referenced, ${kb} KB`);
console.log(`  report/index.html (fragment), report/local.html (open this one), report/files.json`);
