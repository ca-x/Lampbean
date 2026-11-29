import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import postcss from 'postcss';

const source = path.dirname(fileURLToPath(import.meta.url));
const packages = path.resolve(source, '../../node_modules');
const output = path.resolve(source, '../../assets/app/type');
await mkdir(output, { recursive: true });

// A publication lives inside the app's article, alongside a separate toolbar and
// a PDF text layer. Apply Readium's document-level selectors only to that article.
const readium = path.join(packages, '@readium/css');
const stylesheet = postcss.parse(await readFile(path.join(readium, 'css/dist/webPub/ReadiumCSS-webPub.css'), 'utf8'));
stylesheet.walkRules(rule => {
  rule.selector = rule.selector.replaceAll(':root', '#article:not(.fixed)').replace(/\bbody\b/g, '.rd-book');
});
await copyFile(path.join(readium, 'LICENSE'), path.join(output, 'Readium-LICENSE.txt'));

const fonts = [
  ['source-serif-4', 'standard'],
  ['source-sans-3', 'wght'],
  ['nunito', 'wght'],
];
const styles = [];
for (const [family, axis] of fonts) {
  const dir = path.join(packages, '@fontsource-variable', family);
  await copyFile(path.join(dir, 'LICENSE'), path.join(output, family + '-OFL.txt'));
  for (const variant of [axis, axis + '-italic']) {
    const css = await readFile(path.join(dir, variant + '.css'), 'utf8');
    for (const [, filename] of css.matchAll(/url\(\.\/files\/([\w.-]+\.woff2)\)/g)) {
      await copyFile(path.join(dir, 'files', filename), path.join(output, filename));
    }
    styles.push(css.replaceAll('url(./files/', 'url(./'));
  }
}

const bundled = [
  'HelixMono-Regular.woff2', 'HelixMono-Bold.woff2', 'HelixMono-Italic.woff2', 'HelixMono-BoldItalic.woff2',
  'LXGWWenKai-Regular.woff2', 'MapleMono-CN-Regular.woff2',
  'HelixMono-OFL.txt', 'LXGWWenKai-OFL.txt', 'MapleMono-OFL.txt',
];
for (const filename of bundled) {
  await copyFile(path.join(source, 'fonts', filename), path.join(output, filename));
}
styles.push(await readFile(path.join(source, 'publication.css'), 'utf8'), stylesheet.toString());
await writeFile(path.join(output, 'typography.css'), styles.join('\n'));
