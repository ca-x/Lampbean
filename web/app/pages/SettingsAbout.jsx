import React from "react";
import ArrowDownIcon from 'kubai-icons-react/line/icons/arrow-down';
import ArrowUpRightIcon from 'kubai-icons-react/line/icons/arrow-up-right';
import { Glyph } from '../Glyph.jsx';
import { version, build } from "../../../client/web/nsh.json";

const releases = "https://github.com/ca-x/Lampbean/releases";
const download = releases + "/download/v" + version + "/Lampbean-" + version + "-";

export default function SettingsAbout({ t, status }) {
  function clients(title, platforms) {
    return <section className="st-group"><h2>{title}</h2><ul className="st-index">
      {platforms.map(([name, detail, file, label]) => <li key={file}>
        <div className="st-item-text"><strong>{name}</strong><small>{detail}</small></div>
        <a className="st-text-link" href={download + file}
          aria-label={t("下载", "Download") + " " + name + " · " + label}>{label}<Glyph as={ArrowDownIcon} size={15}/></a>
      </li>)}
    </ul></section>;
  }
  return <div className="st-stack">
    <section className="st-group">
      <div className="st-row st-about-product"><img src="/logo.png" width="60" height="60" alt=""/>
        <div className="st-item-text"><h2>{t("灯豆阅读", "Lampbean")}</h2>
          <small>{t("版本 ", "Version ")}{version} · {t("构建 ", "Build ")}{build}</small></div>
      </div>
      <div className="st-box">
        <div className="st-row"><strong>{t("当前书库", "Current library")}</strong><span>{status.mode === "local" ? t("本机书库", "Local library") : t("服务器书库", "Server library")}</span></div>
        <div className="st-row"><strong>{t("版本说明", "Release notes")}</strong>
          <a className="st-text-link" href={releases + "/tag/v" + version} target="_blank" rel="noreferrer">v{version}<Glyph as={ArrowUpRightIcon} size={15}/></a></div>
      </div>
    </section>
    {clients(t("桌面客户端", "Desktop clients"), [
      ["Windows", "x86_64", "windows-x86_64.zip", t("免安装 ZIP", "Portable ZIP")],
      ["macOS", "Apple Silicon", "macos.zip", "ZIP"],
      ["Linux", "x86_64", "linux-x86_64.tar.gz", "tar.gz"],
    ])}
    {clients(t("手机与平板", "Phones and tablets"), [
      ["Android", "arm64-v8a · x86_64", "android-arm64-v8a-x86_64.apk", "APK"],
      ["iPhone / iPad", t("真机安装需自行签名", "Device build for self-signing"), "ios.zip", "ZIP"],
      [t("iOS 模拟器", "iOS Simulator"), "Apple Silicon", "ios-simulator.zip", "ZIP"],
    ])}
  </div>;
}
