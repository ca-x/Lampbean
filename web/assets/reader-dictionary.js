import {readerEntry} from './offline.js';

const maxBytes = 4 * 1024 * 1024;
const maxEntries = 32000;
const maxDictionaries = 12;
const normalize = text => text.trim().normalize('NFKC').toLowerCase();
const prefix = scope => scope.owner + '/@dictionary/';
const dictionaryChange = 'lampbean.dictionary-change';

// Older imports store maps in 256 buckets. New imports use one key per normalized term.
function bucket(word) {
  let hash = 0;
  for (let i = 0; i < word.length; i++) hash = (hash * 31 + word.charCodeAt(i)) | 0;
  return hash & 255;
}

export function watchDictionary(refresh) {
  const storage = event => {
    if (event.key === dictionaryChange || event.key === 'lampbean.session-event' || event.key === null) {
      refresh(event.key !== dictionaryChange);
    }
  };
  const changed = () => refresh(false);
  const signedOut = ({data}) => { if (data?.type === 'signed-out') refresh(true); };
  window.addEventListener('storage', storage);
  window.addEventListener(dictionaryChange, changed);
  navigator.serviceWorker?.addEventListener('message', signedOut);
  return () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener(dictionaryChange, changed);
    navigator.serviceWorker?.removeEventListener('message', signedOut);
  };
}

function notify() {
  try { localStorage.setItem(dictionaryChange, crypto.randomUUID()); } catch {}
  window.dispatchEvent(new Event(dictionaryChange));
}

export async function parseDictionary(file) {
  if (!file.size || file.size > maxBytes) throw Error('dictionary-size');
  let text;
  try { text = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()); }
  catch { throw Error('dictionary-format'); }
  const entries = new Map();
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    if (!line.trim()) continue;
    const tab = line.indexOf('\t');
    const word = normalize(line.slice(0, tab)), definition = line.slice(tab + 1).trim();
    if (tab < 1 || !word || word.length > 128 || !definition || definition.length > 4096 || line.includes('\0')) throw Error('dictionary-format');
    if (entries.has(word)) throw Error('dictionary-duplicate');
    entries.set(word, definition);
    if (entries.size > maxEntries) throw Error('dictionary-size');
  }
  if (!entries.size) throw Error('dictionary-format');
  return entries;
}

function readState(store, base, receive) {
  const saved = store.get(base + 'plugin');
  const catalog = store.get(base + 'catalog');
  store.get(base + 'info').onsuccess = event => {
    const legacy = event.target.result;
    const rows = legacy ? [{...legacy, id:'legacy'}, ...(catalog.result || [])] : catalog.result || [];
    receive({rows, enabled:saved.result ?? rows.some(row => row.enabled)});
  };
}

export async function dictionaryState(scope) {
  let state;
  await readerEntry(scope, 'readonly', store => readState(store, prefix(scope), value => {state = value;}));
  return state;
}

export async function setDictionaryPlugin(scope, enabled) {
  await readerEntry(scope, 'readwrite', store => store.put(enabled, prefix(scope) + 'plugin'));
  notify();
}

async function changeCatalog(scope, operation) {
  const base = prefix(scope);
  let error;
  await readerEntry(scope, 'readwrite', store => readState(store, base, state => {
    if (!state.enabled) {error = 'dictionary-disabled'; return;}
    error = operation(store, base, state.rows);
    // Preserve the inferred preference after catalog changes, including removing the last enabled source.
    if (!error) store.put(state.enabled, base + 'plugin');
  }));
  if (error) throw Error(error);
  notify();
}

export async function saveDictionary(scope, {name, format, entries}, signal) {
  const info = {id:crypto.randomUUID(), name:name.slice(0,180), count:entries.size, format, enabled:true, termKeys:true};
  await changeCatalog(scope, (store, base, rows) => {
    if (signal?.aborted) return 'dictionary-cancelled';
    if (rows.length >= maxDictionaries) return 'dictionary-limit';
    const book = base + info.id + '/';
    for (const [word, definition] of entries) store.put(definition, book + word);
    store.put([...rows.filter(row=>row.id!=='legacy'), info], base + 'catalog');
  });
  return info;
}

