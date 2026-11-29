import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@cloudflare/kumo/components/button';
import { HardDrivesIcon } from '@phosphor-icons/react/HardDrives';
import { CaretRightIcon } from '@phosphor-icons/react/CaretRight';
import { ShieldCheckIcon } from '@phosphor-icons/react/ShieldCheck';
import { api, applicationPaths, preferredLanguage, returnPath } from './api.js';
import Access, { Brand } from './Access.jsx';
import shelfIcon from '../../client/web/assets/shelf.png';
import notesIcon from '../../client/web/assets/notes.png';
import statsIcon from '../../client/web/assets/stats.png';
import settingsIcon from '../../client/web/assets/settings.png';
import transferIcon from '../../client/web/assets/transfer.png';
import { signOut as clearOffline, rememberSession } from '../assets/offline.js';
import '@cloudflare/kumo/styles/standalone';
import './shell.css';

const Shelf = lazy(() => import('./library/Shelf.jsx'));
const Notebook = lazy(() => import('./pages/Notebook.jsx'));
const Statistics = lazy(() => import('./pages/Statistics.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Admin = lazy(() => import('./pages/Admin.jsx'));
const navigation = [
  ['/', '书架', 'Bookshelf', shelfIcon],
  ['/notes', '笔记', 'Notebook', notesIcon],
  ['/stats', '阅读统计', 'Reading stats', statsIcon],
  ['/transfer', '传书', 'Transfer', transferIcon],
  ['/settings', '设置', 'Settings', settingsIcon],
];

function LibraryApp() {
  const location = useLocation(), route = useNavigate();
  const [lang, setLanguage] = useState(preferredLanguage);
  const [appearance, setAppearanceValue] = useState(() => localStorage.getItem('lampbean.appearance') || 'system');
  const [session, setSession] = useState(null);
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [revision, setRevision] = useState(0);
  const t = useCallback((zh, en) => lang === 'zh-CN' ? zh : en, [lang]);
  const setLang = useCallback(value => {
    localStorage.setItem('lampbean.language', value);
    setLanguage(value);
  }, []);
  const setAppearance = useCallback(value => {
    localStorage.setItem('lampbean.appearance', value);
    setAppearanceValue(value);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    const current = navigation.find(item => item[0] === location.pathname);
    const authTitles = {'/setup': t('设置书库','Set up library'), '/login': t('登录','Sign in'), '/join': t('加入书库','Join library'), '/admin': t('管理','Administration')};
    document.title = (current ? t(current[1], current[2]) : authTitles[location.pathname] || t('书架','Bookshelf')) + ' · ' + t('灯豆阅读', 'Lampbean');
  }, [lang, t, location.pathname]);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = () => { document.documentElement.dataset.mode = appearance === 'system' ? media.matches ? 'dark' : 'light' : appearance; };
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [appearance]);
  useEffect(() => {
    const online = () => { setOffline(false); setRevision(n => n + 1); };
    const disconnected = () => setOffline(true);
    const expire = () => { void clearOffline().catch(() => {}); setSession(last => last ? { ...last, user: null } : last); };
    const message = event => { if (event.data?.type === 'signed-out') expire(); };
    const storage = event => {
      if (event.key === 'lampbean.session-event') setRevision(n => n + 1);
      if (event.key === 'lampbean.language') setLanguage(preferredLanguage());
    };
    window.addEventListener('online', online); window.addEventListener('offline', disconnected);
    window.addEventListener('storage', storage); window.addEventListener('lampbean-session-expired', expire);
    navigator.serviceWorker?.addEventListener('message', message);
    return () => {
      window.removeEventListener('online', online); window.removeEventListener('offline', disconnected);
      window.removeEventListener('storage', storage); window.removeEventListener('lampbean-session-expired', expire);
      navigator.serviceWorker?.removeEventListener('message', message);
    };
  }, []);
  useEffect(() => {
    let current = true;
    async function load() {
      const status = await api('/status');
      const user = await api('/me').catch(error => { if (error.status === 401) return null; throw error; });
      if (current) {
        setSession({ status, user });
        setFailed(false);
        await rememberSession(status, user).catch(() => {});
      }
    }
    load().catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [revision]);
  const navigate = useCallback((path, options) => {
    const safe = returnPath(path);
    if (applicationPaths.includes(new URL(safe, window.location.origin).pathname)) route(safe, options);
    else window.location.assign(safe);
  }, [route]);
  const refreshUser = useCallback(async () => {
    const user = await api('/me');
    setSession(last => ({ ...last, user }));
    return user;
  }, []);
  async function signOut() {
    await api('/auth/logout', { method: 'POST' });
    await clearOffline().catch(() => {});
    setSession(old => ({ ...old, user: null }));
    localStorage.setItem('lampbean.session-event', String(Date.now()));
    route('/login', { replace: true });
  }
  async function signedIn(user, next) {
    const status = { ...session.status, registered: true };
    await rememberSession(status, user).catch(() => {});
    setSession({ status, user });
    localStorage.setItem('lampbean.session-event', String(Date.now()));
    navigate(next, {replace: true});
  }

  const waiting = <p className="shell-status" role="status">{t('正在打开书库…', 'Opening library…')}</p>;
  if (failed && !session) return <main className="shell-retry"><Brand t={t}/><p role="alert">{t('暂时无法连接到书库。', 'Could not reach the library.')}</p>
    <Button onClick={() => { setFailed(false); setRevision(n => n + 1); }}>{t('重新连接', 'Reconnect')}</Button></main>;
  if (!session) return waiting;
  const { status, user } = session;
  const path = location.pathname, publicRoute = ['/login', '/setup', '/join'].includes(path);
  if (!user) {
    const first = status.mode === 'server' && !status.registered;
    const destination = first ? '/setup' : '/login';
    if (!publicRoute || first && path !== '/setup' || !first && path === '/setup' || status.mode === 'local' && path === '/join') {
      const next = publicRoute ? new URLSearchParams(location.search).get('next') : path + location.search + location.hash;
      return <Navigate replace to={destination + (returnPath(next) !== '/' ? '?' + new URLSearchParams({ next: returnPath(next) }) : '')} />;
    }
    return <Access key={path} t={t} lang={lang} setLang={setLang} mode={path.slice(1)} local={status.mode === 'local'} onSuccess={signedIn} />;
  }
  if (publicRoute) return <Navigate replace to="/" />;
  const admin = status.mode === 'server' && user.role === 'admin';
  const localeLink = path => path + '?' + new URLSearchParams({ lang });
  const props = { api, user, status, t, lang, navigate, refreshUser, appearance, setAppearance, setLang, signOut, offline };
  const connection = status.mode === 'local' ? t('本机书库','Device library') : t('服务端书库','Server library');
  return <div className="library-layout">
    <a href="#content" className="skip-content">{t('跳到内容','Skip to content')}</a>
    <aside className="library-sidebar">
      <Link className="brand-home" to="/"><Brand t={t}/></Link>
      <nav className="library-nav" aria-label={t('书库导航','Library navigation')}>
        {navigation.map(([href, zh, en, icon]) => {
          const children = <><img src={icon} alt="" /><span>{t(zh,en)}</span></>;
          return href === '/transfer' ? <a key={href} href={localeLink(href)}>{children}</a> : <NavLink key={href} end to={href}>{children}</NavLink>;
        })}
        {admin && <NavLink className="admin-link" to="/admin"><ShieldCheckIcon size={22}/><span>{t('管理','Administration')}</span></NavLink>}
      </nav>
      <Link className="connection-link" to="/settings#connection"><HardDrivesIcon size={22}/><span><strong>{connection}</strong><small>{offline ? t('离线','Offline') : user.name}</small></span><CaretRightIcon size={14}/></Link>
    </aside>
    <main className="library-content" id="content" tabIndex={-1}>
      {offline && <div className="offline-banner" role="status">{t('正在浏览已缓存的书库。','Viewing your cached library.')}</div>}
      <Suspense fallback={waiting}><Routes>
        <Route path="/" element={<Shelf key={user.id} {...props}/>}/>
        <Route path="/notes" element={<Notebook {...props}/>}/>
        <Route path="/stats" element={<Statistics {...props}/>}/>
        <Route path="/settings" element={<Settings {...props}/>}/>
        <Route path="/admin" element={admin ? <Admin {...props}/> : <Navigate replace to="/"/>}/>
        <Route path="*" element={<Navigate replace to="/"/>}/>
      </Routes></Suspense>
      {admin && path === '/settings' && <Link className="mobile-admin" to="/admin"><ShieldCheckIcon size={18}/>{t('管理书库成员','Manage library members')}</Link>}
    </main>
  </div>;
}

createRoot(document.getElementById('library')).render(<BrowserRouter><LibraryApp /></BrowserRouter>);
