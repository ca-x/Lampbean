import React, { useMemo, useState } from "react";
import { Combobox } from "@cloudflare/kumo/components/combobox";

// Keep common cities searchable in Chinese as well as by their IANA identifier.
const cities = {
  "Asia/Shanghai": "上海", "Asia/Hong_Kong": "香港", "Asia/Taipei": "台北",
  "Asia/Macau": "澳门", "Asia/Urumqi": "乌鲁木齐", "Asia/Tokyo": "东京",
  "Asia/Seoul": "首尔", "Asia/Singapore": "新加坡", "Asia/Bangkok": "曼谷",
  "Asia/Kolkata": "加尔各答", "Asia/Dubai": "迪拜", "Asia/Kuala_Lumpur": "吉隆坡",
  "Europe/London": "伦敦", "Europe/Paris": "巴黎", "Europe/Berlin": "柏林",
  "Europe/Madrid": "马德里", "Europe/Moscow": "莫斯科", "Europe/Kyiv": "基辅",
  "America/New_York": "纽约", "America/Chicago": "芝加哥", "America/Denver": "丹佛",
  "America/Los_Angeles": "洛杉矶", "America/Toronto": "多伦多", "America/Vancouver": "温哥华",
  "America/Sao_Paulo": "圣保罗", "Pacific/Honolulu": "檀香山", "Pacific/Auckland": "奥克兰",
  "Australia/Sydney": "悉尼", "Africa/Cairo": "开罗", "Africa/Johannesburg": "约翰内斯堡",
};

function zoneInfo(id, lang) {
  const chinese = lang === "zh-CN";
  if (id === "UTC") return { id, name: chinese ? "协调世界时" : "Coordinated Universal Time" };
  try {
    const format = new Intl.DateTimeFormat(lang, { timeZone: id, timeZoneName: "longGeneric" });
    const city = id.split("/").at(-1).replaceAll("_", " ");
    const local = chinese && (cities[id] || format.formatToParts().find(part => part.type === "timeZoneName")?.value);
    return { id, name: local || city };
  } catch {
    return { id, name: chinese ? "已保存的时区" : "Saved time zone", unavailable: true };
  }
}

export default function SettingsTimeZone({ value, savedValue, onChange, disabled, lang, t }) {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const stored = useMemo(() => zoneInfo(savedValue, lang), [savedValue, lang]);
  // Construct the localized list only when this control is used.
  const choices = useMemo(() => {
    if (!used) return [stored];
    const system = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    const supported = Intl.supportedValuesOf?.("timeZone") || [];
    const identifiers = new Set(["UTC", ...Object.keys(cities), ...supported, system, savedValue]);
    return [...identifiers].filter(Boolean).sort().map(id => zoneInfo(id, lang))
      .filter(zone => !zone.unavailable || zone.id === savedValue);
  }, [used, stored, savedValue, lang]);
  const label = t("阅读统计时区", "Reading time zone");
  const search = t("搜索城市或时区", "Search cities or time zones");
  return <Combobox items={choices} value={choices.find(zone => zone.id === value) || stored}
    disabled={disabled} open={open} onOpenChange={next => { if (next) setUsed(true); setOpen(next); }}
    itemToStringLabel={zone => zone.name + " · " + zone.id}
    isItemEqualToValue={(item, selected) => item.id === selected.id}
    onValueChange={zone => { if (zone && !zone.unavailable) onChange(zone.id); }}>
    <Combobox.TriggerValue className="st-zone-trigger" aria-label={label}>
      {zone => zone?.name + " · " + zone?.id}
    </Combobox.TriggerValue>
    <Combobox.Content align="end" className="st-zone-popup">
      <Combobox.Input placeholder={search} aria-label={search}/>
      <Combobox.Empty>{t("没有匹配的时区", "No matching time zones")}</Combobox.Empty>
      <Combobox.List>{zone => <Combobox.Item key={zone.id} value={zone} disabled={zone.unavailable}>
        <span className="st-zone-option"><span>{zone.name}</span><small>{zone.id}</small></span>
      </Combobox.Item>}</Combobox.List>
    </Combobox.Content>
  </Combobox>;
}