export async function installDictionary(scope, file, signal) {
  return saveDictionary(scope, {name:file.name, format:'TSV', entries:await parseDictionary(file)}, signal);
}

export function removeDictionary(scope, id) {
  return changeCatalog(scope, (store, base, rows) => {
    if (id === 'legacy') {
      store.delete(base + 'info');
      for (let index = 0; index < 256; index++) store.delete(base + index);
      return;
    }
    const book = base + id + '/';
    // A slash-terminated prefix ends immediately before the corresponding '0' key.
    store.delete(IDBKeyRange.bound(book, base + id + '0', false, true));
    store.put(rows.filter(row=>row.id!==id && row.id!=='legacy'), base + 'catalog');
  });
}

export function enableDictionary(scope, id, enabled) {
  return changeCatalog(scope, (store, base, rows) => {
    const target = rows.find(row=>row.id===id);
    if (!target) return;
    if (id === 'legacy') {
      const {id:_id, ...info} = target;
      store.put({...info, enabled}, base + 'info');
      return;
    }
    store.put(rows.filter(row=>row.id!=='legacy').map(row=>row.id===id ? {...row,enabled} : row), base + 'catalog');
  });
}

export async function lookupDictionary(scope, text) {
  const word = normalize(text);
  const result = {matches:[], available:false};
  const base = prefix(scope);
  await readerEntry(scope, 'readonly', store => readState(store, base, ({rows, enabled}) => {
    if (!enabled) return;
    const active = rows.filter(row => row.enabled);
    result.available = Boolean(active.length);
    if (!word || word.length > 128) {result.tooLong = true; return;}
    for (const entry of active) {
      const key = (entry.id === 'legacy' ? base : base + entry.id + '/') + (entry.termKeys ? word : bucket(word));
      store.get(key).onsuccess = hit => {
        const definition = entry.termKeys ? hit.target.result : hit.target.result?.get(word);
        if (definition) result.matches.push({name:entry.name, definition});
      };
    }
  }));
  return result;
}

export function dictionaryBinary(files) {
  const suffix = /\.(mdx|ifo|idx|dict(?:\.dz)?|syn)$/i;
  const parts = files.map(file => {
    const match = suffix.exec(file.name);
    return match && {type:match[1].toLowerCase(), name:file.name.slice(0, match.index)};
  });
  if (parts.some(part => !part?.name)) throw Error('dictionary-binary-format');
  if (parts.length === 1 && parts[0].type === 'mdx') return {name:files[0].name, format:'MDict'};
  const types = new Set(parts.map(part => part.type));
  if (types.size !== parts.length || parts.some(part => part.name !== parts[0].name) ||
      !types.has('ifo') || !types.has('idx') || types.has('dict') === types.has('dict.dz') ||
      parts.length !== 3 + Number(types.has('syn'))) throw Error('dictionary-binary-format');
  return {name:parts[0].name, format:'StarDict'};
}

export async function convertedEntries(response) {
  if (!response.body) throw Error('dictionary-incomplete');
  const entries = new Map();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  const reader = response.body.getReader();
  let done = false, pending = '';
  function accept(line) {
    if (!line.trim()) return;
    if (done) throw Error('dictionary-incomplete');
    const record = JSON.parse(line);
    if (record?.done === true && Object.keys(record).length === 1) {done = true; return;}
    if (typeof record?.term !== 'string' || typeof record.definition !== 'string') throw Error('dictionary-incomplete');
    const word = normalize(record.term), definition = record.definition.trim();
    if (!word || !definition) throw Error('dictionary-incomplete');
    const previous = entries.get(word);
    if (!previous) entries.set(word, definition);
    else if (previous !== definition) entries.set(word, previous + '\n\n' + definition);
  }
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const lines = (pending + decoder.decode(chunk.value, {stream:true})).split('\n');
      pending = lines.pop();
      for (const line of lines) accept(line);
    }
    accept(pending + decoder.decode());
    if (!done || !entries.size) throw Error('dictionary-incomplete');
    return entries;
  } catch {
    void reader.cancel().catch(() => {});
    throw Error('dictionary-incomplete');
  } finally {
    reader.releaseLock();
  }
}
