(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, parent, props) => parent.appendChild(Object.assign(document.createElement(tag), props));
  async function api(path, body) {
    const csrf = body && (await (await fetch('/api/auth/me')).json()).csrfToken;
    const res = await fetch('/api' + path, body && { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Request failed');
    return data;
  }
  const fail = (e) => { $('msg').textContent = e.message; };

  api('/admin/models').then(({ models, fallback }) => {
    const wrap = el('label', $('models'), { className: 'card', textContent: 'Auto-fallback: Pro/Max busy ho to Fast ' });
    const sw = el('input', wrap, { type: 'checkbox', checked: fallback });
    sw.style.width = 'auto';
    sw.onchange = () => api('/admin/fallback', { on: sw.checked }).then(() => { $('msg').textContent = 'Saved'; }, fail);
    models.forEach((m) => {
    const box = el('div', $('models'), { className: 'card' });
    el('b', box, { textContent: m.tier.toUpperCase() });
    const id = el('input', box, { value: m.model, placeholder: 'Gemini model ID (blank = env/default)' });
    const think = el('select', box);
    for (const v of ['', 'low', 'medium', 'high']) think.add(new Option(v ? `Thinking: ${v}` : 'Thinking: default', v));
    think.value = m.thinking;
    const prompt = el('textarea', box, { rows: 4, value: m.prompt, placeholder: 'System prompt (blank = built-in)' });
    const temp = el('input', box, { type: 'number', step: 0.1, value: m.temperature ?? '', placeholder: 'Temperature (blank = default)' });
    const max = el('input', box, { type: 'number', value: m.max_tokens ?? '', placeholder: 'Max tokens, thinking included (blank = default)' });
    const label = el('label', box, { textContent: 'Enabled ' });
    const on = el('input', label, { type: 'checkbox', checked: m.enabled });
    on.style.width = 'auto';
    el('button', box, { textContent: 'Save model', className: 'primary' }).onclick = () =>
      api(`/admin/models/${m.tier}`, { model: id.value.trim(), thinking: think.value, prompt: prompt.value, enabled: on.checked, temperature: temp.value ? Number(temp.value) : null, max_tokens: max.value ? Number(max.value) : null })
        .then(() => { $('msg').textContent = `${m.tier} saved`; }, fail);
  });
  }).catch(fail);

  async function errors() {
    const data = await api('/admin/errors');
    $('errors').textContent = '';
    if (!data.errors.length) { $('errors').textContent = 'No errors logged.'; return; }
    const table = el('table', $('errors'));
    for (const e of data.errors) {
      const row = table.insertRow();
      for (const v of [new Date(e.at).toLocaleString(), `${e.status} ${e.code}`, `user ${e.user_id ?? '-'} · ${e.mode} ${e.model}`, e.message]) row.insertCell().textContent = v;
    }
  }
  $('refresh').onclick = () => errors().catch(fail);
  errors().catch(fail);
})();
(() => {
  const slugs = { dash: '', people: 'users', config: 'announcements', models: 'models', logs: 'logs' };
  const tabs = document.getElementById('tabs');
  const path = (tab) => '/admin' + (slugs[tab] ? '/' + slugs[tab] : '');
  let applying = false;
  tabs.addEventListener('click', (e) => {
    const tab = e.target.closest('button')?.dataset.tab;
    if (tab && !applying && location.pathname !== path(tab)) history.pushState(null, '', path(tab));
  });
  const apply = () => {
    const tab = Object.keys(slugs).find((t) => path(t) === location.pathname) || 'dash';
    applying = true; tabs.querySelector(`[data-tab="${tab}"]`).click(); applying = false;
  };
  addEventListener('popstate', apply);
  apply();
})();
fetch('/api/admin/feedback').then((r) => r.json()).then(({ items = [] }) => {
  const logs = document.getElementById('logs');
  const add = (tag, parent, text) => { const n = parent.appendChild(document.createElement(tag)); n.textContent = text; return n; };
  add('h3', logs, `Thumbs down (${items.length})`);
  for (const f of items) {
    const card = add('div', logs, ''); card.className = 'card';
    add('b', card, `User ${f.user_id}: ${f.question}`); add('p', card, f.answer);
  }
});
