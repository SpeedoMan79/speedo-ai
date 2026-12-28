// Sign-in screen. This only shows or hides the UI; the server enforces access
(() => {
  const el = (id) => document.getElementById(id);
  const say = (text) => { el('gateMsg').textContent = text; };
  const app = document.querySelector('.app');
  window.auth = { csrf: '', expired: () => { window.auth.csrf = ''; showGate(); } };

  async function enter() {
    const res = await fetch('/api/auth/me');
    if (!res.ok) return false;
    const me = await res.json();
    window.auth.csrf = me.csrfToken;
    window.applyUser(me.user);
    el('announce').textContent = me.notice || '';
    try { await window.loadChats(); } catch { say('Could not load your chats. Reload and try again.'); el('gate').hidden = false; return true; }
    el('gate').hidden = true;
    app.hidden = false;
    el('input').style.height = '';
    el('log').scrollTop = el('log').scrollHeight;
    return true;
  }

  async function onCredential({ credential }) {
    say('Signing in…');
    try {
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential }),
      });
      if (!res.ok) return say((await res.json()).error.message);
      if (!(await enter())) say('Sign-in worked, but the session was not saved. Allow cookies and reload.');
    } catch {
      say('Could not reach the server. Check your connection and reload.');
    }
  }

  function loadGoogle() {
    if (window.google?.accounts) return Promise.resolve();
    return new Promise((ok, no) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.onload = ok;
      script.onerror = no;
      document.head.append(script);
    });
  }

  async function showGate() {
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    app.hidden = true;
    el('gate').hidden = false;
    try {
      const { googleClientId, nonce } = await (await fetch('/api/config')).json();
      await loadGoogle();
      google.accounts.id.initialize({ client_id: googleClientId, nonce, callback: onCredential });
      google.accounts.id.renderButton(el('gbutton'), { theme: 'filled_blue', size: 'large', shape: 'pill', width: 260 });
      google.accounts.id.prompt(); // One Tap, when the browser allows it
      say('Sign in to continue. Use your Google account.');
    } catch {
      say('Could not load Google sign-in. Open this page in Chrome, check your connection and reload.');
    }
  }

  el('signout').addEventListener('click', async () => {
    const res = await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': window.auth.csrf } }).catch(() => null);
    if (!res?.ok) return alert('Could not sign out. Check your connection.');
    window.google?.accounts.id.disableAutoSelect();
    location.reload();
  });

  enter().then((ok) => ok || showGate()).catch(() => say('Could not reach the server. Reload in a minute.'));
})();
