# Lampbean desktop · Reading room

## Atmosphere and palette
The work surface is a page, not a dashboard. Keep book covers, the warm lamp and the material of the shelf as the focal points. The sidebar is a quieter strip of linen. `web/theme.json` owns the colors: paper `background` #FCFBF8 / #161D1C, linen `sidebar` #F1F3ED / #1D2624, ink `foreground` #202D29 / #EDF3EF, pine `primary` #17634F / #8DD6BA. Use `accent` for selection and `ring` for keyboard focus. E-ink overrides the roles in `display.ts`.

## Type and layout
Use system text and native CJK fallback. One 28 pt semibold page title, 18–19 pt section heads, 14 pt controls, 12 pt metadata. Space on a 4 pt grid. At 1024 pt and above, a 212 pt rail anchors navigation; profile and connection live below it. The shelf header puts the count by its title, import on the right, search and view choices below. Reserve most of the page for books. Below 1024 use the compact rail; below 640 use bottom tabs. Keep phone and tablet targets at least 44 pt.

## Controls
Use Longbridge for desktop commands and grouped search, nsh-icon Lucide outlines at 16–20 pt. Keep a label on primary actions and a tooltip and accessible name on icon controls. Use 8 pt corners and tonal selection. Do not stack bordered panels, introduce gradients, duplicate the page title or present connection status by color alone.

## Motion inventory
Selection changes tint in place. Hover and keyboard focus highlight only the target; presses use short (100 ms) feedback. Menus fade and scale from their anchor (145 ms). Covers keep their proportions when a shelf reflows. No ambient loops or animated page entry. Respect reduced motion and use static controls and menus for E-ink. Web and reader SVG animations belong to Kubai, not the native shell.
