import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { Input } from '@cloudflare/kumo/components/input';

function KeyManager({ api, t }) {
  const [keys, setKeys] = useState(null), [retry, setRetry] = useState(0);
  const [name, setName] = useState(''), [issued, setIssued] = useState(null), [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const operation = useRef(false), confirmButton = useRef(null), nameField = useRef(null);
  const endpoint = location.origin + '/mcp';
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api('/keys', {signal:controller.signal}).then(rows => {
      if (!controller.signal.aborted) setKeys(rows.filter(row => row.scope === 'mcp'));
    }).catch(() => {
      if (!controller.signal.aborted) setError(t('无法读取令牌。', 'Could not load tokens.'));
    });
    return () => controller.abort();
  }, [api, retry, t]);
  useEffect(() => { if (confirm) confirmButton.current?.focus(); }, [confirm]);
  async function mutate(work) {
    if (operation.current || !navigator.onLine) return;
    operation.current = true; setBusy(true); setError(''); setNotice('');
    try { await work(); }
    catch { setError(t('操作失败，请重试。', 'Could not complete this change. Try again.')); }
    finally { operation.current = false; setBusy(false); }
  }
  function create(event) {
    event.preventDefault();
    if (!name.trim()) return;
    if (new TextEncoder().encode(name.trim()).length>128) {
      setError(t('令牌名称最多 128 字节。','Use a token name of at most 128 bytes.'));
      return;
    }
    void mutate(async () => {
      const row = await api('/keys', {method:'POST', body:{name:name.trim(), scope:'mcp'}});
      setKeys(current => [{id:row.id, name:row.name}, ...current]);
      setIssued(row); setName('');
    });
  }
  function revoke() {
    void mutate(async () => {
      const row = confirm;
      await api('/keys/' + encodeURIComponent(row.id), {method:'DELETE'});
      setKeys(current => current.filter(key => key.id !== row.id));
      if (issued?.id === row.id) setIssued(null);
      setConfirm(null); setNotice(t('已撤销令牌。', 'Token revoked.'));
      requestAnimationFrame(() => nameField.current?.querySelector('input')?.focus());
    });
  }
  async function copy(value, message) {
    setError(''); setNotice('');
    try { await navigator.clipboard.writeText(value); setNotice(message); }
    catch { setError(t('请选中字段内容并手动复制。','Select the field and copy it manually.')); }
  }
  return <div className="profile-mcp">
    <p className="profile-hint">{t('持有令牌的客户端可读取你的藏书、正文片段、笔记和阅读统计。','Clients with a token can read your books, passages, notes, and reading activity.')}</p>
    <div className="profile-key-field">
      <Input label={t('MCP 服务器地址','MCP server URL')} value={endpoint} readOnly onFocus={e=>e.target.select()}/>
      <Button variant="secondary" onClick={()=>copy(endpoint,t('已复制服务器地址。','Server URL copied.'))}>{t('复制地址','Copy URL')}</Button>
    </div>
    {keys && <form onSubmit={create} ref={nameField} className="profile-key-field">
      <Input label={t('令牌名称','Token name')} value={name} maxLength={128} required onChange={e=>setName(e.target.value)}/>
      <Button type="submit" variant="primary" disabled={busy || !!issued || !name.trim()}>{t('创建令牌','Create token')}</Button>
    </form>}
    {issued && <section className="profile-token" aria-label={t('新令牌','New token')}>
      <p role="status">{t('请将令牌保存到 MCP 客户端。它仅在此处显示一次。','Save this token in your MCP client. It is shown here once.')}</p>
      <Input label={t('访问令牌','Access token')} value={issued.token} readOnly autoComplete="off" spellCheck={false} onFocus={e=>e.target.select()}/>
      <div className="profile-photo-actions">
        <Button onClick={()=>copy(issued.token,t('已复制访问令牌。','Access token copied.'))}>{t('复制令牌','Copy token')}</Button>
        <Button variant="secondary" onClick={()=>{setIssued(null);setNotice('');nameField.current?.querySelector('input')?.focus();}}>{t('完成','Done')}</Button>
      </div>
    </section>}
    {keys && (keys.length ? <ul>{keys.map(row=><li key={row.id}>
      <strong>{row.name}</strong>
      {confirm?.id!==row.id && <Button variant="ghost" aria-label={t('撤销','Revoke')+' · '+row.name} disabled={busy}
        id={'mcp-key-'+row.id} onClick={()=>{setConfirm(row);setError('');setNotice('');}}>{t('撤销','Revoke')}</Button>}
      {confirm?.id===row.id && <div className="profile-revoke">
        <p>{t('使用此令牌的客户端将失去书库访问权限。','Clients using this token will lose access to your library.')}</p>
        <div className="profile-photo-actions">
          <Button ref={confirmButton} variant="secondary" disabled={busy} onClick={()=>{setConfirm(null);requestAnimationFrame(()=>document.getElementById('mcp-key-'+row.id)?.focus());}}>{t('取消','Cancel')}</Button>
          <Button variant="destructive" disabled={busy} onClick={revoke}>{t('确认撤销','Confirm revocation')}</Button>
        </div>
      </div>}
    </li>)}</ul> : <p className="profile-hint">{t('暂无 MCP 令牌。','No MCP tokens yet.')}</p>)}
    {error && <div role="alert">{error} {!keys && <Button variant="secondary" onClick={()=>setRetry(n=>n+1)}>{t('重试','Retry')}</Button>}</div>}
    {notice && <p className="profile-feedback" role="status">{notice}</p>}
  </div>;
}

export default function ProfileMcpKeys({ api, offline, t }) {
  const [open, setOpen] = useState(false);
  return <details className="profile-security" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{t('MCP 访问令牌','MCP access tokens')}</summary>
    {open && (offline ? <p className="profile-offline">{t('联网后可管理 MCP 令牌。','Connect to manage MCP tokens.')}</p> : <KeyManager api={api} t={t}/>)}
  </details>;
}
