// The Web and native shells use the same imported navigation artwork.
import shelfLight from "../assets/navigation/light/shelf.png";
import notesLight from "../assets/navigation/light/notes.png";
import statsLight from "../assets/navigation/light/stats.png";
import transferLight from "../assets/navigation/light/transfer.png";
import settingsLight from "../assets/navigation/light/settings.png";
import adminLight from "../assets/navigation/light/admin.png";
import shelfDark from "../assets/navigation/dark/shelf.png";
import notesDark from "../assets/navigation/dark/notes.png";
import statsDark from "../assets/navigation/dark/stats.png";
import transferDark from "../assets/navigation/dark/transfer.png";
import settingsDark from "../assets/navigation/dark/settings.png";
import adminDark from "../assets/navigation/dark/admin.png";
import shelfEink from "../assets/navigation/eink/shelf.png";
import notesEink from "../assets/navigation/eink/notes.png";
import statsEink from "../assets/navigation/eink/stats.png";
import transferEink from "../assets/navigation/eink/transfer.png";
import settingsEink from "../assets/navigation/eink/settings.png";
import adminEink from "../assets/navigation/eink/admin.png";

export const navigationIcons = {
  light: {
    shelf: shelfLight,
    notes: notesLight,
    stats: statsLight,
    transfer: transferLight,
    settings: settingsLight,
    admin: adminLight,
  },
  dark: {
    shelf: shelfDark,
    notes: notesDark,
    stats: statsDark,
    transfer: transferDark,
    settings: settingsDark,
    admin: adminDark,
  },
  eink: {
    shelf: shelfEink,
    notes: notesEink,
    stats: statsEink,
    transfer: transferEink,
    settings: settingsEink,
    admin: adminEink,
  },
} as const;
