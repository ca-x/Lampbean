// Loaded before page styles so returning to a low-refresh display needs one paint.
(() => {
  const key = 'lampbean.eink';
  const root = document.documentElement;
  function apply(enabled) {
    root.toggleAttribute('data-eink', enabled);
    window.dispatchEvent(new Event('lampbean-display'));
  }
  window.lampbeanDisplay = {
    get enabled() { return root.hasAttribute('data-eink'); },
    set(enabled) {
      try { localStorage.setItem(key, enabled ? '1' : '0'); } catch {}
      apply(enabled);
      window.nsh?.postMessage(JSON.stringify({type:'eink', enabled}));
    },
  };
  function restore() {
    try { apply(localStorage.getItem(key) === '1'); } catch {}
  }
  // Standalone browser handoffs cannot use the native WebView injection.
  const url = new URL(location.href), handoff = url.searchParams.get('lbDisplay');
  if (handoff === 'eink' || handoff === 'normal') {
    window.lampbeanDisplay.set(handoff === 'eink');
    url.searchParams.delete('lbDisplay');
    history.replaceState(history.state, '', url);
  }
  restore();
  window.addEventListener('storage', event => { if (!event.key || event.key === key) restore(); });
  window.addEventListener('pageshow', restore);
})();
