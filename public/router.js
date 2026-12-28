(() => {
  let ready = false, applying = false;
  const dialogs = () => [...document.querySelectorAll('dialog')];
  const sync = () => {
    if (!ready || applying || location.pathname === '/settings') return;
    const path = S.current ? `/c/${S.current}` : '/';
    if (path !== location.pathname) history[history.state?.dlg ? 'replaceState' : 'pushState'](null, '', path);
  };
  const base = render;
  render = () => { base(); sync(); };

  function apply(path) {
    applying = true;
    const id = Number(path.match(/^\/c\/(\d+)$/)?.[1]);
    const c = S.chats.find((x) => x.id === id);
    if (path !== '/settings') {
      S.current = c ? c.id : null;
      if (c) S.mode = c.mode;
      render();
      if (id && !c) { history.replaceState(null, '', '/'); notice('Ye chat nahi mili.'); }
    }
    applying = false;
  }

  for (const d of dialogs()) new MutationObserver(() => {
    if (d.open && history.state?.dlg !== d.id) history.pushState({ dlg: d.id }, '', d.id === 'settings' ? '/settings' : location.pathname);
    else if (!d.open && history.state?.dlg === d.id) history.back();
  }).observe(d, { attributes: true, attributeFilter: ['open'] });

  addEventListener('popstate', () => {
    for (const d of dialogs()) if (d.open && d.id !== history.state?.dlg && !(d.id === 'settings' && location.pathname === '/settings')) d.close();
    if (ready) apply(location.pathname);
  });

  const load = window.loadChats;
  window.loadChats = async () => {
    const path = location.pathname;
    ready = false;
    await load();
    ready = true;
    if (path === '/settings') { history.replaceState(null, '', '/'); $('gear').click(); }
    else apply(path);
  };
})();
