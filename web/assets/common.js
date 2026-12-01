import { FluentBundle, FluentResource } from './fluent.js';
import { apiCache } from './api-cache.js';

const query = new URLSearchParams(location.search);
export const lang = (query.get('lang') || localStorage.getItem('lampbean.language') || navigator.language).toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
document.documentElement.lang = lang;
const bundle = new FluentBundle(lang, {useIsolating:false});
const dictionary = await fetch('/assets/' + lang + '.ftl').then(r => r.text());
bundle.addResource(new FluentResource(dictionary));
export function t(id, args = {}) {
  const msg = bundle.getMessage(id);
  return msg?.value ? bundle.formatPattern(msg.value, args) : id;
}
export const windowTitle = name => t('window-title', {name});
export function translate(root = document) {
  const title = root.querySelector('title[data-page-title]');
  if (title) title.textContent = windowTitle(t(title.dataset.pageTitle));
  for (const el of root.querySelectorAll('[data-msg]')) el.textContent = t(el.dataset.msg);
  for (const el of root.querySelectorAll('[data-label]')) {
    const label = t(el.dataset.label);
    el.setAttribute('aria-label', label); el.title = label;
  }
}
export const $ = id => document.getElementById(id);
export function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
export function button(text, fn, cls) {
  const b = el('button', text, cls); b.type = 'button'; b.addEventListener('click', fn); return b;
}
let loginReturn;
export function setLoginReturn(path) { loginReturn=path; }
export function requestLogin() {
  if (document.documentElement.dataset.transferView === 'library') {
    window.parent.postMessage({type:'lampbean-transfer-login'},location.origin);
    return;
  }
  const next=loginReturn||location.pathname+location.search+location.hash;
  const dest=new URL('/login',location.origin);
  dest.searchParams.set('next',next);dest.searchParams.set('lang',lang);
  location.replace(dest);
}
export async function api(path, opts = {}) {
  const headers = new Headers(opts.headers);
  const pairing = headers.has('x-transfer-key') || headers.has('x-transfer-code');
  const res = await fetch('/api/v1' + path, {cache:apiCache(path, opts.method, headers), ...opts});
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const error = new Error(data.message || t('request-error', {status: res.status}));
    error.status = res.status;
    // Pairing proofs authorize their own anonymous sender. A rejected proof must stay on the transfer screen.
    if(res.status===401 && !path.startsWith('/auth/') && !pairing)requestLogin();
    throw error;
  }
  if (res.status === 204) return null;
  return res.headers.get('content-type')?.includes('application/json') ? res.json() : res;
}
export const json = (method, data) => ({method, headers:{'content-type':'application/json'}, body:JSON.stringify(data)});
export const uid = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2,'0')).join('');
export function exitPage() {
  if (window.nsh?.postMessage) { window.nsh.postMessage(JSON.stringify({type:'back'})); return; }
  if (window.webkit?.messageHandlers?.nsh) { window.webkit.messageHandlers.nsh.postMessage(JSON.stringify({type:'back'})); return; }
  if (window.chrome?.webview) { window.chrome.webview.postMessage(JSON.stringify({type:'back'})); return; }
  if (window.parent !== window) { window.parent.postMessage({type:'back'},location.origin); return; }
  location.assign('/');
}
export const errorText = err => err instanceof TypeError ? t('connection-error') : err.message;
export function showError(err, dest = $('status')) {
  dest.textContent = errorText(err);
  dest.hidden = false;
}
export const dateTime = epoch => new Intl.DateTimeFormat(lang,{hour:'2-digit',minute:'2-digit'}).format(epoch * 1000);
translate();
document.addEventListener('keydown', () => document.documentElement.dataset.input='keyboard', true);
document.addEventListener('pointerdown', () => document.documentElement.dataset.input='pointer', true);
for (const b of document.querySelectorAll('[data-back]')) b.onclick=exitPage;
