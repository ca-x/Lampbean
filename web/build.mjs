import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const dependency = path.join(root, 'node_modules/pdfjs-dist');
const vendor = path.join(root, 'assets/pdf');
await mkdir(vendor, { recursive: true });
for (const [src, target] of [
  ['build/pdf.min.mjs','pdf.mjs'], ['build/pdf.worker.min.mjs','worker.mjs'],
  ['web/pdf_viewer.mjs','viewer.mjs'],['web/pdf_viewer.css','viewer.css'],['web/images','images'],
  ['cmaps','cmaps'], ['standard_fonts','standard_fonts'], ['LICENSE','LICENSE']
]) {
  await cp(path.join(dependency, src), path.join(vendor, target), {recursive:true});
}
// The PDF loading task resolves its own worker from this same-origin module.
const runtime = await readFile(path.join(vendor,'pdf.mjs'),'utf8');
await writeFile(path.join(vendor,'pdf.mjs'),runtime.replace(/\/\/# sourceMappingURL=.*$/m,''));
const { build } = await import('esbuild');
await build({stdin:{contents:'export {FluentBundle,FluentResource} from "@fluent/bundle";',resolveDir:root},outfile:path.join(root,'assets/fluent.js'),bundle:true,format:'esm',minify:true,legalComments:'inline'});

// All frontends use one local React/Kumo build and a shared copy of each dependency.
const { build: buildApp } = await import('vite');
await buildApp({ root, configFile: path.join(root, 'vite.config.mjs') });
await import('./app/type/build.mjs');
await mkdir(path.join(root, 'assets/app/licenses'), {recursive:true});
await cp(path.join(root, 'node_modules/kubai-icons-react/LICENSE'), path.join(root, 'assets/app/licenses/Kubai-Icons.txt'));
await cp(path.join(root, 'node_modules/fflate/LICENSE'), path.join(root, 'assets/app/licenses/fflate.txt'));

// A changed package must install a new offline cache even when the worker logic is identical.
const { createHash } = await import('node:crypto');
const { readdir } = await import('node:fs/promises');
const assets = path.join(root, 'assets');
const stamp = 'app/version.js';
const hash = createHash('sha256');
const inputs = await readdir(assets, { recursive: true, withFileTypes: true });
const files = inputs.filter(entry => entry.isFile()).map(entry =>
  path.relative(assets, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')
).filter(name => name !== stamp).sort();
const digests = {};
function addAsset(name, url, bytes) {
  hash.update(name).update('\0').update(bytes);
  // Pin every public response to this build, including CSS, reader modules and unversioned fonts.
  if (name !== 'sw.js' && !name.includes('/licenses/')) digests[url] = createHash('sha256').update(bytes).digest('base64');
}
for (const name of files) addAsset(name, '/assets/' + name, await readFile(path.join(assets, name)));
addAsset('/logo.png', '/logo.png', await readFile(path.resolve(root, '../logo.png')));
const pdfRuntime = Object.entries(digests).filter(([url]) => url.startsWith('/assets/pdf/') && !url.includes('/LICENSE'));
const pdfVersion = createHash('sha256').update(JSON.stringify(pdfRuntime)).digest('hex').slice(0, 16);
await writeFile(path.join(assets, stamp),
  'export const version = ' + JSON.stringify(hash.digest('hex').slice(0, 16)) + ';\n' +
  'export const pdfVersion = ' + JSON.stringify(pdfVersion) + ';\n' +
  'export const digests = ' + JSON.stringify(digests) + ';\n');
