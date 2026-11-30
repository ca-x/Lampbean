import React from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Feedback, useResources } from "./PageParts.jsx";

const endpoint = ["/admin/metrics"];
const count = value => Number.isSafeInteger(value) && value >= 0;

function bytes(value, lang) {
  let amount = value, scale = 0;
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  while (amount >= 1024 && scale < units.length - 1) { amount /= 1024; scale++; }
  return new Intl.NumberFormat(lang, { maximumFractionDigits: scale ? 1 : 0 }).format(amount) + " " + units[scale];
}

export default function AdminMetrics({ api, lang, t }) {
  const resource = useResources(api, endpoint), data = resource.data?.[0];
  const missing = t("暂不可用", "Unavailable");
  const numbers = new Intl.NumberFormat(lang);
  const requests = count(data?.cache_hits) && count(data.cache_misses) ? data.cache_hits + data.cache_misses : null;
  const hitRate = requests === 0 ? t("暂无请求", "No requests yet") : count(requests)
    ? new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 1 }).format(data.cache_hits / requests) : missing;
  return <section className="admin-metrics" aria-labelledby="admin-metrics-title">
    <div className="admin-section-head">
      <h2 id="admin-metrics-title">{t("运行状态", "System status")}</h2>
      <Button variant="secondary" disabled={resource.loading} onClick={resource.reload}>{t("刷新指标", "Refresh metrics")}</Button>
    </div>
    {resource.loading && <p role="status" className="lb-subtle">{t("正在读取运行指标…", "Loading metrics…")}</p>}
    <Feedback t={t} error={resource.error && (data ? t("刷新失败，以下是上一次读取的指标。", "Refresh failed. Showing the previous metrics.") : t("无法读取运行指标，请重试。", "Metrics could not be loaded. Try again."))}/>
    {data && <><dl className="stats-totals admin-metric-totals">
      <div><dt>{t("页面缓存命中率", "Page cache hit rate")}</dt><dd>{hitRate}</dd>
        {count(requests) && <small>{t("命中 " + numbers.format(data.cache_hits) + " / " + numbers.format(requests) + " 次请求",
          numbers.format(data.cache_hits) + " hits / " + numbers.format(requests) + " requests")}</small>}</div>
      <div><dt>{t("OCR 队列", "OCR queue")}</dt><dd>{count(data.ocr_jobs) ? numbers.format(data.ocr_jobs) : missing}</dd>
        <small>{t("等待中和运行中的任务", "Queued and running jobs")}</small></div>
      <div><dt>{t("书库磁盘占用", "Library disk usage")}</dt><dd>{count(data.library_bytes) ? bytes(data.library_bytes, lang) : missing}</dd>
        <small>{t("包含书籍、数据库与缓存，读数保留五分钟", "Books, database and cache. This reading is cached for five minutes.")}</small></div>
    </dl>
    <dl className="admin-metric-details">
      <div><dt>{t("页面缓存占用 / 上限", "Page cache usage / limit")}</dt>
        <dd>{count(data.cache_bytes) ? bytes(data.cache_bytes, lang) : missing} / {count(data.cache_limit_bytes) ? bytes(data.cache_limit_bytes, lang) : missing}</dd></div>
      <div><dt>{t("SQLite 忙碌次数", "SQLite busy events")}</dt><dd>{count(data.sqlite_busy_total) ? numbers.format(data.sqlite_busy_total) : missing}</dd></div>
    </dl></>}
  </section>;
}
