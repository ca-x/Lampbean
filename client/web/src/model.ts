import type { Schemas } from "./generated-api";

export type Section = "shelf" | "notes" | "stats" | "transfer" | "settings";
export type Sort = "recent" | "added" | "title" | "progress";
export const materials = ["oak", "walnut", "metal", "glass", "enamel"] as const;
export type Material = typeof materials[number];
export const shelfDepths = ["continuous", "1", "2", "3", "4"] as const;
export type ShelfDepth = typeof shelfDepths[number];
export const shelfBackboards = ["off", "light", "dark"] as const;
export type ShelfBackboard = typeof shelfBackboards[number];

export function resolveShelfBackboard(value: string | null | undefined, material: Material): ShelfBackboard {
  if (value === "on" || value === "1") return material === "walnut" ? "dark" : "light";
  return shelfBackboards.find(option => option === value) ?? "off";
}
export type ReadingState = "allStates" | "readLater" | "unread" | "inProgress" | "halfway" | "finished";
export const readingStates: ReadingState[] = ["allStates", "readLater", "inProgress", "halfway", "unread", "finished"];

export function lastReadAt(book: Pick<Book, "last_read_at">, lastOpened = 0): number {
  return Math.max(book.last_read_at || 0, lastOpened);
}

export function matchesReadingState(book: Pick<Book, "last_read_at" | "percent" | "read_later">, state: ReadingState, lastOpened?: number): boolean {
  const started = book.percent > 0 || lastReadAt(book, lastOpened) > 0;
  switch (state) {
    case "readLater": return book.read_later === true;
    case "unread": return !started;
    case "inProgress": return started && book.percent < 100;
    case "halfway": return book.percent >= 50 && book.percent < 100;
    case "finished": return book.percent >= 100;
    default: return true;
  }
}
export const layouts = ["grid", "gallery", "list"] as const;
export type Layout = typeof layouts[number];
export type Locale = "system" | "zh-CN" | "en";
export type Appearance = "system" | "light" | "dark";
export type Mode = "local" | "remote" | "web";
export type User = Schemas["User"];
export interface Connection { origin: string; token: string; user: User }
export type Book = Schemas["Document"];
export type RemoteBook = Schemas["RemoteBook"];
type SortableBook = Pick<Book, "id" | "title" | "authors" | "format" | "percent" | "last_read_at" | "added_at">;
export type CloudBook = SortableBook & {remoteId: string; docId: string | null; sourceId: string};
export type ShelfBook = Book | CloudBook;
export function isCloudBook(book: ShelfBook): book is CloudBook { return "remoteId" in book; }
export function cloudBook(entry: RemoteBook): CloudBook {
  return {
    id:"remote:"+entry.id, remoteId:entry.id, docId:entry.doc_id, sourceId:entry.source_id, title:entry.title, authors:entry.source_name,
    format:entry.format, added_at:0, percent:0, last_read_at:0
  };
}
export function downloadRequestId(random:{getRandomValues?:(bytes:Uint8Array)=>void} | undefined = globalThis.crypto): string | undefined {
  const bytes = new Uint8Array(16);
  try {
    // HTTP LAN hosts can fill random bytes even when randomUUID is unavailable.
    if (!random?.getRandomValues) return;
    random.getRandomValues(bytes);
  } catch { return; }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
}
export type Locator = Schemas["Locator"];
export type Hit = Schemas["SearchHit"];
export type Note = Schemas["Annotation"];

export function locationIndex(locator: Locator): number {
  return locator.kind === "fixed" ? locator.page : locator.section;
}
export interface NativeLibrary {
  open(): Promise<Connection>;
  shareCard?(path:string, title:string): Promise<void>;
  cameraAvailable?(): Promise<boolean>;
  scanOrigin?(camera:boolean): Promise<string | null>;
  beforePage?(origin:string):Promise<void>;
  importPath?(path: string, connection: Connection): Promise<string>;
}
export const sections: Section[] = ["shelf", "notes", "stats", "transfer", "settings"];
export const formats = ["pdf", "epub", "fb2", "fbz", "mdz", "zip", "cbz", "mobi", "azw", "azw3", "prc", "djv", "djvu", "txt", "text", "md", "markdown", "html", "htm", "xhtml", "jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff"];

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

function byAdded(a: SortableBook, b: SortableBook, locale: string): number {
  return b.added_at - a.added_at || a.title.localeCompare(b.title, locale) || a.id.localeCompare(b.id);
}
function byRecent(a: SortableBook, b: SortableBook, recent: Record<string, number>, locale: string): number {
  return lastReadAt(b, recent[b.id]) - lastReadAt(a, recent[a.id]) || byAdded(a, b, locale);
}

// Count and pick the last unfinished book in the current scope without sorting a second list.
export function readingSummary<T extends SortableBook>(books: T[], recent: Record<string, number>, locale: string) {
  let lead: T | undefined, count = 0;
  for (const book of books) {
    if (!matchesReadingState(book, "inProgress", recent[book.id])) continue;
    count++;
    if (!lead || byRecent(book, lead, recent, locale) < 0) lead = book;
  }
  return {lead, count};
}
export function sortedBooks<T extends SortableBook>(books: T[], query: string, order: Sort, recent: Record<string, number>, locale: string): T[] {
  const q = query.trim().toLocaleLowerCase();
  const filtered = q ? books.filter(b => [b.title, b.authors, b.format].some(s => s.toLocaleLowerCase().includes(q))) : books.slice();
  return filtered.sort((a, b) => {
    if (order === "title") return a.title.localeCompare(b.title, locale) || a.id.localeCompare(b.id);
    if (order === "progress" && a.percent !== b.percent) return b.percent - a.percent;
    return order === "recent" ? byRecent(a, b, recent, locale) : byAdded(a, b, locale);
  });
}
export function readerPath(id: string, language: string, locator?: Locator): string {
  const page = locator && locationIndex(locator);
  return "/reader?id=" + encodeURIComponent(id) + "&lang=" + encodeURIComponent(language)
    + (page !== undefined ? "&page=" + Math.max(0, page) : "")
    + (locator?.kind === "reflow" && (locator.para ?? 0) > 0 ? "&para=" + locator.para : "");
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
