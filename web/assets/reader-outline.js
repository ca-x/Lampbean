// The desktop outline shares the reading surface. A narrow reader uses a native
// modal drawer so focus, background taps and the mobile Back action stay inside it.
export function pdfOutline({ entries, location, choose, contents, prefs, storePrefs, book, t }) {
  const template = document.getElementById('outline-template');
  template.replaceWith(template.content);
  const dialog = document.getElementById('pdf-outline'), toggle = document.getElementById('outline-toggle');
  const collapse = document.getElementById('outline-close'), body = document.getElementById('outline-body');
  document.getElementById('outline-title').textContent = t('pdf-outline');
  for (const button of [toggle, collapse]) {
    button.title = t(button.dataset.label);
    button.setAttribute('aria-label', button.title);
  }
  const drawer = matchMedia('(max-width: 760px)');
  let tree, previousPage, drawerOpen = false;

  function sync(focus = false) {
    const immersive = document.body.classList.contains('immersive');
    const open = !immersive && (drawer.matches ? drawerOpen : !!prefs.outlineOpen);
    toggle.hidden = immersive || open;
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
  drawer.addEventListener('change', () => { drawerOpen = false; sync(); });
  return { sync, close() {
    if (!dialog.open) return false;
    setOpen(false); return true;
  }, update(page) {
    if (tree && page !== previousPage) { previousPage = page; tree.update(location()); }
  } };
}
