import { rememberSession, shelfSession, signOut } from '../assets/offline.js';
import { apiCache } from '../assets/api-cache.js';

// The server uses an HttpOnly session cookie. The browser never persists a bearer token.
export async function api(path, {raw, ...options} = {}) {
  const headers = new Headers(options.headers);
  let body = options.body;
  if (body && (Object.getPrototypeOf(body) === Object.prototype || Array.isArray(body))) {
    body = JSON.stringify(body);
  }
  if (typeof body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const sessionEvent = localStorage.getItem('lampbean.session-event');
  const response = await fetch('/api/v1' + path, {
    cache: apiCache(path, options.method, headers), ...options, body, headers, credentials: 'same-origin',
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    const error = new Error(detail.message || String(response.status));
    error.status = response.status;
    if (response.status === 401 && path !== '/me' && !path.startsWith('/auth/') && sessionEvent === localStorage.getItem('lampbean.session-event')) {
      window.dispatchEvent(new Event('lampbean-session-expired'));
    }
    throw error;
  }
  if (raw) return response;
  if (response.status === 204 || response.headers.get('content-length') === '0') return undefined;
  return response.json();
}

export const applicationPaths = ['/', '/notes', '/stats', '/send-books', '/settings', '/admin'];
export async function loadSession() {
  const initialScope = !navigator.serviceWorker?.controller && shelfSession().catch(() => null);
  const [status, user] = await Promise.all([
    api('/status'),
    api('/me').catch(error => { if (error.status === 401) return null; throw error; }),
  ]);
  if (initialScope) void initialScope.then(async scope => {
    if (!scope) return;
    if (!user && scope.owner) await signOut(scope);
    else await rememberSession(status, user, scope);
  }).catch(() => {});
  return {status, user};
}
const allowedReturnPaths = [...applicationPaths, '/reader', '/import', '/transfer'];
export function returnPath(candidate) {
  if (typeof candidate !== 'string' || !candidate.startsWith('/')) return '/';
  try {
    const url = new URL(candidate, location.origin);
    if (url.origin === location.origin && allowedReturnPaths.includes(url.pathname)) {
      return url.pathname + url.search + url.hash;
    }
  } catch { /* Malformed or external return links go to the shelf. */ }
  return '/';
}

export function preferredLanguage() {
  const requested = new URLSearchParams(location.search).get('lang')?.toLowerCase();
  if (requested === 'zh' || requested === 'zh-cn' || requested === 'en') {
    const language = requested === 'en' ? 'en' : 'zh-CN';
    localStorage.setItem('lampbean.language', language);
    return language;
  }
  return (localStorage.getItem('lampbean.language') || navigator.language).toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}
