import React from "react";

export default function ReadingPlanProgress({ plan, t }) {
  const target = plan.minutes * 60;
  const read = Math.floor(plan.today_seconds / 60);
  const text = t(`已读 ${read} / ${plan.minutes} 分钟`, `${read} of ${plan.minutes} min read`);
  return <div className="reading-plan-progress">
    <progress max={target} value={Math.min(plan.today_seconds, target)}
      aria-label={t("今天的读书计划进度", "Today's reading plan progress")} aria-valuetext={text}/>
    <small>{text}{plan.today_seconds >= target && t(" · 已达标", " · Goal reached")}</small>
  </div>;
}
