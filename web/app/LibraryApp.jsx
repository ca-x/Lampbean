import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@cloudflare/kumo/components/button';
import HardDriveIcon from 'kubai-icons-react/line/icons/hard-drive';
import ChevronRightIcon from 'kubai-icons-react/line/icons/chevron-right';
import WifiOffIcon from 'kubai-icons-react/line/icons/wifi-off';
import Bookshelf from 'kubai-icons-react/icons/bookshelf';
import NotebookIcon from 'kubai-icons-react/icons/notebook';
import ChartBar from 'kubai-icons-react/icons/chart-bar';
import Send from 'kubai-icons-react/icons/send';
import SettingsIcon from 'kubai-icons-react/icons/settings';
import ShieldUser from 'kubai-icons-react/icons/shield-user';
import { Glyph, IconMotion } from './Glyph.jsx';
import { api, applicationPaths, loadSession, preferredLanguage, returnPath } from './api.js';
import Access, { Brand } from './Access.jsx';
import ProfileMenu from './ProfileMenu.jsx';
import { signOut as clearOffline, rememberSession, shelfSession } from '../assets/offline.js';
import '@cloudflare/kumo/styles/standalone';
import './shell.css';

const LazyShelf = lazy(() => import('./library/Shelf.jsx'));
const Notebook = lazy(() => import('./pages/Notebook.jsx'));
const Statistics = lazy(() => import('./pages/Statistics.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Admin = lazy(() => import('./pages/Admin.jsx'));
const Transfer = lazy(() => import('./pages/Transfer.jsx'));
const navigation = [
  ['/', '书架', 'Bookshelf', Bookshelf],
  ['/notes', '笔记', 'Notebook', NotebookIcon],
  ['/stats', '阅读统计', 'Reading stats', ChartBar],
  ['/send-books', '传书', 'Transfer', Send],
  ['/settings', '设置', 'Settings', SettingsIcon],
];

function LibraryApp({ initialSession, Shelf = LazyShelf }) {
  const location = useLocation(), route = useNavigate();
  const [lang, setLanguage] = useState(preferredLanguage);
  const [appearance, setAppearanceValue] = useState(() => localStorage.getItem('lampbean.appearance') || 'system');
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = appearance === 'dark' || (appearance === 'system' && systemDark);
  const [session, setSession] = useState(initialSession);
  const owner = session?.user?.id;
  const scopedApi = useCallback((path, options = {}) => {
    const ownerScoped = path.startsWith('/remote/') || path.startsWith('/plugins/assistant') || path.startsWith('/plugins/device-send') || path.startsWith('/fonts?') || /^(?:\/docs\/[^/]+\/send\/)/.test(path) || path === '/plugins/reading-plan' || path === '/reading-plan' || (path === '/stats/goal' && options.method === 'PUT');
    if (!owner || !ownerScoped) return api(path, options);
    const headers = new Headers(options.headers);
    headers.set('X-Lampbean-Owner', owner);
    return api(path, { ...options, headers });
  }, [owner]);
  const activeSession = useRef(null);
  const signingOut = useRef(false);
  useLayoutEffect(() => {
    activeSession.current = session;
    if (!session?.user && location.pathname === '/login') signingOut.current = false;
  }, [session, location.pathname]);
  const [failed, setFailed] = useState(!initialSession);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [revision, setRevision] = useState(0);
  useEffect(() => { void import('/assets/register-offline.js').catch(() => {}); }, []);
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
    const update = () => setSystemDark(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);
  useLayoutEffect(() => {
    document.documentElement.dataset.mode = dark ? 'dark' : 'light';
  }, [dark]);
  useEffect(() => {
    const online = () => { setOffline(false); setRevision(n => n + 1); };
    const disconnected = () => setOffline(true);
    const clearView = () => { activeSession.current = null; setSession(last => last ? { ...last, user: null } : last); };
    const expire = () => {
      const owner = activeSession.current?.user?.id;
      clearView();
      if (owner) void shelfSession().then(scope => scope.owner === owner && clearOffline(scope)).catch(() => {});
    };
    const message = ({data}) => {
      if (!signingOut.current && data?.type === 'signed-out' && (!data.owner || data.owner === activeSession.current?.user?.id)) clearView();
    };
    const storage = event => {
      if (event.key === 'lampbean.session-event') setRevision(n => n + 1);
      if (event.key === 'lampbean.appearance') setAppearanceValue(event.newValue || 'system');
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
    if (!revision) return;
    let current = true;
    async function load() {
      const { status, user } = await loadSession();
      if (current) {
        setSession({ status, user });
        setFailed(false);
      }
    }
    load().catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [revision]);
  const navigate = useCallback((path, options) => {
    const safe = returnPath(path);
    if (applicationPaths.includes(new URL(safe, window.location.origin).pathname)) route(safe, options);
    else if (options?.replace) window.location.replace(safe);
    else window.location.assign(safe);
  }, [route]);
  const publicRoute = ['/login', '/setup', '/join'].includes(location.pathname);
  const afterSignIn = session?.user && publicRoute ? returnPath(new URLSearchParams(location.search).get('next')) : null;
  useEffect(() => {
    if (afterSignIn !== null) navigate(afterSignIn, {replace: true});
  }, [afterSignIn, navigate]);
  const refreshUser = useCallback(async updated => {
    const user = updated || await api('/me');
    const active = activeSession.current;
    if (active?.user?.id === user.id) {
      setSession(last => last?.user?.id === user.id ? { ...last, user } : last);
      await shelfSession().then(scope => scope.owner === user.id && rememberSession(active.status, user, scope)).catch(() => {});
    }
    return user;
  }, []);
  async function signOut() {
    if (signingOut.current) return;
    signingOut.current = true;
    const owner = activeSession.current?.user?.id;
    const scope = shelfSession().catch(() => null);
    try {
      await api('/auth/logout', { method: 'POST' });
      activeSession.current = null;
      const previous = await scope;
      if (previous?.owner && previous.owner === owner) await clearOffline(previous).catch(() => {});
      // Navigate before removing the user so the protected route cannot enqueue its return link.
      route('/login', { replace: true });
      setSession(old => ({ ...old, user: null }));
      localStorage.setItem('lampbean.session-event', String(Date.now()));
    } catch (error) {
      signingOut.current = false;
      throw error;
    }
  }
  async function signedIn(user) {
    const status = { ...session.status, registered: true };
    if (!navigator.serviceWorker?.controller) await rememberSession(status, user).catch(() => {});
    setSession({ status, user });
    localStorage.setItem('lampbean.session-event', String(Date.now()));
  }

  const waiting = <p className="shell-status" role="status">{t('正在打开书库…', 'Opening library…')}</p>;
  if (failed && !session) return <main className="shell-retry"><Brand t={t}/><p role="alert">{t('暂时无法连接到书库。', 'Could not reach the library.')}</p>
    <Button onClick={() => { setFailed(false); setRevision(n => n + 1); }}>{t('重新连接', 'Reconnect')}</Button></main>;
  if (!session) return waiting;
  const { status, user } = session;
  const path = location.pathname;
  if (!user) {
    const first = status.mode === 'server' && !status.registered;
    const destination = first ? '/setup' : '/login';
    if (!publicRoute || first && path !== '/setup' || !first && path === '/setup' || status.mode === 'local' && path === '/join') {
      const next = signingOut.current ? null : publicRoute ? new URLSearchParams(location.search).get('next') : path + location.search + location.hash;
      return <Navigate replace to={destination + (returnPath(next) !== '/' ? '?' + new URLSearchParams({ next: returnPath(next) }) : '')} />;
    }
    return <Access key={path} t={t} lang={lang} setLang={setLang} mode={path.slice(1)} local={status.mode === 'local'} onSuccess={signedIn} />;
  }
  if (publicRoute) return waiting;
  const admin = status.mode === 'server' && user.role === 'admin';
  const props = { api: scopedApi, user, status, t, lang, navigate, refreshUser, appearance, setAppearance, setLang, signOut, offline };
  return <div className="library-layout">
    <a href="#content" className="skip-content">{t('跳到内容','Skip to content')}</a>
    <aside className="library-sidebar">
      <Link className="brand-home" to="/"><Brand t={t}/></Link>
      <nav className="library-nav" aria-label={t('书库导航','Library navigation')}>
        {navigation.map(([href, zh, en, icon]) => {
          const children = <><Glyph as={icon}/><span>{t(zh,en)}</span></>;
          return <NavLink key={href} end to={href}
            data-parent-current={href === '/settings' && path === '/admin' || undefined}>{children}</NavLink>;
        })}
        {admin && <NavLink className="admin-link" to="/admin"><Glyph as={ShieldUser}/><span>{t('管理','Administration')}</span></NavLink>}
      </nav>
      {status.mode === 'local' && <Link className="connection-link" to="/settings#connection"><Glyph as={HardDriveIcon} size={22}/><span>
        <strong>{t('本机书库','Device library')}</strong><small>{offline ? t('离线','Offline') : t('已连接','Connected')}</small>
      </span><Glyph as={ChevronRightIcon} size={14}/></Link>}
    </aside>
    <header className="library-topbar"><ProfileMenu key={user.id} {...props}/></header>
    <main className="library-content" id="content" tabIndex={-1}>
      {offline && <div className="offline-banner" role="status"><Glyph as={WifiOffIcon} size={18}/>{t('正在浏览已缓存的书库。','Viewing your cached library.')}</div>}
      <Suspense fallback={waiting}><Routes>
        <Route path="/" element={<Shelf key={user.id} {...props}/>}/>
        <Route path="/notes" element={<Notebook {...props}/>}/>
        <Route path="/stats" element={<Statistics {...props}/>}/>
        <Route path="/send-books" element={<Transfer {...props}/>}/>
        <Route path="/settings" element={<Settings key={user.id} {...props} adminLink={admin &&
          <Link className="settings-admin-link" to="/admin"><Glyph as={ShieldUser}/>{t('管理成员','Manage members')}</Link>}/>}/>
        <Route path="/admin" element={admin ? <Admin {...props}/> : <Navigate replace to="/"/>}/>
        <Route path="*" element={<Navigate replace to="/"/>}/>
      </Routes></Suspense>
    </main>
  </div>;
}

export function renderLibrary(container, initialSession, home) {
  createRoot(container).render(<IconMotion><BrowserRouter><LibraryApp initialSession={initialSession} Shelf={home}/></BrowserRouter></IconMotion>);
}
