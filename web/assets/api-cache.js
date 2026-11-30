// These GET representations have server validators after the document or font ownership check.
const validated = /^\/(?:docs|docs\/[^/]+\/(?:cover|toc|file|sections\/\d+|pages\/\d+\/(?:img|text|layout)|resources\/.+)|fonts\/[^/]+\/file)$/;

export function apiCache(path, method, headers) {
  const get = (method || 'GET').toUpperCase() === 'GET';
  return get && validated.test(path.split('?', 1)[0]) && !headers?.has('Authorization') ? 'no-cache' : 'no-store';
}
