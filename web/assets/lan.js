import {$, api, button, dateTime, el, json, showError, t} from './common.js';

function pairingLink(text) {
  let url;
  try { url = new URL(text.trim()); } catch { throw new Error(t('lan-invalid')); }
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (url.protocol !== 'https:' || !fragment.has('cert') || !fragment.has('token') ||
      !/^[a-f0-9]{64}$/.test(fragment.get('fp') || '')) throw new Error(t('lan-invalid'));
  return url.href;
}

function sender() {
  const form = el('section', null, 'form');
  const label = el('label', t('lan-link'));
  const link = el('input');
  link.type = 'password';
  link.autocomplete = 'off';
  link.spellcheck = false;
  label.append(link);
  const input = el('input');
  input.type = 'file';
  input.multiple = true;
  input.hidden = true;
  const select = button(t('lan-select'), () => {
    try { pairingLink(link.value); input.click(); }
    catch { showError(new Error(t('lan-invalid'))); link.focus(); }
  }, 'primary');
  form.append(el('h2', t('lan-send')), el('p', t('lan-paste'), 'subtle'), label);

  if (globalThis.BarcodeDetector && navigator.mediaDevices?.getUserMedia) {
    const video = el('video');
    video.playsInline = true;
    video.muted = true;
    video.hidden = true;
    let stream, frame, generation = 0;
    function stop() {
      generation++;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach(track => track.stop());
      stream = null;
      video.srcObject = null;
      video.hidden = true;
      scan.textContent = t('lan-camera');
    }
    const scan = button(t('lan-camera'), async () => {
      if (stream) { stop(); return; }
      const run = ++generation;
      try {
        const detector = new BarcodeDetector({formats: ['qr_code']});
        const opened = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}});
        if (run !== generation) { opened.getTracks().forEach(track => track.stop()); return; }
        stream = opened;
        video.srcObject = stream;
        video.hidden = false;
        await video.play();
        scan.textContent = t('lan-camera-stop');
        async function find() {
          if (run !== generation) return;
          try {
            for (const result of await detector.detect(video)) {
              if (run !== generation) return;
              try { link.value = pairingLink(result.rawValue); stop(); select.focus(); return; }
              catch { /* Keep looking if the camera sees another QR code. */ }
            }
          } catch { stop(); showError(new Error(t('lan-camera-error'))); return; }
          if (run === generation) frame = requestAnimationFrame(find);
        }
        frame = requestAnimationFrame(find);
      } catch { stop(); showError(new Error(t('lan-camera-error'))); }
    });
    form.append(scan, video);
    window.addEventListener('pagehide', stop, {once: true});
  }
  form.append(select, input);
  async function upload(batch, pending) {
    if (select.disabled) return;
    select.disabled = true;
    link.readOnly = true;
    try {
      const linkText = link.value;
      for (const entry of batch) {
        const {file, row} = entry;
        row.replaceChildren(el('span', file.name), el('span', t('lan-sending')));
        const query = new URLSearchParams({name: file.name});
        if (pending.size === 1) query.set('finish', 'true');
        try {
          const pair = pairingLink(linkText);
          await api('/transfer/lan/send?' + query, {
            method: 'POST', headers: {'Content-Type': 'application/octet-stream', 'X-Lampbean-Pair': pair}, body: file
          });
          pending.delete(entry);
          row.replaceChildren(el('span', file.name), el('span', t('done')));
        } catch (error) {
          row.replaceChildren(el('span', file.name), el('span', error.message),
            button(t('retry'), () => upload([entry], pending)),
            button(t('cancel'), () => { pending.delete(entry); row.remove(); }));
        }
      }
    } finally {
      link.readOnly = false;
      select.disabled = false;
    }
  }
  input.onchange = () => {
    const batch = [...input.files].map(file => {
      const row = el('li');
      $('list').append(row);
      return {file, row};
    });
    input.value = '';
    upload(batch, new Set(batch));
  };
  return form;
}

export async function initLan() {
  const receive = el('section', null, 'form');
  const localImport = el('a', t('import'), 'action');
  localImport.href = '/import' + location.search;
  $('contents').replaceChildren(receive, sender(), localImport);
  let timer, qr, generation = 0;

  function reset() {
    generation++;
    clearTimeout(timer);
    if (qr) URL.revokeObjectURL(qr);
    qr = null;
  }
  window.addEventListener('pagehide', reset, {once: true});

  async function refresh() {
    reset();
    const run = generation;
    const {addresses, session, last} = await api('/transfer/lan');
    if (run !== generation) return;
    receive.replaceChildren(el('h2', t('lan-receive')));
    if (!session) {
      if (last?.files) receive.append(el('p', t('lan-received', {count: last.files})));
      if (!addresses.length) { receive.append(el('p', t('lan-no-address'))); return; }
      const label = el('label', t('lan-address')), chooser = el('select');
      for (const addr of addresses) { const opt = el('option', addr); opt.value = addr; chooser.append(opt); }
      label.append(chooser);
      const open = button(t('lan-open'), async () => {
        open.disabled = true;
        try { await api('/transfer/lan', json('POST', {address: chooser.value})); await refresh(); }
        catch (error) { open.disabled = false; showError(error); }
      }, 'primary');
      receive.append(label, open);
      return;
    }
    const label = el('label', t('lan-link')), value = el('textarea');
    value.readOnly = true;
    value.rows = 2;
    value.value = session.url;
    label.append(value);
    const image = el('img', null, 'qr');
    image.alt = t('scan');
    const count = el('span', t('lan-received', {count: session.files}));
    const details = el('div', null, 'form');
    details.append(el('p', t('expires', {time: dateTime(session.expires)})), count);
    const row = el('div', null, 'two-col');
    row.append(image, details);
    const fp = el('code', session.fingerprint.match(/.{2}/g).join(':'));
    fp.style.overflowWrap = 'anywhere';
    const cert = el('details');
    cert.append(el('summary', t('lan-fingerprint')), fp);
    const copy = button(t('lan-copy'), async () => {
      try { await navigator.clipboard.writeText(session.url); $('status').textContent = t('lan-copied'); }
      catch { value.focus(); value.select(); $('status').textContent = t('lan-copy-manual'); }
    });
    const close = button(t('lan-close'), async () => {
      close.disabled = true;
      try { await api('/transfer/lan/' + session.id, {method: 'DELETE'}); await refresh(); }
      catch (error) { close.disabled = false; showError(error); }
    });
    receive.append(row, el('p', t('lan-scan')), label, copy, cert, close);
    async function poll() {
      if (run !== generation) return;
      try {
        const state = await api('/transfer/lan');
        if (run !== generation) return;
        if (state.session?.id !== session.id) { await refresh(); return; }
        count.textContent = t('lan-received', {count: state.session.files});
      } catch (error) { showError(error); }
      if (run === generation) timer = setTimeout(poll, 2000);
    }
    timer = setTimeout(poll, 2000);
    try {
      const response = await api('/transfer/qr', json('POST', {url: session.url}));
      const blob = await response.blob();
      if (run === generation) { qr = URL.createObjectURL(blob); image.src = qr; }
    } catch (error) { image.hidden = true; showError(error); }
  }
  await refresh();
}
