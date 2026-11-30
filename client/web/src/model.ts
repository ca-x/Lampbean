import type { Schemas } from "./generated-api";

export type Section = "shelf" | "notes" | "stats" | "transfer" | "settings";
export type Sort = "recent" | "added" | "title" | "progress";
export const materials = ["oak", "walnut", "metal", "glass", "enamel"] as const;
export type Material = typeof materials[number];
export type ReadingState = "allStates" | "unread" | "inProgress" | "halfway" | "finished";
export const readingStates: ReadingState[] = ["allStates", "inProgress", "halfway", "unread", "finished"];

export function lastReadAt(book: Book, lastOpened = 0): number {
  return Math.max(book.last_read_at || 0, lastOpened);
}

export function matchesReadingState(book: Book, state: ReadingState, lastOpened?: number): boolean {
  const started = book.percent > 0 || lastReadAt(book, lastOpened) > 0;
  switch (state) {
    case "unread": return !started;
    case "inProgress": return started && book.percent < 100;
    case "halfway": return book.percent >= 50 && book.percent < 100;
    case "finished": return book.percent >= 100;
    default: return true;
  }
}
export type Layout = "grid" | "list";
export type Locale = "system" | "zh-CN" | "en";
export type Appearance = "system" | "light" | "dark";
export type Mode = "local" | "remote" | "web";
export type User = Schemas["User"];
export interface Connection { origin: string; token: string; user: User }
export type Book = Schemas["Document"];
export type Locator = Schemas["Locator"];
export type Hit = Schemas["SearchHit"];
export type Note = Schemas["Annotation"];

export function locationIndex(locator: Locator): number {
  return locator.kind === "fixed" ? locator.page : locator.section;
}
export interface NativeLibrary {
  open(): Promise<Connection>;
  cameraAvailable?(): Promise<boolean>;
  scanOrigin?(camera:boolean): Promise<string | null>;
  beforePage?(origin:string):Promise<void>;
  importPath?(path: string, connection: Connection): Promise<void>;
}
export const sections: Section[] = ["shelf", "notes", "stats", "transfer", "settings"];
export const formats = ["pdf","epub","txt","md","cbz","fb2","png","jpg","jpeg","webp","mobi","azw3","djvu"];

export function serverOrigin(value: string): string | null {
  try {
    const input = value.trim();
    if (input.length > 2048 || !/^https?:\/\/[^\s\\/?#@]+\/?$/i.test(input) || /[\u0000-\u001f\u007f]/.test(input)) return null;
    const u = new URL(input);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.search || u.hash || u.pathname !== "/") return null;
    return u.origin;
  } catch { return null; }
}

export function bridgeUrl(origin: string, path: string): string {
  const u = new URL(path, origin);
  if (u.origin !== origin || u.username || u.password || !/^\/bridge\/[A-Za-z0-9_-]+$/.test(u.pathname)) throw new Error("bridge");
  return u.href;
}

export function sortedBooks(books: Book[], query: string, order: Sort, recent: Record<string, number>, locale: string): Book[] {
  const q = query.trim().toLocaleLowerCase();
  const filtered = q ? books.filter(b => [b.title, b.authors, b.format].some(s => s.toLocaleLowerCase().includes(q))) : books.slice();
  return filtered.sort((a, b) => {
    if (order === "title") return a.title.localeCompare(b.title, locale) || a.id.localeCompare(b.id);
    if (order === "progress" && a.percent !== b.percent) return b.percent - a.percent;
    if (order === "recent") {
      const difference = lastReadAt(b, recent[b.id]) - lastReadAt(a, recent[a.id]);
      if (difference) return difference;
    }
    return b.added_at - a.added_at || a.title.localeCompare(b.title, locale) || a.id.localeCompare(b.id);
  });
}
export function readerPath(id: string, language: string, locator?: Locator): string {
  const page = locator && locationIndex(locator);
  return "/reader?id=" + encodeURIComponent(id) + "&lang=" + encodeURIComponent(language)
    + (page !== undefined ? "&page=" + Math.max(0, page) : "");
}
export function shelfSize(width: number, idiom = "desktop"): "phone" | "pad" | "desktop" {
  if (idiom === "phone") return "phone";
  if (idiom === "pad") return width < 600 ? "phone" : "pad";
  return width < 640 ? "phone" : width < 1024 ? "pad" : "desktop";
}
export function columns(content: number, compact = false): number {
  if (compact) return Math.max(2, Math.min(5, Math.floor((content + 12) / 109)));
  return Math.max(2, Math.min(6, Math.floor((content + 12) / 174)));
}
