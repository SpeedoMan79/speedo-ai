(() => {
  const $ = (id) => document.getElementById(id);
  let csrf = '', users = [];

  // Everything from users is added as plain text, never as HTML
  const make = (tag, text, parent, cls) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    parent?.append(node);
    return node;
  };
  const date = (v) => new Date(v).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

  async function api(path, body) {
    const res = await fetch('/api' + path, body && {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error?.message || 'Request failed');
    return data;
  }
  const run = (work) => work().catch((e) => { $('msg').textContent = e.message; });
  const change = (path, body) => run(async () => { await api(path, body); await load(); $('msg').textContent = 'Saved'; });

  async function showChats(user) {
    const { chats } = await api(`/admin/users/${user.id}/chats`);
    const box = $('chats');
    box.textContent = '';
    $('users').hidden = true;
    make('button', 'Back to users', box, 'plain').onclick = () => { box.textContent = ''; $('users').hidden = false; };
    make('h3', `${user.email}: ${chats.length} chats`, box);
    for (const chat of chats) {
      const item = make('details', '', box, 'card');
      make('summary', `${chat.title} (${date(chat.updated_at)})`, item);
      for (const [who, text] of chat.msgs) make('pre', `${who === 'user' ? 'User' : 'Speedo'}: ${text}`, item, 'm');
    }
  }

  function card(u) {
    const box = make('div', '', $('list'), 'card');
    const expired = u.plan_expires_at && new Date(u.plan_expires_at) <= new Date();
    const current = expired ? 'free' : u.plan;
    make('span', u.status === 'blocked' ? 'BLOCKED' : current.toUpperCase(), box, `badge ${u.status}`);
    make('b', u.name || u.email, box);
    make('div', `${u.email}${u.role === 'admin' ? ' · admin' : ''}`, box, 'sub');
    make('div', `Aaj ${u.today} messages · ${u.chats} chats`, box, 'sub');
    make('div', `Last login ${date(u.last_login_at)}${!expired && u.plan_expires_at ? ` · plan till ${date(u.plan_expires_at)}` : ''}`, box, 'sub');
    const more = make('details', '', box);
    make('summary', 'Manage', more);
    const plan = make('select', '', more);
    for (const p of ['free', 'pro', 'max']) plan.add(new Option(p.toUpperCase(), p));
    plan.value = expired ? 'free' : u.plan;
    const time = make('select', '', more);
    for (const [value, label] of [['1', '1 day'], ['7', '7 days'], ['30', '30 days'], ['365', '1 year'], ['date', 'Till date…'], ['', 'Forever']]) time.add(new Option(label, value));
    time.value = '30';
    const day = make('input', '', more);
    day.type = 'date';
    day.hidden = true;
    time.onchange = () => { day.hidden = time.value !== 'date'; };

    make('button', 'Set plan', more, 'primary').onclick = () => {
      let until = null;
      if (time.value === 'date') {
        if (!day.value) { $('msg').textContent = 'Date chuno.'; return; }
        until = `${day.value}T23:59:59+05:30`;
      } else if (time.value) until = new Date(Date.now() + time.value * 86_400_000).toISOString();
      if (confirm(`${u.email}: set ${plan.value.toUpperCase()}?`)) change(`/admin/users/${u.id}/plan`, { plan: plan.value, until });
    };
    const cap = make('input', '', more);
    cap.type = 'number'; cap.min = 1; cap.value = u.daily_limit ?? ''; cap.placeholder = 'Daily limit (blank = plan default)';
    make('button', 'Save limit', more).onclick = () => change(`/admin/users/${u.id}/limit`, { limit: cap.value ? Number(cap.value) : null });
    const row = make('div', '', more, 'actions');
    make('button', 'Chats dekho', row).onclick = () => run(() => showChats(u));
    make('button', 'Reset limit', row).onclick = () => change(`/admin/users/${u.id}/reset-usage`, {});
    const style = make('textarea', '', more);
    style.rows = 3; style.maxLength = 2000; style.value = u.custom_instruction;
    style.placeholder = 'Is user se kaise baat karni hai (khaali = normal)';
    make('button', 'Save style', more).onclick = () => change(`/admin/users/${u.id}/instruction`, { text: style.value });
    make('button', 'Delete chats', more, 'danger').onclick = () => {
      if (confirm(`${u.email} ki saari chats delete karein?`)) change(`/admin/users/${u.id}/delete-chats`, {});
    };
    const blocked = u.status === 'blocked';
    make('button', blocked ? 'Unblock user' : 'Block user', more, 'danger').onclick = () => {
      if (confirm(`${blocked ? 'Unblock' : 'Block'} ${u.email}?`)) change(`/admin/users/${u.id}/status`, { status: blocked ? 'active' : 'blocked' });
    };
  }

  function draw() {
    const q = $('q').value.toLowerCase(), f = $('filter').value;
    $('list').textContent = '';
    const paid = (u) => u.plan !== 'free' && !(u.plan_expires_at && new Date(u.plan_expires_at) <= new Date());
    users.filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(q))
      .filter((u) => !f || (f === 'blocked' ? u.status === 'blocked' : f === 'paid' ? paid(u) : !paid(u)))
      .forEach(card);
  }
  function stats({ totals, week }) {
    $('stats').textContent = $('week').textContent = '';
    for (const [key, label] of [['users', 'Total users'], ['active', 'Aaj active'], ['messages', 'Aaj messages'], ['paid', 'Pro / Max'], ['chats', 'Total chats'], ['blocked', 'Blocked']]) {
      const box = make('div', '', $('stats'), 'stat');
      make('b', String(totals[key]), box);
      make('span', label, box);
    }
    const top = Math.max(1, ...week.map((d) => d.count));
    for (const d of week) {
      const row = make('div', '', $('week'), 'day');
      make('span', d.day, row);
      make('i', '', make('div', '', row)).style.width = `${(d.count / top) * 100}%`;
      make('span', String(d.count), row);
    }
  }
  async function load() {
    ({ users } = await api('/admin/users'));
    const data = await api('/admin/stats');
    stats(data);
    $('ann').value = data.announcement;
    $('cap').value = data.appLimit;
    $('msg').textContent = '';
    draw();
  }
  $('q').oninput = $('filter').onchange = draw;
  $('tabs').onclick = (e) => {
    const tab = e.target.closest('button')?.dataset.tab;
    if (!tab) return;
    $('title').textContent = e.target.textContent;
    $('nav').close();
    for (const b of $('tabs').children) {
      b.classList.toggle('on', b.dataset.tab === tab);
      $(b.dataset.tab).hidden = b.dataset.tab !== tab;
    }
  };
  $('open').onclick = () => $('nav').showModal();
  $('nav').onclick = (e) => { if (e.target === $('nav') && e.clientX > $('nav').getBoundingClientRect().right) $('nav').close(); };
  $('saveAll').onclick = () => run(async () => {
    await api('/admin/instructions', { text: $('all').value });
    await api('/admin/config', { announcement: $('ann').value, appLimit: Number($('cap').value || 0) });
    $('msg').textContent = 'Saved';
  });
  run(async () => { csrf = (await api('/auth/me')).csrfToken; $('all').value = (await api('/admin/instructions')).text; await load(); });
})();
