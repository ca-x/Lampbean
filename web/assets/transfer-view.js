const view = new URLSearchParams(location.search).get('view');
const paired = new URLSearchParams(location.hash.slice(1)).has('id');
if (!paired && (view === 'native' || view === 'library' && window.parent !== window)) {
  document.documentElement.dataset.transferView = view;
  if (view === 'library') {
    const report = () => window.parent.postMessage({
      type: 'lampbean-transfer-size',
      height: document.body.getBoundingClientRect().height,
    }, location.origin);
    window.addEventListener('DOMContentLoaded', () => {
      new ResizeObserver(report).observe(document.body);
      report();
    });
  }
}
