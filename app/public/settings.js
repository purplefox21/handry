// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The Settings panel: its tabs, the mode cards and the app's own switches (listening, watching, pointer, island…).
// Those live in Handry.app: the page asks for them (postMessage { type: 'switches' } through the bridge the setup page
// uses too), the app answers with window.handrySettings.switches(state), and a change is { type: 'set', name, value }.
// What the app says is what is shown: a "Vazgeç" in its privacy note turns the switch back. "Sormadan Yap" isn't
// here on purpose: only the menu bar turns it on. In a plain browser these rows are hidden.
(() => {
  const bridge = window.webkit?.messageHandlers?.setup;
  const tell = message => { try { bridge?.postMessage(message); } catch {} };
  const drawer = $('settingsDrawer');
  const tabs = [...$('settingsNav').querySelectorAll('[data-pane]')];
  const names = tabs.map(t => t.dataset.pane);

  function pane(name, { focus = false } = {}) {
    const now = names.includes(name) ? name : 'general';
    for (const t of tabs) {
      const on = t.dataset.pane === now;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
      $(`pane-${t.dataset.pane}`).hidden = !on;
    }
    $('settingsBody').scrollTop = 0;
    store.set('settingsPane', now);
  }
  $('settingsNav').addEventListener('click', e => { const t = e.target.closest('[data-pane]'); if (t) pane(t.dataset.pane); });
  $('settingsNav').addEventListener('keydown', e => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = tabs.findIndex(t => t.getAttribute('aria-selected') === 'true');
    pane(names[(i + step + names.length) % names.length], { focus: true });
  });

  // ---- The app's switches

  const each = (selector, fn) => document.querySelectorAll(selector).forEach(fn);
  if (!bridge) {
    each('#settingsDrawer [data-app]', n => { n.hidden = true; });
    $('appOnlyNote').hidden = false;
  }

  /** The row's small drawing (scenes.js) shows the chosen option. */
  const picture = select => { const scene = select.closest('.pick-row')?.querySelector('.scene'); if (scene) scene.dataset.mode = select.value; };

  function switches(s) {
    each('[data-app-switch]', n => { if (n.dataset.appSwitch in s) n.checked = Boolean(s[n.dataset.appSwitch]); });
    const rate = document.querySelector('[data-app-select="watchRate"]');
    if (rate.options.length === 1) for (const v of s.watchRates || []) rate.add(new Option(T(`Dakikada ${v}`, `${v} a minute`), v));
    each('[data-app-select]', n => { const v = String(s[n.dataset.appSelect]); if (n.value !== v) n.value = v; picture(n); });
    $('watchRateRow').hidden = !s.watch;
    $('pointerSizeRow').hidden = s.pointer === 'off';
    $('petSizeRow').hidden = s.pet === 'off';
    each('#modeGrid [data-preset]', b => b.setAttribute('aria-checked', String(b.dataset.preset === s.preset)));
    $('modeNote').textContent = s.preset
      ? T('Birini seçmen yeter. Tek tek anahtarlar sekmelerde; birini değiştirirsen burada "Özel" yazar.', 'Pick one and you are done. The single switches are in the tabs; when you change one, this shows Custom.')
      : T('Şu an: Özel. Anahtarları tek tek değiştirmişsin; bir moda basarsan onun ayarlarına döner.', 'Now: Custom. You changed switches one by one; pressing a mode goes back to its settings.');
  }

  const set = (name, value) => tell({ type: 'set', name, value });
  each('[data-app-switch]', n => n.addEventListener('change', () => set(n.dataset.appSwitch, n.checked)));
  each('[data-app-select]', n => n.addEventListener('change', () => set(n.dataset.appSelect, /^[\d.]+$/.test(n.value) ? Number(n.value) : n.value)));
  each('[data-app-do]', n => n.addEventListener('click', () => tell({ type: 'do', name: n.dataset.appDo })));
  $('modeGrid').addEventListener('click', e => { const b = e.target.closest('[data-preset]'); if (b) set('preset', b.dataset.preset); });

  // ---- "Şunu izle" jobs (core/watcher.js): the server's setting; the row stays hidden on a server without it

  const WATCHER = {
    off: () => T('“Şunu izle, olunca haber ver” gibi işler yapılmaz.', 'Jobs like “watch this and tell me when…” are not done.'),
    saver: () => T('Ekran durulunca tek kareye bakar. İndirme, skor, mesaj gibi işlere yeter.', 'Looks at one picture once the screen settles. Enough for a download, a score, a message.'),
    fast: () => T('Kısa anları da yakalamak için birkaç kareye birden bakar (el hareketi, gol). Hareketli görüntüde 1,5–3,5 kat fazla harcar.', 'Looks at several pictures at once to catch short moments too (a gesture, a goal). On a moving picture it uses 1.5–3.5 times more.')
  };
  function watcher(mode) {
    if (!WATCHER[mode]) return;
    $('watcherRow').hidden = false;
    $('watcherMode').value = mode;
    picture($('watcherMode'));
    $('watcherNote').textContent = WATCHER[mode]();
  }
  async function loadWatcher() {
    const r = await api('/api/watcher/mode');
    if (r.ok) watcher((await r.json()).mode);
  }
  $('watcherMode').addEventListener('change', async e => {
    const r = await api('/api/watcher/mode', { method: 'POST', body: JSON.stringify({ mode: e.target.value }) }).catch(() => null);
    const data = r?.ok ? await r.json() : null;
    if (data) watcher(data.mode); else { toast(T('Kaydedilemedi.', "Couldn't save it.")); loadWatcher().catch(() => {}); }
  });

  // ---- background mode (core/background.js): the server's setting too, hidden on a server without it
  function background(mode) {
    $('backgroundRow').hidden = false;
    $('backgroundMode').checked = mode === 'on';
  }
  async function loadBackground() {
    const r = await api('/api/background');
    const data = r.ok ? await r.json() : null;
    if (['off', 'on'].includes(data?.mode)) background(data.mode);
  }
  $('backgroundMode').addEventListener('change', async e => {
    const r = await api('/api/background', { method: 'POST', body: JSON.stringify({ mode: e.target.checked ? 'on' : 'off' }) }).catch(() => null);
    const data = r?.ok ? await r.json() : null;
    if (data) background(data.mode); else { toast(T('Kaydedilemedi.', "Couldn't save it.")); loadBackground().catch(() => {}); }
  });

  // while the panel is open the app is asked again: the menu, a voice command or another window can change a switch
  let timer = null;
  new MutationObserver(() => {
    clearInterval(timer);
    timer = null;
    if (drawer.hidden) return;
    loadWatcher().catch(() => {});
    loadBackground().catch(() => {});
    if (!bridge) return;
    tell({ type: 'switches' });
    timer = setInterval(() => tell({ type: 'switches' }), 1000);
  }).observe(drawer, { attributes: true, attributeFilter: ['hidden'] });

  pane(store.get('settingsPane', 'general'));
  window.handrySettings = { switches, pane, open: name => { openDrawer('settingsDrawer'); if (name) pane(name); } };
  const wanted = new URLSearchParams(location.search).get('settings');
  if (wanted) { history.replaceState(null, '', location.pathname); window.handrySettings.open(wanted); }
})();
