// Keeps the site's copy of the Swarnil Design System in step with design.imswarnil.com.
//
//   npm run design:check   says which copied files differ from the live ones. Changes nothing.
//   npm run design:sync    fetches the files listed in design-system.json and writes them.
//
// DESIGN_FROM=http://localhost:4861 takes a build on this computer instead, to try what is not published yet.
//
// Run by hand, never by the build or by CI: a build must give the same site without the network.
// After a sync, look at the diff, rebuild, and look at the page before keeping it.
//
// A stylesheet from the system is plain rules and tokens. One that would make the page fetch
// something (@import, url(), @font-face) is refused: the site's rule is no outside requests. A drawing
// written inside the sheet (url("data:...")) fetches nothing.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(join(root, 'design-system.json'), 'utf8'));
const source = process.env.DESIGN_FROM ?? manifest.source;
const checkOnly = process.argv.includes('--check');
const FETCHES = /@import|url\((?!["']?data:)|@font-face/i;

let different = 0;
let version;
for (const [name, remotePath] of Object.entries(manifest.files)) {
  const address = `${source}/${remotePath}`;
  const response = await fetch(address, { redirect: 'error' });
  if (!response.ok) throw new Error(`${address}: ${response.status}`);
  const type = response.headers.get('content-type') ?? '';
  if (!type.startsWith('text/css')) throw new Error(`${address}: not a stylesheet (${type})`);
  const live = await response.text();
  if (FETCHES.test(live)) throw new Error(`${address}: would fetch another file. Not copied.`);
  if (!live.includes('@layer sw.')) throw new Error(`${address}: not a part of the system.`);
  if (name === 'tokens.css') version = live.match(/Swarnil Design System (\d+\.\d+\.\d+)/)?.[1];

  const file = join(root, manifest.into, name);
  const copy = await readFile(file, 'utf8').catch(() => '');
  if (copy === live) continue;
  different += 1;
  if (checkOnly) {
    console.log(`differs  ${name}`);
  } else {
    await writeFile(file, live);
    console.log(`updated  ${name}`);
  }
}

if (version && version !== manifest.version) {
  console.log(`The live system is ${version}; design-system.json says ${manifest.version}.`);
  console.log('Update "version" and "copied" there once the page has been looked at.');
}
if (different === 0) {
  console.log(`design: all ${Object.keys(manifest.files).length} files match the live system.`);
} else if (checkOnly) {
  console.log(`design: ${different} file(s) differ. Run "npm run design:sync" to copy them.`);
  process.exitCode = 1;
} else {
  console.log(`design: ${different} file(s) updated. Rebuild and look at the page.`);
}
