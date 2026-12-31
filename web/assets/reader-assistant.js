import { $, api, button, el, json, lang, t } from './common.js';

const changeKey = 'lampbean.assistant-change';

export function readingAssistant({owner, choice, path, book, location, passage, describe, modal, jump, notice, mount}) {
  const assistant = $('assistant'), listen = $('listen'), player = $('speech-player');
  const audio = $('speech-audio'), status = $('speech-status');
  const stopButton = $('speech-stop');
  let settings, settingsRequest, askRequest, narration, objectURL;
  const headers = {'x-lampbean-owner':owner};

  function failure(err) {
    return err.status === 400 ? t('assistant-provider-error') : t('assistant-unavailable');
  }
  function clearAudio() {
    audio.pause(); audio.removeAttribute('src'); audio.load(); audio.hidden = true;
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = null;
  }
  function stop(restoreFocus = false) {
    narration?.controller.abort();
    narration = null;
    if (objectURL) clearAudio();
    player.hidden = true;
    listen.setAttribute('aria-pressed','false');
    if (restoreFocus) (listen.closest('[hidden],[inert]') ? $('viewport') : listen).focus({preventScroll:true});
  }
  async function refresh() {
    settingsRequest?.abort();
    const controller = new AbortController();
    settingsRequest = controller;
    try {
      const next = navigator.onLine ? await api('/plugins/assistant', {headers, signal:controller.signal}) : null;
      if (controller.signal.aborted) return;
      if (settings?.revision !== next?.revision || !next?.enabled) { stop(); askRequest?.abort(); }
      settings = next;
    } catch {
      if (controller.signal.aborted) return;
      settings = null; stop(); askRequest?.abort();
    }
    assistant.hidden = !settings?.enabled || !settings.text;
    listen.hidden = !settings?.enabled || !settings.speech;
  }
  function post(endpoint, payload, signal) {
    const options = json('POST', {...payload, revision:settings.revision});
    return api(path+'/assistant/'+endpoint,{...options,headers:{...options.headers,...headers},signal});
  }

  assistant.onclick = () => ask();
  $('focus-ask').onclick = () => {
    const current = passage();
    if (current.quote) ask(current);
  };
  function ask(selected) {
    if (assistant.hidden) return;
    const root = modal('assistant-title',selected ? $('focus-ask') : assistant);
    const form = el('form',null,'assistant-reader-form');
    const scopeHost = el('div');
    let mode = selected ? 'passage' : 'chapter';
    const field = el('label',t('assistant-question'));
    const question = el('textarea');
    question.required = true; question.maxLength = 250; question.rows = 3;
    field.append(question);
    const submit = el('button',t('assistant-ask'),'action active');
    submit.type = 'submit';
    const feedback = el('p',null,'subtle');
    feedback.setAttribute('role','status');
    const output = el('div',null,'assistant-reader-output');
    const current = location();
    const title = current.chapter || describe(current.part);
    const excerpt = selected?.quote.slice(0,120);
    const chapter = el('p',excerpt || title,'subtle');
    form.append(scopeHost,chapter,field,el('p',t('assistant-privacy'),'subtle'),submit);
    root.append(form,feedback,output);
    const scope = choice(scopeHost,{label:t('assistant-scope'),initial:mode,
      items:Object.fromEntries([...(selected?['passage']:[]),'chapter','book','keywords'].map(value=>[value,t('assistant-'+value)])),
      change:value=>{
        mode=value;
        submit.textContent=t(value==='keywords'?'assistant-search':'assistant-ask');
        field.firstChild.nodeValue=t(value==='keywords'?'assistant-topic':'assistant-question');
        chapter.hidden=value!=='chapter' && value!=='passage';
        chapter.textContent=value==='passage'?excerpt:title;
      }});
    mount(() => { scope.unmount(); askRequest?.abort(); askRequest = null; });
    // Keep the reader dialog's close button focused on mobile, where autofocusing text obscures the scope selector.
    form.onsubmit = async event => {
      event.preventDefault();
      if (!question.value.trim() || assistant.hidden || submit.disabled) return;
      askRequest?.abort();
      const controller = new AbortController();
      askRequest = controller;
      const {signal} = controller;
      const payload = {scope:mode, question:question.value.trim(), locale:lang};
      if (mode === 'passage') Object.assign(payload,{part:current.part,quote:selected.quote});
      if (mode === 'chapter') Object.assign(payload,{start:current.start,end:current.end});
      submit.disabled = true; scope.setDisabled(true); question.readOnly = true;
      feedback.textContent = t('assistant-working');
      output.replaceChildren();
      try {
        const result = await post('ask',payload,signal);
        if (signal.aborted) return;
        feedback.textContent = result.sources?.length ? t('assistant-results') : t('assistant-no-passages');
        if (result.answer) output.append(el('div',result.answer,'assistant-answer'));
        if (result.keywords?.length) {
          const list = el('ul',null,'assistant-keywords');
          for (const term of result.keywords) list.append(el('li',term));
          output.append(list);
        }
        if (result.sources?.length) {
          const passages = el('div',null,'passages');
          for (const source of result.sources) {
            const anchor = book.kind === 'fixed' ? {page:source.part} : {section:source.part};
            if (payload.scope === 'passage') anchor.para = selected.para;
            const activate = button('',() => jump(anchor),'passage');
            activate.append(el('span',describe(source.part),'subtle'),el('span',source.quote,'excerpt'));
            passages.append(activate);
          }
          output.append(el('h3',t('assistant-book-passages')),passages);
        }
      } catch (err) {
        if (!signal.aborted) feedback.textContent = failure(err);
        if (err.status === 403 || err.status === 409) void refresh();
      } finally {
        if (root.contains(form)) { submit.disabled = false; scope.setDisabled(false); question.readOnly = false; }
      }
    };
  }

  async function play(run, offset, autoplay) {
    clearAudio();
    status.textContent = t('speech-loading',{location:describe(run.part)});
    try {
      const response = await post('speak',{part:run.part,offset},run.controller.signal);
      const blob = await response.blob();
      if (run.controller.signal.aborted || narration !== run) return;
      const next = Number(response.headers.get('x-next-offset'));
      run.next = next > offset ? next : 0;
      objectURL = URL.createObjectURL(blob);
      audio.src = objectURL;
      audio.hidden = false;
      status.textContent = t('speech-at',{location:describe(run.part)});
      if (autoplay) audio.play().catch(() => { /* Native audio controls remain available if autoplay is blocked. */ });
    } catch (err) {
      if (run.controller.signal.aborted) return;
      status.textContent = failure(err);
      if (err.status === 403 || err.status === 409) void refresh();
    }
  }
  listen.onclick = () => {
    if (listen.hidden) return;
    if (narration) { stop(); return; }
    narration = {part:location().part,controller:new AbortController(),next:0};
    player.hidden = false;
    listen.setAttribute('aria-pressed','true');
    void play(narration,0,true);
  };
  stopButton.onclick = () => stop(true);
  audio.onended = () => {
    if (narration?.next) { void play(narration,narration.next,true); return; }
    status.textContent = t('speech-complete');
  };
  audio.onerror = () => { if (objectURL) notice(t('assistant-provider-error')); };
  window.addEventListener('storage',event => {
    if (event.key !== changeKey) return;
    try { if (JSON.parse(event.newValue)?.owner === owner) void refresh(); } catch { /* Ignore unrelated storage values. */ }
  });
  window.addEventListener('online',refresh);
  window.addEventListener('offline',refresh);
  function clear() { stop(); askRequest?.abort(); settingsRequest?.abort(); }
  window.addEventListener('pagehide',clear);
  navigator.serviceWorker?.addEventListener('message', event => {
    if (event.data?.type === 'signed-out') clear();
  });
  document.addEventListener('visibilitychange',() => { if (!document.hidden) void refresh(); });
  void refresh();
}
