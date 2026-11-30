import {readerEntry} from './offline.js';

// One dictionary per reader on this device. A lookup reads one bucket and the
// enable flag in the same account-checked transaction.
const maxBytes = 4 * 1024 * 1024;
const maxEntries = 32000;
const normalize = text => text.trim().normalize('NFKC').toLowerCase();
const prefix = scope => scope.owner + '/@dictionary/';
function bucket(word) {
  let hash = 0;
  for (let i = 0; i < word.length; i++) hash = (hash * 31 + word.charCodeAt(i)) | 0;
  return hash & 255;
}

export async function parseDictionary(file) {
  if (!file.size || file.size > maxBytes) throw Error('dictionary-size');
  let text;
  try { text = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()); }
  catch { throw Error('dictionary-format'); }
  const buckets = new Map();
  let count = 0;
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    if (!line.trim()) continue;
    const tab = line.indexOf('\t');
    const word = normalize(line.slice(0, tab)), definition = line.slice(tab + 1).trim();
    if (tab < 1 || !word || word.length > 128 || !definition || definition.length > 4096 || line.includes('\0')) throw Error('dictionary-format');
    const index = bucket(word);
    if (!buckets.has(index)) buckets.set(index, new Map());
    const entries = buckets.get(index);
    if (entries.has(word)) throw Error('dictionary-duplicate');
    if (++count > maxEntries) throw Error('dictionary-size');
    entries.set(word, definition);
  }
  if (!count) throw Error('dictionary-format');
  return {buckets, count};
}

export const dictionaryInfo = scope => readerEntry(scope, 'readonly', store => store.get(prefix(scope) + 'info'));

export async function installDictionary(scope, file) {
  const {buckets, count} = await parseDictionary(file);
  const info = {name:file.name.slice(0, 180), count, enabled:true};
  await readerEntry(scope, 'readwrite', store => {
    const base = prefix(scope);
    store.delete(IDBKeyRange.bound(base, base + '\uffff'));
    for (const [index, entries] of buckets) store.put(entries, base + index);
    store.put(info, base + 'info');
  });
  return info;
}

export function removeDictionary(scope) {
  const base = prefix(scope);
  return readerEntry(scope, 'readwrite', store => store.delete(IDBKeyRange.bound(base, base + '\uffff')));
}

export function enableDictionary(scope, enabled) {
  return readerEntry(scope, 'readwrite', store => {
    const key = prefix(scope) + 'info';
    store.get(key).onsuccess = event => {
      const info = event.target.result;
      if (info) store.put({...info, enabled}, key);
    };
  });
}

export async function lookupDictionary(scope, text) {
  const word = normalize(text);
  if (!word || word.length > 128) return {tooLong:true};
  const result = {};
  await readerEntry(scope, 'readonly', store => {
    const base = prefix(scope);
    store.get(base + 'info').onsuccess = event => {
      if (!event.target.result?.enabled) return;
      result.name = event.target.result.name;
      store.get(base + bucket(word)).onsuccess = hit => { result.definition = hit.target.result?.get(word); };
    };
  });
  return result;
}
