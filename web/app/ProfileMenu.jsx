import ProfileMcpKeys from './ProfileMcpKeys.jsx';
import React, { useRef, useState } from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { Dialog } from '@cloudflare/kumo/components/dialog';
import { Input } from '@cloudflare/kumo/components/input';
import { XIcon } from '@phosphor-icons/react/X';
import { useLocation, useNavigate } from 'react-router-dom';

export function Avatar({ user }) {
  const name = user.nickname || user.name;
  return <span className="profile-avatar" aria-hidden="true">
    {Array.from(name.trim())[0]}
    {user.avatar_url && <img key={user.avatar_url} src={user.avatar_url} alt=""
      onError={event => { event.currentTarget.hidden = true; }}/>}
  </span>;
}

function ProfileFields({ user, status, t, offline, api, refreshUser }) {
  const [nickname, setNickname] = useState(user.nickname || user.name);
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState(null);
  const picker = useRef(null), running = useRef(false);
  const locked = busy || offline;
  function notice(section) {
    if (feedback?.section !== section) return null;
    return <p className="profile-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>;
  }
  async function change(section, work, success) {
    if (running.current || offline || !navigator.onLine) return;
    running.current = true; setBusy(true); setFeedback(null);
    try {
      await work();
      setFeedback({section, text: success});
    } catch (error) {
      const text = error.status === 400 && section === 'password' ? t('请检查当前密码。', 'Check your current password.')
        : error.status === 400 && section === 'nickname' ? t('请检查昵称的长度与字符。', 'Check the length and characters in your nickname.')
        : error.status === 400 && section === 'avatar' ? t('无法读取这张图片，请选择另一张。', 'This image could not be read. Choose another image.')
        : error.status || error instanceof TypeError ? t('保存失败，请重试。', 'Could not save your changes. Try again.') : error.message;
      setFeedback({section, error: true, text});
    } finally {
      running.current = false; setBusy(false);
    }
  }
  function choosePhoto() {
    if (window.lampbeanNativeAvatar === true && typeof window.nsh?.postMessage === 'function') {
      window.nsh.postMessage(JSON.stringify({type:'pickProfileAvatar'}));
    } else {
      picker.current.click();
    }
  }
  async function pickAvatar(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    await change('avatar', async () => {
      if (!file.size || file.size > 2 * 1024 * 1024) throw new Error(t('请选择不超过 2 MiB 的图片。', 'Choose an image up to 2 MiB.'));
      const fallback = {png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp'};
      const type = file.type || fallback[file.name.split('.').pop().toLowerCase()];
      if (!Object.values(fallback).includes(type)) throw new Error(t('请选择 PNG、JPEG 或 WebP 图片。', 'Choose a PNG, JPEG or WebP image.'));
      const updated = await api('/me/avatar', {method:'PUT', headers:{'Content-Type':type}, body:file});
      await refreshUser(updated);
    }, t('头像已更新。', 'Profile photo updated.'));
  }
  function saveName(event) {
    event.preventDefault();
    change('nickname', async () => {
      const updated = await api('/me', {method:'PATCH', body:{nickname:nickname.trim()}});
      await refreshUser(updated); setNickname(updated.nickname);
    }, t('昵称已保存。', 'Nickname saved.'));
  }
  function savePassword(event) {
    event.preventDefault();
    const form = event.currentTarget, values = new FormData(form);
    change('password', async () => {
      const current = values.get('current'), next = values.get('new');
      const bytes = new TextEncoder().encode(next).length;
      if (bytes < 8 || bytes > 1024) {
        form.elements.namedItem('new').focus();
        throw new Error(t('新密码长度需为 8 至 1024 字节。', 'Use a new password of 8 to 1024 bytes.'));
      }
      try {
        await api('/me/password', {method:'POST', body:{current_password:current, new_password:next}});
      } catch (error) {
        if (error.status === 400) form.elements.namedItem('current').focus();
        throw error;
      }
      form.reset();
    }, t('密码已更新。', 'Password updated.'));
  }
  return <>
    {offline && <p className="profile-offline" role="status">{t('联网后可修改账号资料。','Connect to edit your profile.')}</p>}
    <section className="profile-photo">
      <div className="profile-person"><Avatar user={user}/><div><strong>{user.nickname || user.name}</strong>
        <p>{t('登录名', 'Sign-in name')} · {user.name}</p></div></div>
      <div className="profile-photo-actions">
        <Button variant="secondary" disabled={locked} data-lampbean-avatar-picker="" onClick={choosePhoto}>{t('更换头像','Change photo')}</Button>
        {user.avatar_url && <Button variant="ghost" disabled={locked} onClick={() => change('avatar', async () =>
          refreshUser(await api('/me/avatar', {method:'DELETE'})), t('头像已移除。','Profile photo removed.'))}>{t('移除头像','Remove photo')}</Button>}
        <input type="file" ref={picker} accept="image/png,image/jpeg,image/webp" hidden disabled={locked} onChange={pickAvatar}/>
      </div>
      <p className="profile-hint">{t('PNG、JPEG 或 WebP，最大 2 MiB。','PNG, JPEG or WebP, up to 2 MiB.')}</p>
      {notice('avatar')}
    </section>
    <form className="profile-nickname" onSubmit={saveName}>
      <Input label={t('昵称','Nickname')} name="nickname" value={nickname} disabled={locked} autoComplete="nickname"
        required onChange={event => setNickname(event.target.value)}/>
      <Button type="submit" variant="primary" disabled={locked || !nickname.trim() || nickname.trim() === (user.nickname || user.name)}>{t('保存昵称','Save nickname')}</Button>
      {notice('nickname')}
    </form>
    {status.mode === 'server' && <details className="profile-security"><summary>{t('修改密码','Change password')}</summary>
      <form onSubmit={savePassword}>
        <Input label={t('当前密码','Current password')} name="current" type="password" autoComplete="current-password" disabled={locked} required/>
        <Input label={t('新密码','New password')} name="new" type="password" autoComplete="new-password" disabled={locked} required/>
        {notice('password')}
        <Button type="submit" variant="secondary" disabled={locked}>{t('更新密码','Update password')}</Button>
      </form>
    </details>}
    <ProfileMcpKeys api={api} offline={offline} t={t}/>
  </>;
}

export default function ProfileMenu(props) {
  const { t, user } = props, location = useLocation(), navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const deepLink = location.pathname === '/settings' && location.hash === '#account';
  const nickname = user.nickname || user.name;
  function setOpen(next) {
    setOpened(next);
    if (!next && deepLink) navigate(location.pathname + location.search, {replace:true, preventScrollReset:true});
  }
  return <Dialog.Root open={opened || deepLink} onOpenChange={setOpen}>
    <Dialog.Trigger className="profile-trigger" aria-label={t('个人资料','Profile') + ' · ' + nickname}>
      <Avatar user={user}/><span className="profile-trigger-name">{nickname}</span>
    </Dialog.Trigger>
    <Dialog className="profile-dialog">
      <div className="profile-title"><Dialog.Title>{t('个人资料','Profile')}</Dialog.Title>
        <Dialog.Close className="profile-close" aria-label={t('关闭','Close')}><XIcon size={20}/></Dialog.Close></div>
      {(opened || deepLink) && <ProfileFields key={user.id} {...props}/>}
    </Dialog>
  </Dialog.Root>;
}
