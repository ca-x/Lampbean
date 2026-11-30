import { useEffect, useState } from 'react';

export const shelfBookType = 'application/x-lampbean-book';
export const maxSelection = 256;

export function useResource(api, path, revision) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api(path, { signal:controller.signal }).then(
      data => { if (!controller.signal.aborted) setResult({ path, data }); },
      error => { if (!controller.signal.aborted) setResult({ path, error }); }
    );
    return () => controller.abort();
  }, [api, path, revision]);
  return result && result.path === path ? result : {};
}

export function folderTrail(folders, id) {
  return ancestry(new Map(folders.map(folder => [folder.id, folder])), id);
}

function ancestry(byId, id) {
  const trail = [], seen = new Set();
  let folder = byId.get(id);
  while (folder && !seen.has(folder.id)) {
    seen.add(folder.id);
    trail.unshift(folder);
    folder = byId.get(folder.parent_id);
  }
  return trail;
}

export function folderChoices(folders, t, exclude) {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const paths = folders.map(folder => ({ id:folder.id, trail:ancestry(byId, folder.id) }));
  const choices = paths.filter(({ trail }) => !exclude || !trail.some(f => f.id === exclude))
    .map(({ id, trail }) => ({ value:id, label:trail.map(f => f.name).join(' / ') }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [{ value:'root', label:t('书架根目录', 'Shelf root') }, ...choices];
}

export const requestOptions = (method, body) => body === undefined ? { method } : {
  method, headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body)
};
