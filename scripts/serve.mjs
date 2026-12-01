// Serves the test page for one case and variant, for looking at it by hand.
//
//   npm run serve -- --case <id> [--variant before|after] [--port 5190]
//
// Prints the page URLs for each backend. Add &interactive to a URL to move the camera and
// read the view state off the page (to choose a case's camera).

import {loadCase} from './cases.mjs';
import {startServer} from './server.mjs';

const arg = name => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const id = arg('case');
if (!id) {
  console.error('usage: npm run serve -- --case <id> [--variant before|after] [--port 5190]');
  process.exit(1);
}
const variant = arg('variant') ?? 'before';
const c = loadCase(id);
const server = await startServer(c, variant, {port: Number(arg('port') ?? 5190), quiet: false});
for (const [repo, checkout] of Object.entries(server.checkouts)) {
  console.log(`${repo.padEnd(11)} ${checkout.branch.padEnd(40)} ${checkout.commit.slice(0, 9)}${checkout.dirty ? ' (dirty)' : ''}`);
}
for (const backend of c.backends) console.log(`${server.url}?case=${id}&backend=${backend}&variant=${variant}`);
const shutdown = () => server.stop().then(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
