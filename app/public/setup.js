// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The setup page: the first launch opens it in the big window, menu › Kurulum… and Settings open it again.
//   - AI and other apps: the server (core/setup.js, core/connect.js);
//   - macOS permissions: only the app knows them. It pushes the rows (window.handrySetup.permissions) and this page
//     asks it to bring up macOS's own question (window.webkit.messageHandlers.setup). Allowing stays the user's job.
// The step is kept, so a restart in the middle (Screen Recording needs one) comes back to the same screen.

const PAGES = ['welcome', 'ai', 'permissions', 'apps', 'try'];
const native = window.webkit?.messageHandlers?.setup;
const tell = message => { try { native?.postMessage(message); } catch {} };
const post = async (path, body = {}) => {
  const r = await api(path, { method: 'POST', body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || String(r.status)), { data });
  return data;
};

let step = 'welcome';
let ai = null;            // GET /api/setup
let permissions = null;   // the app's rows; null outside the app
let apps = [];            // GET /api/connections
const connectedNow = new Set();
const connecting = new Set(); // "Kur ve bağla" pressed here: the sign-in opens by itself once the install is done
let picked = false;       // the user chose an AI on this page (else the first ready one is taken)

const button = (text, onClick, { primary = false, disabled = false } = {}) => {
  const b = el('button', `btn ${primary ? 'btn-primary' : 'btn-ghost'}`, text);
  b.type = 'button';
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
};

/** One row: a name, a line about it, and on the right its state or the button that moves it on. */
function card({ title, text, hint, problem, state, good, buttons = [] }) {
  const row = el('div', 'setup-card');
  const words = el('div', 'setup-card-text');
  words.append(el('b', null, title));
  if (text) words.append(el('span', null, text));
  if (hint) words.append(el('span', 'hint', hint));
  if (problem) words.append(el('span', 'problem', problem));
  const side = el('div', 'setup-card-side');
  if (state) side.append(el('span', `setup-state${good ? ' good' : ''}`, state));
  side.append(...buttons);
  row.append(words, side);
  return row;
}

/** Redraws a list only when what it shows changed (a click isn't lost to a redraw, the focus stays). */
const drawn = new Map();
function draw(id, key, rows) {
  const text = JSON.stringify(key);
  if (drawn.get(id) === text) return;
  drawn.set(id, text);
  $(id).replaceChildren(...rows());
}

// ---------------------------------------------------------------------------
// Your AI

function aiCard(a) {
  const mine = a.ready && ai.brain === a.id;
  const act = (path, note) => async e => {
    e.target.disabled = true;
    if (path.endsWith('install')) connecting.add(a.id);
    if (note) e.target.textContent = note;
    drawn.delete('aiList');
    await post(path, { id: a.id }).catch(err => { a.installError = err.message; });
    loadAI();
  };
  const base = { title: a.name, text: `${a.plan}. ${a.note}` };
  if (mine) return card({ ...base, state: T('✓ Bağlı', '✓ Connected'), good: true });
  if (a.ready) return card({ ...base, state: T('✓ Hazır', '✓ Ready'), good: true, buttons: [button(T('Bunu kullan', 'Use this one'), () => use(a.id, true))] });
  if (a.installing) return card({ ...base, hint: T('Kuruluyor. İnternet hızına göre biraz sürebilir; bu sayfada kalabilirsin.', 'Installing. It can take a little while; you can stay on this page.'), state: T('Kuruluyor…', 'Installing…') });
  if (!a.installed) {
    return card({ ...base,
      problem: a.installError ? T(`Kurulamadı: ${a.installError}`, `It didn't install: ${a.installError}`) : '',
      buttons: [button(a.installError ? T('Yeniden dene', 'Try again') : T('Kur ve bağla', 'Install and connect'), act('/api/setup/install', T('Kuruluyor…', 'Installing…')), { primary: true })] });
  }
  return card({ ...base,
    hint: a.loginOpened ? T('Küçük bir pencere açıldı ve seni tarayıcına götürüyor. Girişi orada yap; burası kendiliğinden yeşile döner.', 'A small window opened and takes you to your browser. Sign in there; this turns green by itself.')
      : T('Kuruldu. Şimdi hesabına giriş yap.', 'Installed. Now sign in to your account.'),
    buttons: [button(a.loginOpened ? T('Pencereyi yeniden aç', 'Open it again') : T('Giriş Yap', 'Sign In'), act('/api/setup/login'), { primary: !a.loginOpened })] });
}

