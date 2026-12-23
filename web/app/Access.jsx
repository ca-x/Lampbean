import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '@cloudflare/kumo/components/button';
import { Input } from '@cloudflare/kumo/components/input';
import LanguagesIcon from 'kubai-icons-react/line/icons/languages';
import EyeIcon from 'kubai-icons-react/line/icons/eye';
import EyeOffIcon from 'kubai-icons-react/line/icons/eye-off';
import { Glyph } from './Glyph.jsx';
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
  const [failure, setFailure] = useState(null);
  const [visiblePassword, setVisiblePassword] = useState(false);
  const messages = {
    name: t('请输入用户名。', 'Enter your username.'),
    password: t('请输入密码。', 'Enter your password.'),
    length: t('密码长度需为 8 至 1024 字节。', 'Use a password of 8 to 1024 bytes.'),
    credentials: t('用户名或密码有误。', 'The username or password is incorrect.'),
    registered: t('书库已初始化，请登录。', 'This library has been set up. Sign in to continue.'),
    invite: t('请检查邀请码，或联系书库管理员。', 'Check the invitation code or contact your library administrator.'),
    denied: t('请联系书库管理员确认账号状态。', 'Contact your library administrator about this account.'),
    conflict: t('此用户名已被使用。', 'This username is already in use.'),
    limit: t('尝试过于频繁，请稍后再试。', 'Too many attempts. Try again in a moment.'),
    invalid: t('请检查账号信息。', 'Check your account details.'),
    network: t('无法连接到书库。', 'Could not reach the library.'),
  };
  const title = local ? t('打开本机书库', 'Open your local library')
    : setup ? t('创建管理员账号', 'Create your administrator account')
    : join ? t('加入书库', 'Join the library') : t('登录书库', 'Sign in to your library');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget, values = new FormData(form);
    const password = values.get('password'), name = values.get('name').trim();
    function report(code, field) {
      setFailure({code, field});
      if (field) form.elements.namedItem(field)?.focus();
    }
    if (!name) return report('name', 'name');
    if (!password) return report('password', 'password');
    const bytes = new TextEncoder().encode(password).length;
    if ((setup || join) && (bytes < 8 || bytes > 1024)) return report('length', 'password');
    setBusy(true);
    setFailure(null);
    try {
      const invite = values.get('invite')?.trim();
      const result = await api(setup || join ? '/auth/register' : '/auth/login', {
        method: 'POST', body: { name, password, ...(invite && { invite }) },
      });
      await onSuccess(result.user);
    } catch (error) {
      if (error.status === 401) report('credentials', 'password');
      else if (error.status === 403) report(setup ? 'registered' : join ? 'invite' : 'denied', join ? 'invite' : undefined);
      else if (error.status === 409) report('conflict', 'name');
      else if (error.status === 429) report('limit');
      else report(error.status ? 'invalid' : 'network');
    } finally { setBusy(false); }
  }
  function fieldState(name) {
    return failure?.field === name ? {'aria-invalid': true, 'aria-describedby': 'account-error', variant: 'error'} : {};
  }

  return <div className="access-view">
    <header className="access-header"><Brand t={t} />
      <Button variant="ghost" lang={lang === 'en' ? 'zh-CN' : 'en'} icon={<Glyph as={LanguagesIcon} size={18} />} onClick={() => setLang(lang === 'en' ? 'zh-CN' : 'en')}>{lang === 'en' ? '简体中文' : 'English'}</Button>
    </header>
    <main className="access-main">
      <section className="access-form" aria-labelledby="access-title">
        <h1 id="access-title">{title}</h1>
        <p>{local ? t('请从灯豆阅读客户端打开，或使用 rd-local 启动时显示的本机链接。', 'Open Lampbean on this device, or follow the local link printed by rd-local.')
          : setup ? t('这是书库的首个账号，可管理成员和邀请。', 'This first account can manage members and invitations.')
          : join ? t('使用书库管理员发给你的邀请码注册。', 'Register with an invitation from your library administrator.')
          : t('使用此书库的账号，继续上次的阅读。', 'Use your library account to pick up where you left off.')}</p>
        {!local && <form onSubmit={submit} noValidate aria-busy={busy} onInput={() => failure && setFailure(null)}>
          <Input label={t('用户名', 'Username')} id="account-name" name="name" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={128} required {...fieldState('name')}/>
          <div className="access-password">
            <Input label={t('密码', 'Password')} id="account-password" name="password" type={visiblePassword ? 'text' : 'password'} autoComplete={setup || join ? 'new-password' : 'current-password'} required {...fieldState('password')}/>
            <button type="button" className="password-reveal" aria-label={t('显示密码', 'Show password')} aria-pressed={visiblePassword}
              onClick={() => setVisiblePassword(value => !value)}>{visiblePassword ? <Glyph as={EyeOffIcon} size={19}/> : <Glyph as={EyeIcon} size={19}/>}</button>
          </div>
          {join && <Input label={t('邀请码', 'Invitation code')} name="invite" autoComplete="off" autoCapitalize="none" spellCheck={false} defaultValue={query.get('invite') || ''} {...fieldState('invite')}/>}
          {failure && <p className="form-error" role="alert" id="account-error">{messages[failure.code]}</p>}
          <Button type="submit" variant="primary" disabled={busy}>{busy ? t('正在连接…', 'Connecting…') : setup ? t('创建账号并进入书库', 'Create account and open library') : join ? t('创建账号', 'Create account') : t('登录', 'Sign in')}</Button>
        </form>}
        {!local && (!setup && !join ? <Link className="access-link" to={'/join' + linkQuery}>{t('使用邀请码加入', 'Join with an invitation')}</Link>
          : (!setup || failure?.code === 'registered') && <Link className="access-link" to={'/login' + linkQuery}>{t('返回登录', 'Back to sign in')}</Link>)}
      </section>
      <aside className="access-art" aria-hidden="true"><div className="access-books"><img src={tides} alt="" /><img src={fieldNotes} alt="" /><img src={moon} alt="" /></div><div className="access-plank" /></aside>
    </main>
  </div>;
}
