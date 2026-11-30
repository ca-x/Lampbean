// Keep controls outside the book's text. Copy, PDF text geometry and quote
// anchors must only ever see the publication, including after a page repaint.
export function markPins({ article, viewport, open, t }) {
  const layer = document.getElementById('mark-pins');
  const pins = new Map();
  let frame;
  function position() {
    frame = 0;
    const view = viewport.getBoundingClientRect(), origin = layer.getBoundingClientRect();
    const visible = [];
    for (const pin of pins.values()) {
      const line = pin.mark.getClientRects()[0];
      pin.button.hidden = !line || line.bottom < view.top || line.top >= view.bottom ||
        line.right < view.left || line.left >= view.right;
      if (pin.button.hidden) continue;
      const page = pin.mark.closest('.page,.sheet');
      const edge = (page || pin.mark.closest('p,li,blockquote,h1,h2,h3,pre') || pin.mark).getBoundingClientRect();
      const rtl = article.dir === 'rtl';
      const x = rtl ? Math.max(line.right, page ? edge.right - 32 : edge.right)
        : Math.min(line.left - 30, page ? edge.left + 2 : edge.left - 30);
      visible.push({button:pin.button, x:Math.max(view.left, Math.min(view.right - 30, x)),
        y:Math.max(view.top, Math.min(view.bottom - 30, line.top + (line.height - 30) / 2))});
    }
    const lanes = new Map();
    for (const pin of visible.sort((a,b) => a.y - b.y)) {
      const lane = Math.round(pin.x / 30);
      pin.y = Math.max(pin.y, lanes.get(lane) ?? pin.y);
      lanes.set(lane, pin.y + 30);
      pin.button.style.transform = 'translate(' + Math.round(pin.x - origin.left) + 'px,' + Math.round(pin.y - origin.top) + 'px)';
    }
  }
  function schedule() { if (!frame && pins.size) frame = requestAnimationFrame(position); }
  viewport.addEventListener('scroll', schedule, {passive:true});
  const observer = new ResizeObserver(schedule);
  observer.observe(viewport); observer.observe(article);
  document.fonts?.addEventListener('loadingdone', schedule);
  return function refresh() {
    const retained = new Set();
    for (const mark of article.querySelectorAll('mark[data-mark-id][tabindex="0"]')) {
      const key = JSON.stringify([mark.dataset.authorId, mark.dataset.markId]);
      retained.add(key);
      let pin = pins.get(key);
      if (!pin) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'mark-pin'; button.tabIndex = -1;
        button.setAttribute('aria-haspopup','dialog');
        pin = { button, mark };
        button.onclick = () => open(pin.mark);
        pins.set(key, pin); layer.append(button);
      }
      pin.mark = mark;
      pin.button.dataset.markId = mark.dataset.markId;
      pin.button.dataset.ink = mark.dataset.ink;
      pin.button.classList.toggle('has-note', mark.classList.contains('has-note'));
      pin.button.title = t('mark-actions');
      pin.button.setAttribute('aria-label', t('mark-actions') + ' · ' + mark.textContent.slice(0,60));
    }
    for (const [key, pin] of pins) if (!retained.has(key)) { pin.button.remove(); pins.delete(key); }
    schedule();
  };
}