async function use(id, byHand = false) {
  if (byHand) picked = true;
  try {
    await post('/api/setup/use', { id });
    store.set('brain', id); // the chat window and the bar send this one
    drawn.delete('aiList');
  } catch { return; }
  await loadAI();
}

async function loadAI() {
  try { ai = await (await api('/api/setup')).json(); } catch { return; }
  for (const a of ai.ais) {
    if (!connecting.has(a.id) || a.installing) continue;
    connecting.delete(a.id);
    if (a.installed && !a.ready && !a.loginOpened) { a.loginOpened = true; post('/api/setup/login', { id: a.id }).catch(() => {}); }
  }
  // the chosen one isn't connected but another is: that one does the tasks
  const ready = ai.ais.filter(a => a.ready);
  if (!picked && ready.length && !ready.some(a => a.id === ai.brain)) { picked = true; return use(ready[0].id); }
  draw('aiList', [ai.ais, ai.brain], () => ai.ais.map(aiCard));
  $('aiNext').textContent = ai.ready ? T('Devam', 'Continue') : T('Yapay zekâsız devam et', 'Continue without an AI');
  $('aiNext').classList.toggle('btn-primary', ai.ready);
  $('aiNext').classList.toggle('btn-ghost', !ai.ready);
  $('aiSkipNote').hidden = ai.ready;
  marks();
  if (step === 'try') drawTry();
}

// ---------------------------------------------------------------------------
// Permissions

function permissionCard(p) {
  const ask = () => tell({ type: 'askPermission', id: p.id });
  const base = { title: p.needed ? T(`${p.title} (gerekli)`, `${p.title} (needed)`) : p.title, text: p.why };
  if (p.state === 'granted') return card({ ...base, state: T('✓ Verildi', '✓ Allowed'), good: true });
  if (p.state === 'restart') {
    return card({ ...base, hint: T(`İzin verilmiş. macOS bunu ${BRAND.accusative || APP_NAME} yeniden başlatınca uygular; aynı adıma geri dönersin.`, `It's allowed. macOS applies it when ${APP_NAME} restarts; you come back to this same step.`),
      buttons: [button(T('Yeniden Başlat', 'Restart'), () => tell({ type: 'restart' }), { primary: true })] });
  }
  if (p.state === 'waiting') return card({ ...base, state: T('Bakılıyor…', 'Checking…') });
  const stuck = p.stuck ? T(`Ayarlar'da açık görünüyor ama burada verilmemiş mi? Eski bir kopyanın kaydı kalmış olabilir: sıfırla, sonra yeniden izin ver.`, `Does System Settings show it on but not here? An old copy's entry may be left: reset it, then allow it again.`) : '';
  return card({ ...base, hint: stuck, buttons: [
    ...(p.stuck ? [button(T('Kaydı Sıfırla', 'Reset Entry'), () => tell({ type: 'resetPermission', id: p.id }))] : []),
    button(p.state === 'denied' ? T('Ayarları Aç', 'Open Settings') : T('İzin Ver', 'Allow'), ask, { primary: true })
  ] });
}

