import {Zip, ZipPassThrough} from 'fflate';

// Browsers return a flat FileList. Treat an Apple Books .epub directory as
// one book and never offer its internal XHTML and illustrations separately.
export function planFolder(files, extensions) {
  const supported = new Set(extensions), packages = new Map(), groups = new Map();
  let skipped = 0;
  function add(format, file) {
    if (!groups.has(format)) groups.set(format, []);
    groups.get(format).push(file);
  }
  for (const file of files) {
    const parts = file.webkitRelativePath.split('/');
    const base = parts.pop();
    if ([...parts, base].some(p => !p || p.startsWith('.') || p === '__MACOSX' || p.includes('\\'))) {
      skipped++;
      continue;
    }
    const index = parts.findIndex(p => p.toLowerCase().endsWith('.epub'));
    if (index >= 0) {
      const root = parts.slice(0,index+1).join('/');
      if (!packages.has(root)) packages.set(root, {name:parts[index], entries:new Map()});
      packages.get(root).entries.set(file.webkitRelativePath.slice(root.length+1), file);
      continue;
    }
    const name = base.toLowerCase(), ext = name.split('.').pop();
    if (!name.includes('.') || !supported.has(ext)) { skipped++; continue; }
    const format = name.match(/\.(md|markdown|fb2)\.zip$/)?.[1];
    add(format ? format+'.zip' : ext, file);
  }
  let bundled = 0;
  for (const book of packages.values()) {
    if (!book.entries.has('META-INF/container.xml')) { skipped += book.entries.size; continue; }
    add('epub',book);
    bundled++;
  }
  return {name:files[0].webkitRelativePath.split('/')[0], groups, skipped, bundled};
}

// Defer all reads until confirmation. Use a deterministic store-only ZIP so
// reselecting the same folder can resume an upload, even on another device.
export async function packEpub(book, maxBytes, signal) {
  const chunks = [];
  let size = 0;
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    size += chunk.length;
    if (size > maxBytes) throw new RangeError(`${book.name} > ${maxBytes.toLocaleString()} B`);
    chunks.push(chunk);
  });
  const names = Array.from(book.entries.keys()).filter(name => name !== 'mimetype').sort();
  for (const name of ['mimetype', ...names]) {
    signal.throwIfAborted();
    const entry = new ZipPassThrough(name);
    entry.mtime = new Date(2000,0,1);
    zip.add(entry);
    if (name === 'mimetype') {
      entry.push(new TextEncoder().encode('application/epub+zip'), true);
      continue;
    }
    const file = book.entries.get(name);
    for (let at = 0; at < file.size; at += 1024*1024) {
      signal.throwIfAborted();
      entry.push(new Uint8Array(await file.slice(at,at+1024*1024).arrayBuffer()));
    }
    entry.push(new Uint8Array(),true);
  }
  zip.end();
  return new File(chunks, book.name, {type:'application/epub+zip'});
}
