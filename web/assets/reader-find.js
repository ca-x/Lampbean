const paragraphSelector = 'p,li,h1,h2,h3,h4,blockquote,pre,figcaption';

export function sectionParagraphs(html) {
  // Template contents stay inert, including asset URLs in cached chapters.
  const template = document.createElement('template');
  template.innerHTML = html;
  const paragraphs = template.content.querySelectorAll(paragraphSelector);
  return paragraphs.length ? Array.from(paragraphs, node => node.textContent) : [template.content.textContent];
}

export function passageHit(text, query, locator) {
  // Match against the original string so Unicode case folding preserves offsets.
  const match = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu').exec(text);
  if (!match) return;
  const at = match.index, end = at + match[0].length;
  const quote = (at > 58 ? '…' : '') + text.slice(Math.max(0, at - 58), end + 80).trim() + (end + 80 < text.length ? '…' : '');
  return {quote, locator:{...locator, anchor:{quote:text.slice(at, end), prefix:text.slice(Math.max(0, at - 24), at), suffix:text.slice(end, end + 24)}}};
}

export async function searchSavedBook({doc, query, cached, pdfFile, openPdf, signal, progress}) {
  const hits = [];
  let saved = 0, pdf;
  try {
    if (doc.format === 'pdf' && pdfFile) pdf = await openPdf('', pdfFile, pdfFile.size, () => {});
    for (let n = 0; n < doc.pages && hits.length < 100; n++) {
      signal.throwIfAborted();
      let parts;
      if (doc.kind === 'reflow') {
        const html = await cached('section/' + n);
        if (html !== undefined) parts = sectionParagraphs(html);
      } else {
        const blocks = await cached('boxes/' + n);
        if (blocks) parts = blocks.map(block => block.text);
        if (pdf && !parts?.some(text => text?.trim())) {
          const page = await pdf.getPage(n + 1);
          try {
            const content = await page.getTextContent();
            parts = [content.items.map(item => item.str || '').join(' ')];
          } finally { page.cleanup(); }
        }
      }
      if (parts?.some(text => text?.trim())) {
        saved++;
        for (const [para, text] of parts.entries()) {
          const locator = doc.kind === 'reflow' ? {section:n, para} : {page:n};
          const hit = passageHit(text, query, locator);
          if (hit) hits.push(hit);
          if (hits.length === 100) break;
        }
      }
      if ((n + 1) % 16 === 0) progress(n + 1);
    }
    signal.throwIfAborted();
    return {hits, saved};
  } finally { if (pdf) await pdf.destroy(); }
}