function drawPermissions() {
  if (!native) {
    $('permNote').textContent = T(`Bu sayfa tarayıcıda açık; izinler ${APP_NAME} uygulamasından verilir: menü › İzinler…`, `This page is open in a browser; permissions are given in the ${APP_NAME} app: menu › Permissions…`);
    $('permNext').textContent = T('Devam', 'Continue');
    return;
  }
  const rows = permissions || [];
  draw('permList', rows, () => rows.map(permissionCard));
  const needed = rows.filter(p => p.needed && p.state !== 'granted');
  const rest = rows.filter(p => p.state !== 'granted');
  $('permNext').textContent = needed.length ? T('Şimdilik geç', 'Skip for now') : T('Devam', 'Continue');
  $('permNext').classList.toggle('btn-primary', !needed.length);
  $('permNext').classList.toggle('btn-ghost', needed.length > 0);
  $('permNote').textContent = needed.length ? T(`Erişilebilirlik olmadan ${APP_NAME} tıklayamaz ve yazamaz.`, `Without Accessibility, ${APP_NAME} can't click or type.`)
    : rest.length ? T('Gereken tamam. Diğerleri isteğe bağlı: sesle konuşmak ve ekrana bakmak için.', 'The needed one is done. The rest are optional: for talking to it and letting it look at the screen.') : T('Hepsi tamam.', 'All done.');
  marks();
}

// The app calls this about once a second while the step is open.
window.handrySetup = { permissions(rows) { permissions = rows; drawPermissions(); if (step === 'try') drawTry(); } };

// ---------------------------------------------------------------------------
// Other apps (MCP)

async function connectApp(id) {
  let row;
  try { row = (await post('/api/connections', { id, action: 'connect' })).client; connectedNow.add(id); } catch (err) { row = { ...(err.data?.client || apps.find(a => a.id === id)), error: err.message }; }
  apps = apps.map(a => (a.id === id ? row : a));
  drawApps();
}

function drawApps() {
  const here = apps.filter(a => a.status !== 'not_installed');
  draw('appList', [here, [...connectedNow]], () => here.map(a => card({
    title: a.label,
    hint: connectedNow.has(a.id) ? T(`Bağlandı. İki şey kaldı: uygulamayı kapatıp yeniden aç, sonra Erişilebilirlik listesinde onu da aç (listede yoksa + ile ekle).`, `Connected. Two things left: quit the app and open it again, then turn it on in the Accessibility list too (add it with + if it isn't there).`) : '',
    problem: a.error,
    state: a.status === 'connected' ? T('✓ Bağlı', '✓ Connected') : '',
    good: a.status === 'connected',
    buttons: a.status === 'connected' ? (native && connectedNow.has(a.id) ? [button(T('Listeyi aç', 'Open the list'), () => tell({ type: 'openAccessibility' }))] : []) : [button(a.status === 'other_path' ? T('Bu kopyaya bağla', 'Connect this copy') : T('Bağla', 'Connect'), e => { e.target.disabled = true; connectApp(a.id); }, { primary: true })]
  })));
  const open = here.filter(a => a.status === 'not_connected');
  $('connectAll').hidden = open.length < 2;
  const missing = apps.filter(a => a.status === 'not_installed').map(a => a.label);
  $('appNote').textContent = here.length
    ? (missing.length ? T(`Bu Mac'te bulunamadı: ${missing.join(', ')}. Kurarsan buradan bağlayabilirsin.`, `Not found on this Mac: ${missing.join(', ')}. Install one and you can connect it here.`) : '')
    : T(`Bu Mac'te bağlanabilecek bir uygulama bulamadım (${missing.join(', ')}). Bu adımı geçebilirsin.`, `I found no app to connect on this Mac (${missing.join(', ')}). You can skip this step.`);
}

async function loadApps() {
  try { apps = (await (await api('/api/connections')).json()).clients || []; } catch { return; }
  drawApps();
}

$('connectAll').addEventListener('click', async e => {
  e.target.disabled = true;
  for (const a of apps.filter(x => x.status === 'not_connected')) await connectApp(a.id);
  e.target.disabled = false;
});

// ---------------------------------------------------------------------------
// Try it

