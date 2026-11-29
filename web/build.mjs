import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const dependency = path.join(root, 'node_modules/pdfjs-dist');
const vendor = path.join(root, 'assets/pdf');
await mkdir(vendor, { recursive: true });
for (const [src, target] of [
  ['build/pdf.min.mjs','pdf.mjs'], ['build/pdf.worker.min.mjs','worker.mjs'],
  ['cmaps','cmaps'], ['standard_fonts','standard_fonts'], ['LICENSE','LICENSE']
]) {
  await cp(path.join(dependency, src), path.join(vendor, target), {recursive:true});
}
// The PDF loading task resolves its own worker from this same-origin module.
const runtime = await readFile(path.join(vendor,'pdf.mjs'),'utf8');
await writeFile(path.join(vendor,'pdf.mjs'),runtime.replace(/\/\/# sourceMappingURL=.*$/m,''));
const { build } = await import('esbuild');
await build({stdin:{contents:'export {FluentBundle,FluentResource} from "@fluent/bundle";',resolveDir:root},outfile:path.join(root,'assets/fluent.js'),bundle:true,format:'esm',minify:true,legalComments:'inline'});
