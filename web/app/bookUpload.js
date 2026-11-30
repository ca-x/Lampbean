import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';

const json = data => ({method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});

// The digest identifies the exact file across picker re-selection and process
// restarts. No file handles, credentials or upload IDs need browser storage.
export async function uploadBook(api, file, {owner, signal, progress, finishing}) {
  const {max_book_bytes, chunk_bytes} = await api('/uploads/limits', {signal});
  if (!file.size || file.size > max_book_bytes) {
    throw new RangeError(file.name + ' · ' + file.size.toLocaleString() + ' B / ' + max_book_bytes.toLocaleString() + ' B');
  }
  const hash = sha256.create();
  for (let offset = 0; offset < file.size; offset += chunk_bytes) {
    signal.throwIfAborted();
    hash.update(new Uint8Array(await file.slice(offset, offset + chunk_bytes).arrayBuffer()));
    progress('checking', Math.min(file.size, offset + chunk_bytes), file.size);
  }
  signal.throwIfAborted();
  const data = {name:file.name, size:file.size, sha256:bytesToHex(hash.digest()), owner};
  const session = await api('/uploads', {...json(data), signal});
  const path = '/uploads/' + encodeURIComponent(session.id);
  if (session.doc_id) return session.doc_id;
  const cancel = () => { void api(path, {method:'DELETE'}).catch(() => {}); };
  signal.addEventListener('abort', cancel, {once:true});
  try {
    let offset = session.received;
    let retries = 0;
    progress('uploading', offset, file.size);
    while (offset < file.size) {
      const end = Math.min(file.size, offset + session.chunk_bytes);
      let result;
      try {
        result = await api(path + '/chunks/' + Math.floor(offset / session.chunk_bytes), {
          method:'PUT', headers:{'Content-Type':'application/octet-stream'}, body:file.slice(offset, end), signal
        });
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof TypeError || error.status >= 500) || retries >= 2) throw error;
        retries++;
        progress('reconnecting', offset, file.size);
        await new Promise(resolve => setTimeout(resolve, 350 * retries));
        const saved = await api(path, {signal});
        if (saved.doc_id) return saved.doc_id;
        if (saved.received < offset || saved.received > file.size) throw error;
        offset = saved.received;
        continue;
      }
      retries = 0;
      if (result.received < end || result.received > file.size) throw new Error('Invalid upload offset');
      offset = result.received;
      progress('uploading', offset, file.size);
    }
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  finishing();
  return (await api(path + '/finish', {method:'POST'})).doc_id;
}
