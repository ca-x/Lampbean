import { reduceMotion, setColorScheme, setTheme, signal } from "nsh";
import type { Appearance } from "./model";

export const eink = signal(false);
export const staticDisplay = () => eink() || reduceMotion();
const paper = {
  background:"#ffffff", foreground:"#151515", card:"#ffffff", "card-foreground":"#151515",
  popover:"#ffffff", "popover-foreground":"#151515", sidebar:"#f5f5f5", "sidebar-foreground":"#151515",
  primary:"#151515", "primary-foreground":"#ffffff", accent:"#dddddd", "accent-foreground":"#151515",
  secondary:"#eeeeee", "secondary-foreground":"#151515", muted:"#eeeeee", "muted-foreground":"#454545",
  border:"#777777", input:"#666666", ring:"#161616", destructive:"#242424", "chart-1":"#333333",
  "shelf-shadow":"#00000000", "ambient-shadow":"#00000000", "contact-shadow":"#00000000",
  "oak-back":"#ffffff", "walnut-back":"#ffffff", "metal-back":"#ffffff", "glass-back":"#ffffff",
  "enamel-back":"#ffffff", floating:"#ffffff", "floating-edge":"#555555", "paper-edge":"#777777",
  "ink-label":"#151515", "ink-label-text":"#ffffff", track:"#dddddd", "folder-paper":"#dddddd"
};
export function applyDisplay(enabled:boolean, appearance:Appearance) {
  eink.set(enabled);
  setColorScheme(enabled ? "light" : appearance);
  setTheme(enabled ? {cssVars:{light:paper, dark:paper}} : null);
}
