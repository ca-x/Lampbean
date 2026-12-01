import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { Input } from '@cloudflare/kumo/components/input';

function KeyManager({ api, t }) {
  const [keys, setKeys] = useState(null), [retry, setRetry] = useState(0);
  const [name, setName] = useState(''), [issued, setIssued] = useState(null), [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const operation = useRef(false), confirmButton = useRef(null), nameField = useRef(null);
  const secretField = useRef(null);
  useEffect(() => { if (issued) secretField.current?.focus(); }, [issued]);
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
  return <div className="st-stack st-mcp">
    <section className="st-group">
      <h2>{t('连接 MCP 客户端','Connect an MCP client')}</h2>
      <div className="st-box"><div className="st-row">
        <Input label={t('MCP 服务器地址','MCP server URL')} value={endpoint} readOnly onFocus={e=>e.target.select()}/>
        <Button variant="secondary" onClick={()=>copy(endpoint,t('已复制服务器地址。','Server URL copied.'))}>{t('复制地址','Copy URL')}</Button>
      </div></div>
    </section>
    <section className="st-group">
      <h2>{t('访问令牌','Access tokens')}</h2>
      <p className="st-hint">{t('为每个客户端创建一个令牌。持有者可以读取你的藏书、正文片段、笔记和阅读统计。','Create one token per client. It grants read access to your books, passages, notes, and reading activity.')}</p>
      <div className="st-box">
        {keys && !issued && <form onSubmit={create} ref={nameField} className="st-row">
          <Input label={t('令牌名称','Token name')} placeholder={t('例如：桌面 Codex','e.g. Desktop Codex')} value={name} maxLength={128} required onChange={e=>setName(e.target.value)}/>
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>{t('创建令牌','Create token')}</Button>
        </form>}
        {issued && <div className="st-mcp-secret">
          <Input ref={secretField} label={t('访问令牌','Access token')} value={issued.token} readOnly autoComplete="off" spellCheck={false} onFocus={e=>e.target.select()}/>
          <p className="st-hint">{t('请现在复制并保存到客户端。离开此页后，密钥将不再显示。','Copy this key to your client now. It will be hidden when you leave this page.')}</p>
          <div className="st-row-actions">
            <Button variant="primary" onClick={()=>copy(issued.token,t('已复制访问令牌。','Access token copied.'))}>{t('复制令牌','Copy token')}</Button>
            <Button variant="secondary" onClick={()=>{setIssued(null);setNotice('');requestAnimationFrame(()=>nameField.current?.querySelector('input')?.focus());}}>{t('完成','Done')}</Button>
          </div>
        </div>}
        {keys && keys.map(row=><div key={row.id} className="st-mcp-entry">
          <div className="st-row"><strong>{row.name}</strong>
            {confirm?.id!==row.id && <Button variant="ghost" aria-label={t('撤销','Revoke')+' · '+row.name} disabled={busy}
              id={'mcp-key-'+row.id} onClick={()=>{setConfirm(row);setError('');setNotice('');}}>{t('撤销','Revoke')}</Button>}
          </div>
          {confirm?.id===row.id && <div className="st-mcp-confirm">
            <p>{t('撤销后，使用「'+row.name+'」的客户端将无法再读取书库。','Revoking “'+row.name+'” will disconnect clients using this token.')}</p>
            <div className="st-row-actions">
              <Button ref={confirmButton} variant="secondary" disabled={busy} onClick={()=>{setConfirm(null);requestAnimationFrame(()=>document.getElementById('mcp-key-'+row.id)?.focus());}}>{t('取消','Cancel')}</Button>
              <Button variant="destructive" disabled={busy} onClick={revoke}>{t('确认撤销','Confirm revocation')}</Button>
            </div>
          </div>}
        </div>)}
        {keys?.length===0 && <p className="st-row st-hint">{t('暂无 MCP 令牌。','No MCP tokens yet.')}</p>}
        {!keys && !error && <p role="status" className="st-row">{t('正在读取令牌…','Loading tokens…')}</p>}
      </div>
    </section>
    {error && <div role="alert">{error} {!keys && <Button variant="secondary" onClick={()=>setRetry(n=>n+1)}>{t('重试','Retry')}</Button>}</div>}
    <p role="status" className="st-hint">{notice}</p>
  </div>;
}

export default function SettingsMcp({ api, offline, t }) {
  return offline ? <p className="st-hint">{t('联网后可管理 MCP 令牌。','Connect to manage MCP tokens.')}</p> : <KeyManager api={api} t={t}/>;
}
