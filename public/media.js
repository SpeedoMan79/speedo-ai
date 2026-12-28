(() => {
  const el = (tag, parent, props) => parent.appendChild(Object.assign(document.createElement(tag), props));
  /* Attachments: kept in memory only, never saved with the chat */
  let pending = [];
  const sent = new WeakMap();
  const input = el('input', document.body, { type: 'file', multiple: true, hidden: true, accept: 'image/png,image/jpeg,image/webp,.pdf,.txt,.md' });
  const clip = el('button', $('form'), { type: 'button', className: 'icon', textContent: '📎', title: 'Attach' });
  clip.setAttribute('aria-label', 'Attach file');
  $('mic').before(clip);
  clip.onclick = () => input.click();
  input.onchange = async () => {
    const files = [...input.files].slice(0, 3);
    input.value = '';
    if (files.reduce((n, f) => n + f.size, 0) > 5e6) return notice('Files 5 MB se chhoti rakhein.');
    pending = await Promise.all(files.map((f) => new Promise((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok({ name: f.name, mime: /\.(txt|md)$/i.test(f.name) ? 'text/plain' : f.type, data: r.result.split(',')[1] || '' });
      r.onerror = no;
      r.readAsDataURL(f);
    })));
    notice(`📎 ${pending.map((f) => f.name).join(', ')} — sawal likhkar bhejein`);
  };
  window.filesFor = (msg) => { if (!sent.has(msg)) { sent.set(msg, pending); pending = []; } return sent.get(msg); };
  const baseSend = send;
  send = (text) => baseSend(pending.length ? `${text}\n\n📎 ${pending.map((f) => f.name).join(', ')}` : text);

  /* Spoken replies (free, built into the browser) */
  const tts = window.speechSynthesis;
  let viaMic = false;
  const auto = () => { try { return localStorage.getItem('speedo-speak') === '1'; } catch { return false; } };
  function speak(text) {
    if (!tts) return notice('Is browser me awaaz support nahi hai.');
    tts.cancel();
    const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/[*_#`>|]/g, '');
    for (const part of clean.match(/[^.!?।\n]{1,180}[.!?।\n]?|[^\n]{1,180}/g) || []) {
      const u = new SpeechSynthesisUtterance(part);
      u.lang = /[\u0900-\u097F]/.test(clean) ? 'hi-IN' : 'en-IN';
      tts.speak(u);
    }
  }
  $('mic').addEventListener('click', () => { tts?.cancel(); viaMic = true; });
  const baseGen = generate;
  generate = async (c, msg) => {
    tts?.cancel();
    const read = viaMic || auto();
    viaMic = false;
    await baseGen(c, msg);
    if (read && !msg[2] && chat() === c) speak(msg[1]);
  };
  const row = el('label', $('theme').closest('.box'), { className: 'row', textContent: 'Jawab bolkar sunayein' });
  el('input', row, { type: 'checkbox', checked: auto() }).onchange = (e) => {
    try { localStorage.setItem('speedo-speak', e.target.checked ? '1' : '0'); } catch {}
    if (!e.target.checked) tts?.cancel();
  };

  /* HTML preview in a sandbox with no access to this site's cookies or data */
  const dlg = el('dialog', document.body, { id: 'preview' });
  el('button', dlg, { textContent: 'Close', onclick: () => dlg.close() });
  const frame = el('iframe', dlg, { title: 'Preview' });
  frame.setAttribute('sandbox', 'allow-scripts');
  const baseRender = render;
  render = () => {
    baseRender();
    for (const box of $('log').querySelectorAll('.code')) {
      if (box.querySelector('span').textContent.toLowerCase() !== 'html') continue;
      el('button', box.firstElementChild, { type: 'button', textContent: 'Preview', onclick: () => { frame.srcdoc = box.querySelector('pre').textContent; dlg.showModal(); } });
    }
  };

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button'), c = chat();
    if (!b || !c) return;
    const i = [...$('log').children].indexOf(b.closest('.msg'));
    if ('say' in b.dataset) return tts?.speaking ? tts.cancel() : speak(c.msgs[i][1]);
    if (!b.dataset.rate) return;
    try {
      await server('POST', '/feedback', JSON.stringify({ rating: +b.dataset.rate, question: (c.msgs[i - 1]?.[1] || '').slice(0, 2000), answer: c.msgs[i][1].slice(0, 4000) }));
      b.textContent = 'Bhej diya';
    } catch { notice('Feedback nahi gaya.'); }
  });

  const act = document.querySelector('[aria-label="Chat actions"]');
  act.add(new Option('Delete chat', 'del'));
  const baseAct = act.onchange;
  act.onchange = async () => {
    if (act.value !== 'del') return baseAct();
    act.value = '';
    const c = chat();
    if (!c || run || !confirm('Ye chat delete karein?')) return;
    try { await server('DELETE', '/chats/' + c.id); } catch { return notice('Delete nahi hua.'); }
    S.chats = S.chats.filter((x) => x !== c);
    S.current = null;
    render();
  };
  render();
})();