function drawTry() {
  const missing = [];
  if (ai && !ai.ready) missing.push({ title: T('Yapay zekâ bağlı değil', 'No AI is connected'), text: T('Basit komutlar çalışır, büyük işler çalışmaz.', 'Simple commands work, bigger tasks don\'t.'), to: 'ai' });
  if (permissions?.some(p => p.needed && p.state !== 'granted')) missing.push({ title: T('Erişilebilirlik izni eksik', 'Accessibility isn\'t allowed yet'), text: T(`${APP_NAME} tıklayamaz ve yazamaz.`, `${APP_NAME} can't click or type.`), to: 'permissions' });
  if (ai && !ai.chrome) missing.push({ title: T('Google Chrome kurulu değil', 'Google Chrome isn\'t installed'), text: T('Web sitelerinde iş yapmak için gerekir.', 'It is needed for tasks on websites.'), link: 'https://www.google.com/chrome/' });
  $('tryTitle').textContent = missing.length ? T('Neredeyse hazır', 'Almost ready') : T(`${APP_NAME} hazır`, `${APP_NAME} is ready`);
  draw('missingList', missing, () => missing.map(m => card({ ...m, buttons: [m.link ? button(T('İndir', 'Get it'), () => window.open(m.link, '_blank', 'noopener')) : button(T('Tamamla', 'Finish it'), () => go(m.to))] })));
  const tries = [T('Hesap makinesini aç', 'Open Calculator'), T('Sesi yüzde 30 yap', 'Set the volume to 30 percent'), ...(ai?.ready ? [T('Şu an ekranımda ne var, kısaca söyle', 'Tell me briefly what is on my screen now')] : [])];
  draw('tryList', tries, () => tries.map(text => {
    const b = el('button', 'setup-try', text);
    b.type = 'button';
    b.addEventListener('click', () => finish(text));
    return b;
  }));
}

/** Leaves for the chat window; a command picked here runs there, where its steps show (app.js). */
async function finish(command) {
  store.set('setupStep', null);
  if (command) store.set('tryCommand', { text: command, at: Date.now() });
  await post('/api/setup/dismiss').catch(() => {});
  tell({ type: 'done' });
  location.href = '/';
}
$('doneBtn').addEventListener('click', () => finish());
$('laterBtn').addEventListener('click', () => finish());

// ---------------------------------------------------------------------------
// Steps

function marks() {
  const done = { ai: ai?.ready, permissions: permissions?.length && !permissions.some(p => p.needed && p.state !== 'granted'), apps: apps.some(a => a.status === 'connected') };
  for (const li of $('steps').children) {
    li.classList.toggle('done', Boolean(done[li.dataset.step]));
    if (li.dataset.step === step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  }
}

function go(to) {
  step = PAGES.includes(to) ? to : 'welcome';
  store.set('setupStep', step);
  document.body.classList.toggle('at-welcome', step === 'welcome');
  for (const s of document.querySelectorAll('.setup-step')) s.hidden = s.dataset.step !== step;
  // (rows of the needed permission are also wanted on the last step)
  tell({ type: 'watchPermissions', value: step === 'permissions' || step === 'try' });
  if (step === 'permissions') drawPermissions();
  if (step === 'apps') loadApps();
  if (step === 'try') drawTry();
  marks();
  scrollTo(0, 0);
  document.querySelector(`.setup-step[data-step="${step}"] h1`).focus({ preventScroll: true });
}

for (const b of document.querySelectorAll('[data-next]')) b.addEventListener('click', () => go(PAGES[PAGES.indexOf(step) + 1]));
for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => go(PAGES[PAGES.indexOf(step) - 1]));
for (const li of $('steps').children) li.firstElementChild.addEventListener('click', () => go(li.dataset.step));
for (const b of document.querySelectorAll('[data-lang]')) {
  b.setAttribute('aria-pressed', String(b.dataset.lang === LANG));
  b.addEventListener('click', async () => {
    if (b.dataset.lang === LANG) return;
    await post('/api/language', { language: b.dataset.lang }).catch(() => {});
    if (!native) location.reload(); // the app restarts itself in the new language (and comes back here)
  });
}

go(new URLSearchParams(location.search).get('step') || store.get('setupStep', null) || 'welcome');
loadAI();
loadApps();
setInterval(() => { if (step === 'ai' || step === 'try') loadAI(); }, 2500);
