// The desktop outline shares the reading surface. A narrow reader uses a native
// modal drawer so focus, background taps and the mobile Back action stay inside it.
export function readerOutline({ entries, location, choose, contents, prefs, storePrefs, book, t }) {
  const dialog = document.getElementById('reader-outline'), toggle = document.getElementById('outline-toggle');
  const collapse = document.getElementById('outline-close'), body = document.getElementById('outline-body');
  const header = document.querySelector('.top');
  const alignToHeader = () => document.body.style.setProperty('--reader-header-height', header.getBoundingClientRect().height + 'px');
  alignToHeader();
  new ResizeObserver(alignToHeader).observe(header);
  const drawer = matchMedia('(max-width: 760px)');
  const toolbarActions = header.querySelector('nav');
  const readingSpace = document.getElementById('reading-space');
  let tree, previousPage, previousPercent, drawerOpen = false;

  // Reveal from anywhere along the left edge without overlaying the page with a hit area.
  readingSpace.addEventListener('pointermove', event => {
    if (!toggle.hidden && !drawer.matches) toggle.toggleAttribute('data-near', event.clientX < 52);
  });
  readingSpace.addEventListener('pointerleave', () => toggle.removeAttribute('data-near'));

  const resize = document.getElementById('outline-resize');
  function resizeTo(width) {
    prefs.outlineWidth = Math.round(Math.max(220, Math.min(innerWidth / 2, width)));
    document.body.style.setProperty('--preferred-outline-width', prefs.outlineWidth + 'px');
    resize.setAttribute('aria-valuenow', String(prefs.outlineWidth));
  }
  if (Number.isFinite(prefs.outlineWidth)) resizeTo(prefs.outlineWidth);
  resize.onpointerdown = event => {
    if (event.button !== 0) return;
    resize.setPointerCapture(event.pointerId);
  };
  resize.onpointermove = event => {
    if (resize.hasPointerCapture(event.pointerId)) resizeTo(event.clientX);
  };
  resize.onlostpointercapture = () => storePrefs();
  resize.onkeydown = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    resizeTo(dialog.offsetWidth + (event.key === 'ArrowRight' ? 16 : -16));
    storePrefs();
  };
  const sizeObserver = new ResizeObserver(() => {
    if (!dialog.open || drawer.matches) return;
    resize.setAttribute('aria-valuemin', '220');
    resize.setAttribute('aria-valuemax', String(Math.floor(innerWidth / 2)));
    resize.setAttribute('aria-valuenow', String(dialog.offsetWidth));
  });
  sizeObserver.observe(dialog);

  function sync(focus = false) {
    const immersive = document.body.classList.contains('immersive');
    const open = !immersive && (drawer.matches ? drawerOpen : !!prefs.outlineOpen);
    toggle.hidden = immersive || open;
    if (toggle.hidden) toggle.removeAttribute('data-near');
    toggle.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('outline-docked', open && !drawer.matches);
    if (dialog.open && (!open || dialog.matches(':modal') !== drawer.matches)) dialog.close();
    if (!open) {
      tree?.unmount(); tree = null;
      return;
    }
    if (!dialog.open) drawer.matches ? dialog.showModal() : dialog.show();
    if (!tree) {
      previousPage = null;
      tree = contents(body, { book, entries, t, ...location(), choose(entry) {
        previousPage = null;
        if (drawer.matches) setOpen(false);
        choose(entry);
      } }, focus);
    }
    if (focus && !body.contains(document.activeElement)) collapse.focus({preventScroll:true});
  }
  function setOpen(open) {
    if (drawer.matches) drawerOpen = open;
    else { prefs.outlineOpen = open; storePrefs(); }
    sync(open);
    if (!open && !toggle.hidden) toggle.focus({preventScroll:true});
  }
  toggle.onclick = () => setOpen(true);
  collapse.onclick = () => setOpen(false);
  dialog.addEventListener('cancel', event => { event.preventDefault(); setOpen(false); });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); }
  });
  dialog.addEventListener('click', event => {
    const rect = dialog.getBoundingClientRect();
    if (drawer.matches && event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right)) setOpen(false);
  });
  function placeToggle() {
    (drawer.matches ? toolbarActions : readingSpace).prepend(toggle);
  }
  placeToggle();
  drawer.addEventListener('change', () => {
    const restoreFocus = dialog.contains(document.activeElement) || document.activeElement === toggle;
    drawerOpen = false;
    placeToggle();
    sync(restoreFocus);
    if (restoreFocus && !dialog.open && !toggle.hidden) toggle.focus({preventScroll:true});
  });
  return { sync, open: () => setOpen(true), close() {
    if (!dialog.open) return false;
    setOpen(false); return true;
  }, update(page, percent) {
    if (tree && (page !== previousPage || percent !== previousPercent)) {
      previousPage = page; previousPercent = percent; tree.update(location());
    }
  } };
}
