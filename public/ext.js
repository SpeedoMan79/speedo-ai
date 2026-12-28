(() => {
  const plain = format;
  format = (t) => !window.marked || !window.DOMPurify ? plain(t) : t.split(/(```[\s\S]*?(?:```|$))/).map((s, i) =>
    i % 2 ? plain(s) : DOMPurify.sanitize(marked.parse(s), { FORBID_TAGS: ['img', 'form', 'input', 'style'] })).join('');

  const PINS = 'speedo-pins';
  const pins = () => { try { return JSON.parse(localStorage.getItem(PINS)) || []; } catch { return []; } };
  const pills = document.createElement('div'); pills.id = 'pills'; $('form').prepend(pills);
  const drawPills = () => {
    pills.replaceChildren(...[...$('model').options].map((o, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = ['Fast', 'Pro', 'Max'][i]; b.disabled = o.disabled;
      b.className = o.value === S.model ? 'on' : '';
      b.onclick = () => { S.model = o.value; $('model').value = o.value; save(); drawPills(); };
      return b;
    }));
  };
  const base = render;
  render = () => {
    base(); drawPills();
    const p = pins();
    [...$('history').children].filter((b) => p.includes(+b.dataset.id)).reverse().forEach((b) => {
      b.querySelector('span').prepend('📌 '); $('history').prepend(b);
    });
  };

  const act = document.createElement('select');
  act.setAttribute('aria-label', 'Chat actions');
  act.innerHTML = '<option value="">Chat ⋯</option><option value="pin">Pin / unpin</option><option value="name">Rename</option><option value="md">Export .md</option>';
  $('new').before(act);
  act.onchange = () => {
    const c = chat(), a = act.value; act.value = '';
    if (!c) return notice('Open a chat first.');
    if (a === 'pin') {
      const p = pins();
      try { localStorage.setItem(PINS, JSON.stringify(p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id])); } catch { notice('Could not save the pin.'); }
    }
    if (a === 'name') { const t = prompt('New title', c.title)?.trim(); if (t) { c.title = t.slice(0, 100); push(c); } }
    if (a === 'md') {
      const md = `# ${c.title}\n\n` + c.msgs.map(([w, t]) => `## ${w === 'user' ? 'You' : 'Speedo'}\n\n${t}`).join('\n\n');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
      link.download = `${c.title.replace(/[^\p{L}\p{N}]+/gu, '-') || 'chat'}.md`;
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
    render();
  };

  document.addEventListener('click', (e) => {
    const d = e.target.closest('button')?.dataset, c = chat();
    if (!d || !c || run || !ready()) return;
    if ('regen' in d) generate(c, c.msgs.at(-1));
    if ('edit' in d) {
      const [, text] = c.msgs.at(-2);
      c.msgs.splice(-2); push(c);
      $('input').value = drafts[draftKey()] = text; render(); $('input').focus();
    }
  });

  const SLASH = { '/explain': 'Explain this in simple words: ', '/fix': 'Find the bug and fix this code:\n', '/summarize': 'Summarize this in short points:\n', '/translate': 'Translate this into Hindi: ' };
  $('input').addEventListener('input', () => {
    const v = $('input').value, hit = SLASH[v.trimEnd()];
    if (hit && v.endsWith(' ')) { $('input').value = drafts[draftKey()] = hit; grow(); }
    if (v.startsWith('/') && !hit) notice(`${Object.keys(SLASH).join('  ')} (then space)`);
    else if ($('notice').textContent.startsWith('/')) notice('');
  });

  const dlg = document.createElement('dialog'); dlg.id = 'prefs';
  dlg.innerHTML = '<b>Custom instructions</b><textarea rows="6" maxlength="2000" aria-label="Custom instructions"></textarea><button type="button" class="primary pill">Save</button> <button type="button" data-close>Cancel</button>';
  document.body.append(dlg);
  const open = document.createElement('button'); open.textContent = 'Custom instructions'; $('reset').before(open);
  open.onclick = async () => {
    try { dlg.querySelector('textarea').value = (await server('GET', '/me/instruction')).text; dlg.showModal(); } catch { notice('Could not load instructions.'); }
  };
  dlg.querySelector('.primary').onclick = async () => {
    try { await server('POST', '/me/instruction', JSON.stringify({ text: dlg.querySelector('textarea').value })); dlg.close(); } catch { alert('Could not save. Try again.'); }
  };

  const ann = $('announce');
  ann.onclick = () => { try { localStorage.setItem('speedo-ann', ann.textContent); } catch {} ann.hidden = true; };
  new MutationObserver(() => { let old; try { old = localStorage.getItem('speedo-ann'); } catch {} ann.hidden = old === ann.textContent; }).observe(ann, { childList: true });
  render();
})();
