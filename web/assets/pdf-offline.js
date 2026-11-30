import { digests, pdfVersion } from './app/version.js';

export const pdfCachePrefix = 'lampbean-pdf-runtime-';
export const pdfCacheName = pdfCachePrefix + pdfVersion;

// A first visit can finish rendering before the offline shell has installed.
export async function waitForPdfShell(signal, unavailable) {
  if (!navigator.serviceWorker) throw new Error(unavailable);
  const registration = await navigator.serviceWorker.register('/sw.js', {type:'module'});
  const worker = registration.active || registration.waiting || registration.installing;
  if (!worker) throw new Error(unavailable);
  await new Promise((resolve, reject) => {
    function check() {
      if (!signal.aborted && worker.state !== 'activated' && worker.state !== 'redundant') return;
      worker.removeEventListener('statechange', check);
      signal.removeEventListener('abort', check);
      if (signal.aborted) reject(signal.reason);
      else if (worker.state === 'activated') resolve();
      else reject(new Error(unavailable));
    }
    worker.addEventListener('statechange', check);
    signal.addEventListener('abort', check);
    check();
  });
}

// The cache holds only build-pinned public assets. Private book bytes live in IndexedDB.
export async function savePdfRuntime(signal) {
  const cache = await caches.open(pdfCacheName);
  const present = new Set((await cache.keys()).map(request => new URL(request.url).pathname));
  const missing = Object.entries(digests).filter(([path]) =>
    path.startsWith('/assets/pdf/') && !path.includes('/LICENSE') && !present.has(path));
  for (let i = 0; i < missing.length; i += 8) {
    signal?.throwIfAborted();
    await cache.addAll(missing.slice(i, i + 8).map(([path, digest]) =>
      new Request(path, {integrity:'sha256-' + digest, signal})));
  }
}
