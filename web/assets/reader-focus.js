import {paragraphSelector, sectionBlocks} from './reader-paragraphs.js';

const roots = paragraphSelector + ',figure,ol,ul,table,img,h5,h6';

// Break only the active paragraph, without replacing inline links, marks or
// text. Range.toString(), search offsets and the paragraph index stay intact.
function sentenceBreaks(block, lang) {
  const text = block.textContent;
  const offsets = [];
  try {
    const sentences = new Intl.Segmenter(lang || undefined, {granularity:'sentence'});
    for (const {index} of sentences.segment(text)) if (index) offsets.push(index);
  } catch {
    for (const match of text.matchAll(/(?:[。！？!?]+|\.(?!\d))[”’"'）】」』]*\s*/gu)) {
      const at = match.index + match[0].length;
      if (at < text.length) offsets.push(at);
    }
  }
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const points = [];
  let node, start = 0, i = 0;
  while (i < offsets.length && (node = walker.nextNode())) {
    while (i < offsets.length && offsets[i] <= start + node.length) {
      points.push([node, offsets[i++] - start]);
    }
    start += node.length;
  }
  const breaks = [];
  for (const [node, offset] of points.reverse()) {
    const br = document.createElement('br');
    br.dataset.sentence = '';
    if (offset < node.length) node.splitText(offset);
    node.after(br);
    breaks.push(br);
  }
  return breaks;
}

export function focusReader(article, viewport) {
  let blocks = [], current = -1, breaks = [], aligned = 0;
  const active = () => blocks[current]?.node;
  function clearSentences() {
    if (!breaks.length) return;
    for (const br of breaks) br.remove();
    active().normalize();
    breaks = [];
  }
  function select(index) {
    if (current === index) return;
    clearSentences();
    active()?.removeAttribute('data-current-block');
    active()?.removeAttribute('aria-current');
    current = index;
    active()?.setAttribute('data-current-block','');
    active()?.setAttribute('aria-current','location');
  }
  function reset(prefs, para = 0, end = false) {
    select(-1);
    for (const {node} of blocks) node.removeAttribute('data-focus-block');
    blocks = [];
    delete article.dataset.focusStyle;
    if (prefs.mode !== 'focus' || prefs.direction === 'vertical') return;
    const nodes = sectionBlocks(article);
    const indexes = new Map(nodes.map((node,i) => [node,i]));
    let selected = 0, last = 0;
    for (const node of article.querySelectorAll(roots)) {
      if (node.parentElement.closest(roots) || node.closest('[hidden],[aria-hidden=true]')) continue;
      if (!node.textContent.trim() && !node.matches('img') && !node.querySelector('img')) continue;
      const index = indexes.get(node) ?? indexes.get(node.querySelector(paragraphSelector));
      if (index !== undefined) {
        last = index;
        if (index <= para) selected = blocks.length;
      }
      node.setAttribute('data-focus-block','');
      blocks.push({node, index:last});
    }
    if (!blocks.length) return;
    article.dataset.focusStyle = prefs.focusStyle === 'wash' ? 'wash' : 'dim';
    select(end ? blocks.length - 1 : para === 0 ? 0 : selected);
    align(end);
  }
  // Long blocks have their own travel interval. Advance by at most one
  // viewport minus overlap, in either direction, before leaving the block.
  function bounds() {
    const box = viewport.getBoundingClientRect(), rect = active().getBoundingClientRect();
    const height = viewport.clientHeight;
    const bottom = height - (document.body.classList.contains('immersive') ? 56 : 146);
    const top = Math.min(Math.max(80, height * .22), Math.max(30,bottom - 80));
    const available = Math.max(72, bottom - top);
    const start = rect.top - box.top - top;
    return {start, end:start + Math.max(0,rect.height-available), stride:available*.82};
  }
  function scroll(delta) {
    viewport.scrollTop += delta;
    aligned = viewport.scrollTop;
  }
  function align(end = false) {
    if (!active()) return;
    const box = bounds();
    scroll(end ? box.end : box.start);
  }
  function can(step) {
    if (!active()) return false;
    return step > 0 ? current < blocks.length-1 || bounds().end > 2 : current > 0 || bounds().start < -2;
  }
  function move(step) {
    if (!active()) return false;
    const {start,end,stride} = bounds();
    if (step > 0 && end > 2) scroll(Math.min(stride,end));
    else if (step < 0 && start < -2) scroll(Math.max(-stride,start));
    else if (blocks[current+step]) {
      select(current+step);
      align(step < 0);
    } else return false;
    return true;
  }
  function reveal(node) {
    const i = blocks.findIndex(item => item.node.contains(node));
    if (i < 0) return;
    select(i);
    align();
  }
  function fromScroll() {
    if (!active() || Math.abs(viewport.scrollTop - aligned) < 2) return;
    const y = viewport.getBoundingClientRect().top + Math.max(80,viewport.clientHeight*.22) + 2;
    let low = 0, high = blocks.length;
    while (low < high) {
      const mid = (low+high) >>> 1;
      if (blocks[mid].node.getBoundingClientRect().top <= y) low = mid+1;
      else high = mid;
    }
    const index = Math.max(0,low-1), node = blocks[index].node;
    const before = node.getBoundingClientRect().top;
    select(index);
    // Removing line breaks above the new selection can shift the page.
    scroll(node.getBoundingClientRect().top - before);
  }
  function range() {
    if (!active()) return null;
    const r = new Range();
    r.selectNodeContents(active());
    return r.toString().trim() ? r : null;
  }
  function toggleSentences() {
    if (breaks.length) clearSentences();
    else breaks = sentenceBreaks(active(),article.lang);
    align();
  }
  return {
    reset, align, can, move, fromScroll, range, toggleSentences, reveal,
    get active(){return current >= 0;},
    get index(){return blocks[current]?.index;},
    get ordinal(){return current+1;},
    get count(){return blocks.length;},
    get fraction(){return (current + (can(1) ? 0 : 1))/blocks.length;},
    get split(){return breaks.length > 0;},
    get tooLong(){return active()?.textContent.length > 12000;},
    get splittable(){return active()?.matches('p') && !this.tooLong;},
  };
}
