import { computed, Text, View } from "nsh";
import { Select } from "nsh/base";
import * as s from "./service";
import { language, tr } from "./strings";
import { menuEdge, menuSurface, Muted, touchLayout } from "./ui";

// Host ICU versions differ. These regions also provide Chinese city search
// on hosts that only expose IANA identifiers or do not enumerate their zones.
const cities: Record<string, string> = {
  "Asia/Shanghai":"上海", "Asia/Hong_Kong":"香港", "Asia/Taipei":"台北", "Asia/Macau":"澳门",
  "Asia/Urumqi":"乌鲁木齐", "Asia/Tokyo":"东京", "Asia/Seoul":"首尔", "Asia/Singapore":"新加坡",
  "Asia/Bangkok":"曼谷", "Asia/Kolkata":"加尔各答", "Asia/Dubai":"迪拜", "Asia/Kuala_Lumpur":"吉隆坡",
  "Europe/London":"伦敦", "Europe/Paris":"巴黎", "Europe/Berlin":"柏林", "Europe/Madrid":"马德里",
  "Europe/Moscow":"莫斯科", "Europe/Kyiv":"基辅", "America/New_York":"纽约", "America/Chicago":"芝加哥",
  "America/Denver":"丹佛", "America/Los_Angeles":"洛杉矶", "America/Toronto":"多伦多",
  "America/Vancouver":"温哥华", "America/Sao_Paulo":"圣保罗", "Pacific/Honolulu":"檀香山",
  "Pacific/Auckland":"奥克兰", "Australia/Sydney":"悉尼", "Africa/Cairo":"开罗", "Africa/Johannesburg":"约翰内斯堡"
};

function zoneName(id:string) {
  if (id === "UTC") return tr("utc");
  if (language() === "zh-CN" && cities[id]) return cities[id];
  return (id.split("/").at(-1) || id).replaceAll("_", " ");
}

export function TimeZoneChoice() {
  const current = () => s.connection()?.user.tz || "UTC";
  const system = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const available = Intl.supportedValuesOf?.("timeZone") ?? [];
  const items = computed(() => {
    const ids = new Set(["UTC", ...Object.keys(cities), ...available, current()]);
    if (system) ids.add(system);
    return [...ids].sort().map(value => ({value, title:zoneName(value) + " · " + value}));
  });
  return <View class="gap-2">
    <Text class="font-medium text-foreground">{tr("readingZone")}</Text>
    <Select testID="reading-time-zone" accessibilityLabel={tr("readingZone")} searchable
      disabled={s.offline() || s.working()} value={current()} items={items()}
      onChange={e=>{if (e.value) void s.chooseTimeZone(e.value);}}
      searchPlaceholder={tr("zoneSearch")} searchAccessibilityLabel={tr("zoneSearch")}
      searchClass="bg-card border-b border-border px-3 text-base text-foreground" searchStyle={{minHeight:44}}
      empty={<View class="p-3"><Muted>{tr("noZone")}</Muted></View>}
      popupStyle={menuSurface()} popupStartingStyle={menuEdge()} popupEndingStyle={menuEdge()}
      itemStyle={{minHeight:touchLayout()?48:44}} itemClass="group justify-center rounded-lg px-3 hover:bg-muted focus:bg-muted selected:bg-accent"
      renderItem={item=><View class="flex-row items-center gap-2">
        <View class="flex-1"><Text class="text-sm font-medium text-popover-foreground">{zoneName(item.value)}</Text><Muted>{item.value}</Muted></View>
        <Text accessible={false} class="text-accent-foreground opacity-0 group-selected:opacity-100">✓</Text>
      </View>}
      trigger={<View class="flex-row items-center gap-3 rounded-lg border border-border bg-card px-3 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        style={{minHeight:48}}>
        <View class="flex-1"><Text class="text-sm font-medium text-foreground">{zoneName(current())}</Text><Muted>{current()}</Muted></View>
        <Text accessible={false} class="text-muted-foreground">▾</Text>
      </View>}/>
    <Muted>{tr("zoneHint")}</Muted>
  </View>;
}
