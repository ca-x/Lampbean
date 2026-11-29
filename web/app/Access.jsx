import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '@cloudflare/kumo/components/button';
import { Input } from '@cloudflare/kumo/components/input';
import { TranslateIcon } from '@phosphor-icons/react/Translate';
import { api, returnPath } from './api.js';
import fieldNotes from './art/field-notes.webp';
import tides from './art/tides.webp';
import moon from './art/moon.webp';
import mark from '../../client/web/assets/mark.png';

export function Brand({ t }) {
  return <div className="brand-lockup"><img src={mark} width="46" height="46" alt="" /><span>{t('灯豆阅读', 'Lampbean')}</span></div>;
}

export default function Access({ t, lang, setLang, mode, onSuccess, local }) {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const next = returnPath(query.get('next'));
  const linkQuery = next === '/' ? '' : '?' + new URLSearchParams({ next });
  const setup = mode === 'setup', join = mode === 'join';
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const title = local ? t('打开本机书库', 'Open your local library')
    : setup ? t('创建管理员账号', 'Create your administrator account')
    : join ? t('加入书库', 'Join the library') : t('登录书库', 'Sign in to your library');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const password = values.get('password'), name = values.get('name').trim();
    if ((setup || join) && new TextEncoder().encode(password).length < 8) {
      setMessage(t('密码至少需要 8 个字节。', 'Use at least 8 bytes for the password.'));
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const invite = values.get('invite')?.trim();
      const result = await api(setup || join ? '/auth/register' : '/auth/login', {
        method: 'POST', body: { name, password, ...(invite && { invite }) },
      });
      await onSuccess(result.user, next);
    } catch (error) {
      if (error.status === 401) setMessage(t('用户名或密码有误。', 'The username or password is incorrect.'));
      else if (error.status === 403) setMessage(setup ? t('书库已初始化，请登录。', 'This library has been set up. Sign in to continue.') : t('请检查邀请码，或联系书库管理员。', 'Check the invitation code or contact your library administrator.'));
      else if (error.status === 409) setMessage(t('此用户名已被使用。', 'This username is already in use.'));
      else if (error.status === 429) setMessage(t('尝试过于频繁，请稍后再试。', 'Too many attempts. Try again in a moment.'));
      else setMessage(error.status ? t('账号信息未通过校验。', 'Check your account details.') : t('无法连接到书库。', 'Could not reach the library.'));
    } finally { setBusy(false); }
  }

  return <div className="access-view">
    <header className="access-header"><Brand t={t} />
      <Button variant="ghost" icon={<TranslateIcon size={18} />} onClick={() => setLang(lang === 'en' ? 'zh-CN' : 'en')}>{lang === 'en' ? '简体中文' : 'English'}</Button>
    </header>
    <main className="access-main">
      <section className="access-form" aria-labelledby="access-title">
        <h1 id="access-title">{title}</h1>
        <p>{local ? t('请从灯豆阅读客户端打开，或使用 rd-local 启动时显示的本机链接。', 'Open Lampbean on this device, or follow the local link printed by rd-local.')
          : setup ? t('这是书库的首个账号，可管理成员和邀请。', 'This first account can manage members and invitations.')
          : join ? t('使用书库管理员发给你的邀请码注册。', 'Register with an invitation from your library administrator.')
          : t('使用此书库的账号，继续上次的阅读。', 'Use your library account to pick up where you left off.')}</p>
        {!local && <form onSubmit={submit}>
          <Input label={t('用户名', 'Username')} id="account-name" name="name" autoComplete="username" maxLength={128} required />
          <Input label={t('密码', 'Password')} id="account-password" name="password" type="password" autoComplete={setup || join ? 'new-password' : 'current-password'} required />
          {join && <Input label={t('邀请码', 'Invitation code')} name="invite" autoComplete="off" defaultValue={query.get('invite') || ''} />}
          {message && <p className="form-error" role="alert">{message}</p>}
          <Button type="submit" variant="primary" disabled={busy}>{busy ? t('正在连接…', 'Connecting…') : setup ? t('创建账号并进入书库', 'Create account and open library') : join ? t('创建账号', 'Create account') : t('登录', 'Sign in')}</Button>
        </form>}
        {!local && (!setup && !join ? <Link className="access-link" to={'/join' + linkQuery}>{t('使用邀请码加入', 'Join with an invitation')}</Link>
          : (!setup || message) && <Link className="access-link" to={'/login' + linkQuery}>{t('返回登录', 'Back to sign in')}</Link>)}
      </section>
      <aside className="access-art" aria-hidden="true"><div className="access-books"><img src={tides} alt="" /><img src={fieldNotes} alt="" /><img src={moon} alt="" /></div><div className="access-plank" /></aside>
    </main>
  </div>;
}
