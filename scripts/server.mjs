// Starts one Vite dev server for one variant of one case, as a child process with its own
// library roots (see vite.config.mjs). Used by serve.mjs (by hand) and qa.mjs (scripted).

import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {LIBRARIES, ROOT} from './aliases.mjs';
import {rootsForVariant} from './cases.mjs';

export function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

/**
 * Starts Vite for `variant` ('before' | 'after') of case `c`. Resolves to
 * {url, port, checkouts, stop()} once the server answers. `port` 0 picks a free port.
 */
export async function startServer(c, variant, {port = 0, quiet = true} = {}) {
  const {roots, checkouts} = rootsForVariant(c, variant);
  const chosenPort = port || (await freePort());
  const env = {
    ...process.env,
    QA_PORT: String(chosenPort),
    QA_BUILD: JSON.stringify({variant, case: c.id, checkouts})
  };
  for (const {repo, env: name} of LIBRARIES) env[name] = roots[repo];
  const child = spawn(process.execPath, [resolve(ROOT, 'node_modules/vite/bin/vite.js'), '--config', resolve(ROOT, 'vite.config.mjs')], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  const collect = chunk => {
    output += chunk;
    if (!quiet) process.stdout.write(chunk);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const url = `http://127.0.0.1:${chosenPort}/`;
  const stop = () =>
    new Promise(done => {
      if (child.exitCode !== null) return done();
      child.once('exit', () => done());
      child.kill('SIGTERM');
    });

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`vite exited (${child.exitCode}) for ${c.id} ${variant}:\n${output}`);
    try {
      const response = await fetch(url);
      if (response.ok) return {url, port: chosenPort, checkouts, stop, output: () => output};
    } catch {
      // not listening yet
    }
    await new Promise(r => setTimeout(r, 200));
  }
  await stop();
  throw new Error(`vite did not answer on ${url} within 30 s:\n${output}`);
}
