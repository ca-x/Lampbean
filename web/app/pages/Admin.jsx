import React, { useState } from "react";
import AdminMetrics from "./AdminMetrics.jsx";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { Switch } from "@cloudflare/kumo/components/switch";
import { Tabs } from "@cloudflare/kumo/primitives/tabs";
import { useLocation } from "react-router-dom";
import { Table } from "@cloudflare/kumo/components/table";
import { Choice, Feedback, Modal, dateTime, jsonRequest, useAction, useResources } from "./PageParts.jsx";

const sources = ["/users", "/invites", "/settings/registration"];
const mib = 1024 * 1024;

const sections = [
  ["members", "成员", "Members"], ["invitations", "邀请码", "Invitations"], ["registration", "注册", "Registration"], ["metrics", "运行状态", "System status"],
];

function AdminPage({ api, user, t, lang, refreshUser, navigate }) {
  const location = useLocation(), fragment = location.hash.slice(1);
  const tab = sections.some(([value]) => value === fragment) ? fragment : "members";
  const rows = useResources(api,sources), action = useAction();
  const [users = [], invites = [], registration] = rows.data || [];
  const [member, setMember] = useState(null), [name, setName] = useState(""), [password, setPassword] = useState("");
  const [role, setRole] = useState("member"), [quota, setQuota] = useState("");
  const [inviteRole, setInviteRole] = useState("member"), [issued, setIssued] = useState(null), [confirm, setConfirm] = useState(null);
  const roles = [{value:"member",label:t("成员","Member")},{value:"admin",label:t("管理员","Administrator")}];
  const roleName = value => roles.find(item => item.value === value)?.label || value;
  function edit(account) {
    setMember(account);setName(account.name || "");setPassword("");setRole(account.role || "member");
    setQuota(account.quota_bytes == null ? "" : String(account.quota_bytes / mib));
  }
  function closeEditor() { setMember(null);setPassword(""); }
  async function save(event) {
    event.preventDefault();
    await action.run(async () => {
      const payload = { name:name.trim(), role };
      if (password) {
        const bytes = new TextEncoder().encode(password).length;
        if (bytes < 8 || bytes > 1024) throw new Error(t("密码应为 8 至 1024 个字节。","Use a password of 8 to 1024 bytes."));
        payload.password = password;
      }
      if (quota !== "") payload.quota_bytes = Math.round(Number(quota) * mib);
      const editing = !!member.id;
      await api(editing?"/users/"+encodeURIComponent(member.id):"/users",jsonRequest(editing?"PATCH":"POST",payload));
      closeEditor();rows.reload();
      if (member.id === user.id) await refreshUser();
    },t("账号已保存","Account saved"));
  }
  async function confirmChange() {
    await action.run(async () => {
      const id = encodeURIComponent(confirm.item.id);
      if (confirm.kind === "invite") await api("/invites/"+id,{method:"DELETE"});
      else if (confirm.item.disabled) await api("/users/"+id,jsonRequest("PATCH",{disabled:false}));
      else await api("/users/"+id,{method:"DELETE"});
      setConfirm(null);rows.reload();
    });
  }
  const confirmTitle = confirm?.kind === "invite" ? t("撤销邀请码？","Revoke invitation?") : confirm?.item.disabled ? t("启用账号？","Enable account?") : t("停用账号？","Disable account?");
  function selectTab(value) {
    if (value !== tab) navigate("/admin" + location.search + (value === "members" ? "" : "#" + value), {preventScrollReset:true});
  }
  return <section className="lb-page admin-page" aria-labelledby="admin-title">
    <header className="lb-header"><h1 id="admin-title">{t("书库管理","Administration")}</h1></header>
    <Feedback error={rows.error} retry={rows.error && rows.reload} t={t}/>
    {!rows.data && rows.loading && <p role="status">{t("正在加载成员…","Loading members…")}</p>}
    <Tabs.Root value={tab} onValueChange={selectTab}>
      <Tabs.List className="admin-tabs" aria-label={t("管理功能","Administration sections")}>
        {sections.map(([value,zh,en]) => <Tabs.Tab key={value} value={value}>{t(zh,en)}</Tabs.Tab>)}
      </Tabs.List>
      <Tabs.Panel value="members" className="admin-panel">
        {rows.data && <>
          <div className="admin-section-head"><h2>{t("书库成员","Library members")} <span className="admin-count">{users.length}</span></h2>
            <Button variant="primary" onClick={() => edit({})}>{t("创建账号","Create account")}</Button></div>
          <div className="admin-members lb-table"><Table><Table.Header><Table.Row>
            <Table.Head>{t("账号","Account")}</Table.Head><Table.Head>{t("权限","Role")}</Table.Head><Table.Head>{t("操作","Actions")}</Table.Head></Table.Row></Table.Header>
            <Table.Body>{users.map(account => <Table.Row key={account.id}><Table.Cell><strong>{account.name}</strong>
              {account.id === user.id && <small className="admin-account-state">{t("当前账号","Your account")}</small>}
              {account.disabled && <small className="admin-account-state">{t("已停用","Disabled")}</small>}</Table.Cell>
              <Table.Cell>{roleName(account.role)}</Table.Cell>
              <Table.Cell><div className="admin-member-actions">
                <Button variant="ghost" aria-label={t("编辑 ","Edit ")+account.name} onClick={() => edit(account)}>{t("编辑","Edit")}</Button>
                {account.id !== user.id && <Button variant="ghost" aria-label={(account.disabled?t("启用 ","Enable "):t("停用 ","Disable "))+account.name}
                  onClick={() => setConfirm({kind:"member",item:account})}>{account.disabled?t("启用","Enable"):t("停用","Disable")}</Button>}
              </div></Table.Cell></Table.Row>)}</Table.Body></Table></div>
        </>}
      </Tabs.Panel>
      <Tabs.Panel value="invitations" className="admin-panel">
        {rows.data && <>
          <form className="admin-invite-form" onSubmit={e => {e.preventDefault();action.run(async () => {
            setIssued(await api("/invites",jsonRequest("POST",{role:inviteRole})));rows.reload();
          });}}>
            <Choice label={t("受邀者权限","Invitee role")} options={roles} value={inviteRole} onChange={setInviteRole}/>
            <Button type="submit" variant="primary" disabled={action.busy}>{t("创建邀请码","Create invitation")}</Button>
          </form>
          <h2>{t("有效邀请码","Active invitations")} <span className="admin-count">{invites.length}</span></h2>
          {invites.length ? <ul className="admin-invites">{invites.map(invite => <li key={invite.id}>
            <div><strong>{roleName(invite.role)}</strong> <code>{invite.id.slice(0,8)}</code>
              <p className="lb-subtle">{t("到期","Expires")} · {dateTime(invite.expires_at,lang)}</p></div>
            <Button variant="secondary" aria-label={t("撤销 ","Revoke ")+invite.id.slice(0,8)} onClick={() => setConfirm({kind:"invite",item:invite})}>{t("撤销","Revoke")}</Button>
          </li>)}</ul> : <p className="admin-empty">{t("没有有效的邀请码。","No active invitations.")}</p>}
        </>}
      </Tabs.Panel>
      <Tabs.Panel value="registration" className="admin-panel">
        {registration && <section className="admin-registration">
          <h2>{t("注册方式","Registration policy")}</h2>
          <Switch checked={registration.open} disabled={action.busy || rows.loading} label={t("允许公开注册","Allow public registration")}
            onCheckedChange={open => action.run(async () => {await api("/settings/registration",jsonRequest("PATCH",{open}));rows.reload();})}/>
          <p className="lb-subtle">{registration.open?t("访客可以创建成员账号。","Visitors can create member accounts."):t("新成员需要邀请码或管理员创建的账号。","New members need an invitation or an account created by an administrator.")}</p>
        </section>}
      </Tabs.Panel>
      <Tabs.Panel value="metrics" className="admin-panel">
        {tab === "metrics" && <AdminMetrics api={api} lang={lang} t={t}/>}
      </Tabs.Panel>
    </Tabs.Root>
    <Feedback error={!member && !confirm && !issued && action.error} notice={!issued && action.notice} t={t}/>
    <Modal open={!!member} close={closeEditor} busy={action.busy} title={member?.id?t("编辑账号","Edit account"):t("创建账号","Create account")}>
      <form className="lb-form" onSubmit={save}>
        <Input label={t("用户名","Username")} value={name} required maxLength={128} autoComplete="off" autoFocus onChange={e => setName(e.target.value)}/>
        <Input label={member?.id?t("新密码（选填）","New password (optional)"):t("密码","Password")} type="password" autoComplete="new-password" required={!member?.id} value={password} onChange={e => setPassword(e.target.value)}/>
        <Choice label={t("权限","Role")} value={role} onChange={setRole} options={roles}/>
        <Input type="number" label={t("存储配额（MiB）","Storage quota (MiB)")} min={0} step="any" value={quota} onChange={e => setQuota(e.target.value)}/>
        <Feedback error={action.error} t={t}/><div className="lb-actions"><Button variant="secondary" type="button" onClick={closeEditor}>{t("取消","Cancel")}</Button>
          <Button variant="primary" type="submit" disabled={action.busy || !name.trim()}>{t("保存","Save")}</Button></div>
      </form>
    </Modal>
    <Modal open={!!issued} close={() => setIssued(null)} title={t("一次性邀请码","One-time invitation")}>
      <p>{t("请将此码交给受邀者。关闭后无法再次查看。","Share this code with the invitee. It is shown only once.")}</p>
      <Input label={t("邀请码","Invitation code")} readOnly value={issued?.token || ""} onFocus={e => e.target.select()}/>
      <Feedback error={action.error} notice={action.notice} t={t}/>
      <div className="lb-actions"><Button variant="secondary" onClick={() => setIssued(null)}>{t("完成","Done")}</Button>
        <Button onClick={() => action.run(async () => {
          if (!navigator.clipboard) throw new Error(t("请选中邀请码并手动复制。","Select the invitation code and copy it manually."));
          await navigator.clipboard.writeText(issued.token);
        },t("已复制邀请码","Invitation copied"))}>{t("复制邀请码","Copy invitation")}</Button></div>
    </Modal>
    <Modal open={!!confirm} close={() => setConfirm(null)} busy={action.busy} title={confirmTitle}>
      <p><strong>{confirm?.kind === "invite" ? confirm.item.id.slice(0,8) : confirm?.item.name}</strong></p>
      <p>{confirm?.kind === "invite"?t("此邀请码将立即失效。","This invitation will expire immediately."):confirm?.item.disabled?
        t("此成员将可以重新登录。","This member will be able to sign in again."):t("此账号的所有会话将退出，书库数据将保留。","This member’s sessions will end. Their library data will be retained.")}</p>
      <Feedback error={action.error} t={t}/><div className="lb-actions"><Button variant="secondary" onClick={() => setConfirm(null)}>{t("取消","Cancel")}</Button>
        <Button disabled={action.busy} variant={confirm?.item.disabled?"primary":"destructive"} onClick={confirmChange}>{t("确认","Confirm")}</Button></div>
    </Modal>
  </section>;
}

export default function Admin(props) {
  if (props.status?.mode !== "server" || props.user?.role !== "admin") return <section className="lb-page"><h1>{props.t("书库管理","Administration")}</h1>
    <p>{props.t("此页面仅供服务端管理员使用。","This page is available to server administrators.")}</p>
    <div><Button onClick={() => props.navigate("/settings")}>{props.t("返回设置","Back to settings")}</Button></div></section>;
  return <AdminPage key={props.user.id} {...props}/>;
}
