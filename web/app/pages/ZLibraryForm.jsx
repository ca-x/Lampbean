import React, { useId, useMemo, useState } from 'react';
import { Button } from '@cloudflare/kumo/components/button';
import { Input } from '@cloudflare/kumo/components/input';
import { Choice, Feedback, Modal, jsonRequest, useAction, useResources } from './PageParts.jsx';

const endpoint = '/remote/zlibrary/sources';

function mirrorOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return null;
    url.hostname = url.hostname.replace(/\.$/, '');
    return url.origin;
  } catch {
    return null;
  }
}

export default function ZLibraryForm({ plugin, source, api, t, close, saved }) {
  const path = source ? endpoint + '/' + encodeURIComponent(source.id) : endpoint;
  const paths = useMemo(() => source ? [path] : [], [source, path]);
  const info = useResources(api, paths), action = useAction();
  const current = info.data?.[0];
  const [name, setName] = useState(source?.name ?? 'Z-Library');
  const [mirror, setMirror] = useState(null);
  const [method, setMethod] = useState(source ? 'keep' : 'login');
  const [proxy, setProxy] = useState(source ? 'keep' : 'default');
  const mirrorList = useId();
  const wait = Boolean(source && !current);
  const mirrorValue = mirror ?? current?.mirror ?? plugin.default_mirror;
  const mirrorChanged = current && mirrorOrigin(mirrorValue) !== mirrorOrigin(current.mirror);
  const authMethod = mirrorChanged && method === 'keep' ? 'login' : method;
  const mirrorHelp = plugin.custom_mirror_editable === false
    ? t('填写内置镜像或管理员批准的 HTTPS 地址。', 'Use a built-in mirror or an HTTPS address approved by your administrator.')
    : t('填写你信任的 HTTPS 镜像地址。', 'Use the HTTPS address of a mirror you trust.');
  const authOptions = [
    { value:'login', label:t('使用邮箱和密码登录', 'Sign in with email and password') },
    { value:'session', label:t('导入已有会话', 'Import an existing session') },
  ];
  const proxyOptions = [
    { value:'default', label:plugin.server_proxy ? t('使用服务器代理', 'Use server proxy') : t('使用书库默认设置（直连）', 'Use library default (direct)') },
    { value:'direct', label:t('直连', 'Direct connection') },
    { value:'custom', label:t('自定义代理', 'Custom proxy') },
  ];
  if (source && !mirrorChanged) {
    authOptions.unshift({ value:'keep', label:t('保留当前会话', 'Keep current session') });
  }
  if (source) {
    proxyOptions.unshift({ value:'keep', label:t('保留当前设置', 'Keep current setting') });
  }
  function submit(event) {
    event.preventDefault();
    if (wait) return;
    const values = new FormData(event.currentTarget);
    const body = { name:name.trim(), mirror:mirrorValue.trim() };
    if (authMethod === 'login') body.auth = { method:authMethod, email:values.get('email'), passphrase:values.get('passphrase') };
    if (authMethod === 'session') body.auth = { method:authMethod, user_id:values.get('user_id'), user_key:values.get('user_key') };
    if (plugin.proxy_editable && proxy !== 'keep') {
      body.proxy = proxy === 'custom' ? { mode:proxy, url:values.get('proxy_url') } : { mode:proxy };
    }
    void action.run(async () => {
      await api(path, jsonRequest(source ? 'PUT' : 'POST', body));
      saved();
    });
  }
  return <Modal open close={close} busy={action.busy}
    title={source ? t('编辑 Z-Library 连接', 'Edit Z-Library connection') : t('连接 Z-Library', 'Connect Z-Library')}>
    {wait ? <>
      <Feedback error={info.error} retry={info.error && info.reload} t={t}/>
      {!info.error && <p className="st-hint" role="status">{t('正在读取连接设置…', 'Loading connection settings…')}</p>}
    </> : <form className="lb-form" method="post" action={'/api/v1' + path} onSubmit={submit}>
      <Input label={t('书架名称', 'Shelf name')} name="name" value={name} maxLength={128} required autoFocus disabled={action.busy}
        onChange={event => setName(event.target.value)}/>
      <Input label={t('镜像地址', 'Mirror URL')} name="mirror" type="url" value={mirrorValue} list={mirrorList}
        maxLength={1024} required spellCheck={false} autoCapitalize="none" autoCorrect="off" disabled={action.busy}
        description={mirrorChanged ? t('更换镜像后，请重新登录或导入该镜像的会话。', 'Sign in again or import a session for the new mirror.') : mirrorHelp}
        onChange={event => setMirror(event.target.value)}/>
      <datalist id={mirrorList}>
        {[plugin.default_mirror, ...(plugin.server_mirrors ?? [])].map(url => <option key={url} value={url}/>)}
      </datalist>
      <Choice label={t('账号连接方式', 'Account connection')} options={authOptions} value={authMethod} onChange={setMethod} disabled={action.busy}/>
      {authMethod === 'login' && <>
        <Input label={t('Z-Library 邮箱', 'Z-Library email')} name="email" type="email" autoComplete="username" maxLength={320}
          required disabled={action.busy}/>
        <Input label={t('Z-Library 密码', 'Z-Library password')} name="passphrase" type="password" autoComplete="current-password"
          maxLength={4096} required disabled={action.busy}/>
      </>}
      {authMethod === 'session' && <>
        <Input label="remix_userid" name="user_id" inputMode="numeric" pattern="[0-9]+" maxLength={32}
          autoComplete="off" required disabled={action.busy}/>
        <Input label="remix_userkey" name="user_key" type="password" maxLength={1024} autoComplete="off" required disabled={action.busy}/>
      </>}
      {plugin.proxy_editable ? <>
        <Choice label={t('连接代理', 'Connection proxy')} options={proxyOptions} value={proxy} onChange={setProxy} disabled={action.busy}/>
        {proxy === 'custom' && <Input label={t('代理地址', 'Proxy URL')} name="proxy_url" type="password" maxLength={4096}
          autoComplete="off" description={t('支持 HTTP、HTTPS、SOCKS5 和 SOCKS5H。', 'Supports HTTP, HTTPS, SOCKS5 and SOCKS5H.')}
          required disabled={action.busy}/>}
        {proxy === 'keep' && current?.proxy_mode === 'custom' && <p className="st-hint">{t('此连接使用自定义代理。', 'This connection uses a custom proxy.')}</p>}
      </> : plugin.server_proxy && <p className="st-hint">{t('此连接使用管理员配置的代理。', 'This connection uses the proxy configured by the administrator.')}</p>}
      <Feedback error={action.error} t={t}/>
      <div className="lb-actions">
        <Button type="button" variant="secondary" disabled={action.busy} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" variant="primary" disabled={action.busy}>
          {action.busy ? t('正在验证连接…', 'Checking connection…') : source ? t('保存连接', 'Save connection') : t('连接书架', 'Connect shelf')}
        </Button>
      </div>
    </form>}
  </Modal>;
}
