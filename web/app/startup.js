import { loadSession, preferredLanguage } from './api.js';

async function start(container) {
  const chinese = preferredLanguage() === 'zh-CN';
  const message = document.createElement('p');
  message.className = 'shell-status';
  message.setAttribute('role', 'status');
  message.textContent = chinese ? '正在打开书库…' : 'Opening library…';
  container.replaceChildren(message);

  // A different tab can switch accounts while the entry chunks are still in flight.
  const sessionEvent = localStorage.getItem('lampbean.session-event');
  let signedOut = false;
  const onMessage = event => { if (event.data?.type === 'signed-out') signedOut = true; };
  navigator.serviceWorker?.addEventListener('message', onMessage);
  try {
    const sessionRequest = loadSession().catch(() => null);
    const onShelf = location.pathname === '/' || location.pathname === '/index.html';
    // Only public code is prefetched. The shelf requests private data after authentication.
    const home = onShelf ? import('./library/Shelf.jsx').catch(() => null) : null;
    const [{renderLibrary}, session] = await Promise.all([import('./LibraryApp.jsx'), sessionRequest]);
    const view = session?.user && home ? await home : null;
    if (signedOut || sessionEvent !== localStorage.getItem('lampbean.session-event')) {
      location.reload();
      return;
    }
    renderLibrary(container, session, view?.default);
  } catch {
    message.textContent = chinese ? '暂时无法打开书库。' : 'Could not open the library.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = chinese ? '重试' : 'Retry';
    retry.onclick = () => location.reload();
    container.append(retry);
  } finally {
    navigator.serviceWorker?.removeEventListener('message', onMessage);
  }
}

const container = document.getElementById('library');
if (container) void start(container);
