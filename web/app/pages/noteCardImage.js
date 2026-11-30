import { clearCache, layoutWithLines, prepareWithSegments } from "@chenglou/pretext";
import mark from "../../../client/web/assets/mark.png";

const WIDTH = 640, INSET = 50, MAX_HEIGHT = 850;
const serif = '"Lampbean Card Serif", "Lampbean Card WenKai", Georgia, "Songti SC", serif';
const sans = 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
const paper = "#f7f5ed", ink = "#262b26", muted = "#515e53", rule = "#c7d0c0";
const fonts = new Map();

function loadFace(name, file) {
  if (!fonts.has(name)) fonts.set(name,
    new FontFace(name, 'url("/assets/app/type/' + file + '")').load().then(face => { document.fonts.add(face); clearCache(); })
      .catch(() => { fonts.delete(name); }));
  return fonts.get(name);
}

export async function loadImage(source) {
  const image = new Image();
  image.src = source;
  await image.decode();
  return image;
}

export function imageBlob(canvas, type = "image/png", quality) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("image")), type, quality));
}

function lines(text, font, width, height) {
  return layoutWithLines(prepareWithSegments(text, font, { whiteSpace: "pre-wrap" }), width, height).lines.map(line => line.text);
}

function crop(ctx, image, x, y, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  const sw = width / scale, sh = height / scale;
  ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, x, y, width, height);
}

export async function composeCard({ quote, thought, title, author, position, date, art, lang, t }) {
  const resources = [loadFace("Lampbean Card Serif", "source-serif-4-latin-standard-normal.woff2")];
  if (lang === "zh-CN" || /[\p{Script=Han}]/u.test(quote + thought + title + author))
    resources.push(loadFace("Lampbean Card WenKai", "LXGWWenKai-Regular.woff2"));
  const [picture, logo] = await Promise.all([art ? loadImage(art) : null, loadImage(mark), ...resources]);
  const width = WIDTH - 2 * INSET, artWidth = 144;
  const titleWidth = width - (picture ? artWidth + 28 : 0);
  const titleFont = "27px " + serif;
  const titleLines = lines(title, titleFont, titleWidth, 34);
  const details = [author, position].filter(Boolean).join(" · ");
  const sourceFont = "15px " + sans;
  const detailLines = details ? lines(details, sourceFont, titleWidth, 23) : [];
  // Keep the source compact even for imported metadata with exceptionally long titles.
  const fit = (items, count) => items.length <= count ? items : [...items.slice(0, count - 1), items[count - 1].replace(/\s+$/, "") + "…"];
  const headerTitle = fit(titleLines, 3), headerDetail = fit(detailLines, 2);
  const titleHeight = headerTitle.length * 34 + (details ? 9 + headerDetail.length * 23 : 0);
  const headerHeight = Math.max(picture ? 126 : 66, titleHeight);
  const bodyStart = INSET + headerHeight + 47;
  const quoteFont = "29px " + serif, thoughtFont = quote ? "21px " + serif : quoteFont;
  const pages = [[]];
  let y = bodyStart;
  const bodyEnd = MAX_HEIGHT - 90;
  let page = pages[0];
  const startPage = () => { page = []; pages.push(page); y = bodyStart; };

  function addSection(text, font, leading, label) {
    if (!text) return;
    const rows = lines(text, font, width, leading);
    const gap = page.length ? 26 : 0;
    if (y + gap + leading + (label ? 28 : 0) > bodyEnd) startPage();
    if (page.length) y += gap;
    if (label) {
      page.push({ text: label, font: "600 14px " + sans, color: muted, y: y + 15 });
      y += 30;
    }
    for (const row of rows) {
      if (y + leading > bodyEnd) startPage();
      page.push({ text: row, font, color: ink, y: y + leading * .76 });
      y += leading;
    }
  }
  addSection(quote, quoteFont, 44);
  addSection(thought, thoughtFont, quote ? 33 : 44, quote ? t("想法", "Reflection") : "");
  // A passage-less bookmark still produces a useful reference to its book and position.
  if (!quote && !thought) addSection(t("书签", "Bookmark"), quoteFont, 44);

  async function png(index) {
    const rows = pages[index];
    const height = Math.min(MAX_HEIGHT, Math.max(456, Math.ceil((rows.at(-1)?.y || bodyStart) + 117)));
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH * 2; canvas.height = height * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.scale(2, 2);
    ctx.fillStyle = paper; ctx.fillRect(0, 0, WIDTH, height);
    const type = (text, x, baseline, font, color, maxWidth) => {
      ctx.font = font; ctx.fillStyle = color;
      ctx.fillText(text, x, baseline, maxWidth);
    };
    if (picture) crop(ctx, picture, WIDTH - INSET - artWidth, INSET, artWidth, headerHeight);
    let baseline = INSET + (headerHeight - titleHeight) / 2 + 26;
    for (const row of headerTitle) { type(row, INSET, baseline, titleFont, ink, titleWidth); baseline += 34; }
    baseline += 1;
    for (const row of headerDetail) { type(row, INSET, baseline, sourceFont, muted, titleWidth); baseline += 23; }
    ctx.fillStyle = rule; ctx.fillRect(INSET, INSET + headerHeight + 24, width, 1);
    for (const row of rows) type(row.text, INSET, row.y, row.font, row.color, width);
    const foot = height - 48;
    ctx.fillStyle = rule; ctx.fillRect(INSET, foot - 27, width, 1);
    ctx.drawImage(logo, INSET, foot - 10, 22, 22);
    type(t("灯豆阅读", "Lampbean"), INSET + 30, foot + 7, "600 15px " + sans, muted);
    const end = [date, pages.length > 1 && (index + 1) + " / " + pages.length].filter(Boolean).join("   ·   ");
    ctx.textAlign = "right"; type(end, WIDTH - INSET, foot + 7, "14px " + sans, muted, width - 150);
    return imageBlob(canvas);
  }
  return { count: pages.length, png };
}
