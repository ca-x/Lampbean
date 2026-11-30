const faces = {
  serif: 'var(--reading-serif)',
  sans: 'var(--reading-sans)',
  round: 'var(--reading-round)',
  helix: '"Helix Mono", var(--cjk-serif), ui-monospace, monospace',
  wenkai: '"LXGW WenKai", var(--cjk-serif), serif',
  maple: '"Maple Mono CN", var(--cjk-sans), ui-monospace, monospace',
};

// Readium WebPub keeps semantic elements (captions, quotations, headings)
// separate from body-text preferences. The article is its publication root.
export function applyReadingType(article, prefs, book, custom) {
  const face = custom && /^[a-z0-9-]+$/i.test(custom.id)
    ? '"lb-' + custom.id + '", var(--reading-serif)'
    : faces[prefs.font] || faces.serif;
  article.style.setProperty('--font', face);
  if (book.kind !== 'reflow') return;

  const style = article.style;
  style.setProperty('--USER__lineHeight', String(prefs.leading));
  style.setProperty('--USER__textAlign', prefs.align);
  style.setProperty('--USER__paraIndent', prefs.indent + 'em');
  style.setProperty('--USER__fontWeight', String(prefs.weight ?? 400));
  style.setProperty('--USER__fontOpticalSizing', 'auto');
  style.setProperty('--USER__ligatures', 'common-ligatures contextual');
  style.setProperty('--USER__bodyHyphens', 'auto');
  // Readium deliberately disables ligatures for a letter-spacing override.
  // At the natural spacing even a zero-valued override would disable them.
  if (Number.isFinite(prefs.tracking) && prefs.tracking !== 0) {
    style.setProperty('--USER__letterSpacing', prefs.tracking + 'em');
  } else {
    style.removeProperty('--USER__letterSpacing');
  }
}
