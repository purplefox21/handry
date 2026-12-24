// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The screen sense (core/screen.js): what is on the screen, kept fresh in the background while Handry is used,
// handed to the worker in its first message so it can act without reading first.
//   - nothing is read while nobody wants it; a new app is read at once; an unchanged window at most every 8 s;
//   - a slow read is given up for the round and the app is read less often; never two reads at once;
//   - password fields keep their names only; the lines are capped; old knowledge isn't handed out;
//   - nothing is read while a confirmation dialog is open (~/.jevis/confirming.json);
//   - the runner adds the block for a job from the bar, not for one from the phone or a timer, nor when it's old;
//   - watch mode (core/watch.js): fixed rates, auto steps, a task's boost, Handry's own bar in front, the setting
//     file, the sentences, screen_watch, the kept picture (fake capture; desktop_screenshot's reuse and its mapping).
// Fake frontmost / read and a fake clock: no real app is read, nothing on the screen is touched, no model is called.
// Usage: node tests/screen-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-screen-'));
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_TALKER = 'off';
fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });

const { createScreenSense, screenLines, screenBlock, screenSense } = await import('../core/screen.js');
const { stripMarks } = await import('../guard/untrusted.js'); // (S20-G) the block is one marked data block; the checks read the words
const { dialogOpen } = await import('../guard/confirm.js');
const { runCommand } = await import('../core/runner.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0;
let total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 24).join('\n            ')}` : ''}`);
}

const WINDOW = {
  elements: [
    { role: 'Button', name: 'Kaydet' },
    { role: 'Button', name: 'Vazgeç' },
    { role: 'TextField', subrole: 'SearchField', name: 'Ara', value: 'kedi', focused: true },
    { role: 'TextField', subrole: 'SecureTextField', name: 'Şifre', value: 'hunter2-secret' },
    { role: 'TextField', name: 'Parola tekrar', value: 'gizli-123' },
    { role: 'CheckBox', name: 'Beni hatırla', value: '1' },
    { role: 'RadioButton', subrole: 'TabButton', name: 'Genel', selected: true },
    { role: 'MenuItem', name: 'Dosya > Yeni' },
    { role: 'Button', name: '' }
  ],
  texts: ['Ayarlar', 'Hesabınıza giriş yapın']
};

/** A made-up Mac: which app is in front, what its window holds, how long a read takes. */
function rig({ readMs = 0, dialog = () => false, readTimeoutMs = 40, capture = null, clearCapture = () => {}, visible, desktopNames = () => [], visibleTimeoutMs } = {}) {
  let t = 100000;
  const m = {
    visibles: 0,
    front: { app: 'Notlar', bundleId: 'com.apple.Notes', pid: 10, window: 'Notlar' },
    window: WINDOW,
    readMs,
    fronts: 0,
    reads: 0,
    readArgs: [],
    byPid: {},
    advance: ms => { t += ms; },
    clock: () => t
  };
  m.sense = createScreenSense({
    frontmost: async () => { m.fronts++; return { ...m.front }; },
    read: async opts => {
      m.reads++;
      m.readArgs.push(opts);
      if (m.readMs) await sleep(m.readMs);
      const who = m.byPid[opts.app] || m.front;
      return { app: who.app, bundleId: who.bundleId, window: who.window, ...(who.contents || m.window) };
    },
    now: () => t,
    readTimeoutMs,
    dialogOpen: dialog,
    capture,
    clearCapture,
    ...(visible ? { visible: async () => { m.visibles++; return visible(m); } } : {}),
    desktopNames,
    ...(visibleTimeoutMs ? { visibleTimeoutMs } : {}),
    timers: { setInterval: () => ({ unref() {} }), clearInterval: () => {}, setTimeout, clearTimeout }
  });
  return m;
}

// What desktop.visible() would answer: Steam in front with its window closed, and the windows on the screen
const STEAM = { app: 'Steam', bundleId: 'com.valvesoftware.steam', pid: 60, window: '' };
const W = {
  safari: { app: 'Safari', bundleId: 'com.apple.Safari', pid: 11, title: 'Chess.com', x: 0, y: 0, w: 1200, h: 800 },
  finder: { app: 'Finder', bundleId: 'com.apple.finder', pid: 5, title: 'gezi', x: 100, y: 100, w: 700, h: 500 },
  code: { app: 'VS Code', bundleId: 'com.microsoft.VSCode', pid: 30, title: 'jev', x: 0, y: 0, w: 1400, h: 900 }
};
const vis = (front, windows) => ({ front: { app: front.app, bundleId: front.bundleId, pid: front.pid, windows: windows.filter(w => w.pid === front.pid).length }, windows, desktop: windows.length === 0 });
const DESK = ['gezi', 'belgeler', 'notlar', 'arsiv'];

try {
  await check('İstenmezken hiçbir şey okunmuyor (ön uygulama bile sorulmuyor); istek süresi bitince duruyor', async () => {
    const m = rig();
    for (let i = 0; i < 5; i++) { await m.sense.tick(); m.advance(1000); }
    const idle = m.fronts === 0 && m.reads === 0 && !m.sense.running;
    const idleNote = `${m.fronts} ön, ${m.reads} okuma`;
    m.sense.want('bar', 3000);
    await m.sense.tick();
    const during = m.reads;
    m.advance(4000);
    const before = m.fronts;
    const r = await m.sense.tick();
    const shareIdle = !screenSense().running;
    return { ok: idle && during === 1 && r.skipped === 'idle' && m.fronts === before && !m.sense.running && shareIdle, note: `boşta: ${idleNote} · istenince ${during} okuma · süre bitince: ${r.skipped}, çalışıyor: ${m.sense.running} · ortak örnek kendiliğinden başlamadı: ${shareIdle}` };
  });

  await check('Uygulama değişince hemen okunuyor; remember: false (araçların #d tablosuna dokunmaz)', async () => {
    const m = rig();
    m.sense.want('bar', 60000);
    await m.sense.tick();
    const first = m.reads;
    m.advance(1000);
    await m.sense.tick(); // same app, 1 s later: no read
    const same = m.reads;
    m.front = { app: 'Safari', bundleId: 'com.apple.Safari', pid: 11, window: 'YouTube' };
    m.advance(1000);
    await m.sense.tick();
    const changed = m.reads;
    m.front = { ...m.front, window: 'Google' };
    m.advance(1000);
    await m.sense.tick();
    const title = m.reads;
    const s = m.sense.now();
    return {
      ok: first === 1 && same === 1 && changed === 2 && title === 3 && m.readArgs.every(a => a.remember === false && a.menus === false) && s.app === 'Safari' && s.window === 'Google',
      note: `okumalar: ilk ${first}, aynı ${same}, uygulama değişince ${changed}, başlık değişince ${title} · ${JSON.stringify(m.readArgs[0])} · şimdi: ${s.short.slice(0, 60)}`
    };
  });

  await check('refresh(): kullanıcı Handry\'ye seslenince hemen okuma (beklemeden), 2 sn\'de en çok bir; yavaş uygulama ve duran duyu okunmuyor; aynı pencere ne zaman görüldü (checkedMs)', async () => {
    const m = rig();
    const idle = m.sense.refresh();
    m.sense.want('bar', 120000);
    m.sense.start(); // (the made-up timers never fire: the first round is the start's own)
    await m.sense.tick();
    const first = m.reads;
    m.advance(3000);
    await m.sense.tick(); // same window, 3 s: no read by itself
    const before = m.reads;
    const asked = m.sense.refresh({ minGapMs: 2000 });
    await sleep(5);
    const after = m.reads;
    m.advance(1000);
    const again = m.sense.refresh({ minGapMs: 2000 }); // 1 s later: too soon
    await sleep(5);
    m.advance(1500);
    await m.sense.tick();
    const s = m.sense.now();
    // a slow app: its read is given up anyway, so no forced read
    const slow = rig({ readMs: 80 });
    slow.sense.want('bar', 120000);
    slow.sense.start();
    await slow.sense.tick();
    await sleep(100);
    slow.advance(3000);
    const slowAsked = slow.sense.refresh();
    return {
      ok: idle === false && first === 1 && before === 1 && asked === true && after === 2 && again === false && m.reads === 2 && s.ageMs === 2500 && s.checkedMs === 0 && slowAsked === false,
      note: `duran duyu: ${idle} · okumalar: ilk ${first}, 3 sn sonra ${before}, refresh ${asked} → ${after}, 1 sn sonra ${again} · now: yaş ${s.ageMs} ms, ön ${s.checkedMs} ms önce · yavaş: ${slowAsked} (${slow.sense.slowApps})`
    };
  });

  await check('Değişmeyen pencere en çok 8 sn\'de bir okunuyor (ön uygulama her saniye soruluyor)', async () => {
    const m = rig();
    m.sense.want('bar', 120000);
    await m.sense.tick();
    for (let i = 0; i < 24; i++) { m.advance(1000); await m.sense.tick(); }
    // 24 s: the first read, then at 8, 16, 24
    return { ok: m.reads === 4 && m.fronts === 25, note: `24 sn: ${m.reads} okuma, ${m.fronts} ön uygulama sorusu` };
  });

  await check('Yavaş okuma o tur bırakılıyor, uygulama "yavaş" sayılıp 20 sn\'de bir okunuyor; aynı anda iki okuma yok', async () => {
    const m = rig({ readMs: 120 });
    m.front = { app: 'Spotify', bundleId: 'com.spotify.client', pid: 12, window: 'Spotify Premium' };
    m.sense.want('bar', 120000);
    const r = await m.sense.tick();
    // the abandoned read is still running: ticks in the meantime don't start another
    const during = await Promise.all([m.sense.tick(), m.sense.tick(), m.sense.tick()]);
    const readsWhileBusy = m.reads;
    await sleep(150);
    m.advance(9000);
    await m.sense.tick(); // 9 s: a normal app would be read, a slow one not
    const at9 = m.reads;
    m.advance(12000);
    const r2 = await m.sense.tick(); // 21 s
    await sleep(150);
    return {
      ok: r.abandoned && m.sense.slowApps.includes('com.spotify.client') && during.every(d => d.skipped === 'busy') && readsWhileBusy === 1 && at9 === 1 && m.reads === 2 && r2.abandoned && m.sense.stats.maxConcurrent === 1 && m.sense.now().full === '',
      note: `ilk: ${JSON.stringify(r)} · yavaşlar: ${m.sense.slowApps} · beklerken: ${during.map(d => d.skipped).join(', ')} · 9 sn: ${at9} okuma, 21 sn: ${m.reads} · aynı anda en çok ${m.sense.stats.maxConcurrent}`
    };
  });

  await check('Şifre alanının değeri hiçbir yerde yok, adı var; menüler ve isimsiz düğme yok; bilgiler kısa', async () => {
    const m = rig();
    m.sense.want('bar', 60000);
    await m.sense.tick();
    const s = m.sense.now();
    const all = `${s.full}\n${s.short}`;
    const ok = !/hunter2|gizli-123/.test(all) && s.full.includes('[password field] Şifre') && s.full.includes('[text field] Parola tekrar') && s.full.includes('[search field] Ara {"kedi", focused}')
      && s.full.includes('[checkbox] Beni hatırla {on}') && s.full.includes('[tab] Genel {selected}') && !s.full.includes('Dosya > Yeni') && !/\[button\]\s*$/m.test(s.full)
      && s.full.startsWith('Notlar — "Notlar"') && s.short.startsWith('Notlar — "Notlar" · Ara') && s.short.length <= 300;
    return { ok, note: `${s.full.split('\n').join(' | ')}\n  kısa: ${s.short}` };
  });

  await check('Sınır: en çok 60 satır ve 2.500 harf, uzun yazı 80 harfe kısalıyor, önce düğmeler ve alanlar', async () => {
    const elements = [];
    for (let i = 0; i < 300; i++) elements.push({ role: i % 3 ? 'Row' : 'Button', name: `Öğe ${i} ${'x'.repeat(30)}` });
    const texts = Array.from({ length: 50 }, (_, i) => `Uzun bir paragraf ${i} ${'y'.repeat(200)}`);
    const lines = screenLines({ elements, texts });
    const big = screenLines({ elements: [], texts });
    const chars = lines.join('\n').length;
    const firstRow = lines.findIndex(l => l.startsWith('[row]'));
    const lastButton = lines.map(l => l.startsWith('[button]')).lastIndexOf(true);
    return { ok: lines.length <= 60 && chars <= 2500 && big.every(l => l.length <= 82) && (firstRow === -1 || firstRow > lastButton), note: `${lines.length} satır, ${chars} harf · yazı satırı en çok ${Math.max(...big.map(l => l.length))} harf` };
  });

  await check('Eski bilgi verilmiyor: 15 sn\'den eski ya da öndeki pencere değişmişse kontroller boş', async () => {
    const m = rig();
    m.sense.want('bar', 120000);
    await m.sense.tick();
    const fresh = m.sense.now();
    m.advance(16000);
    m.sense.release('bar');
    const stale = m.sense.now();
    const m2 = rig();
    m2.sense.want('bar', 120000);
    await m2.sense.tick();
    // the front window changed, the (abandoned) read for it hasn't come
    m2.readMs = 120;
    m2.front = { ...m2.front, window: 'Başka not' };
    m2.advance(1000);
    await m2.sense.tick();
    const moved = m2.sense.now();
    await sleep(150);
    return { ok: fresh.full && fresh.ageMs === 0 && stale.full === '' && stale.short === '' && moved.full === '' && moved.short === 'Notlar — "Başka not"', note: `taze: ${fresh.ageMs} ms · 16 sn sonra: "${stale.full}" · pencere değişmiş: kısa "${moved.short}", kontroller "${moved.full}"` };
  });

  await check('Onay penceresi açıkken (confirming.json) hiçbir şey okunmuyor', async () => {
    const file = path.join(process.env.JEVIS_HOME, 'confirming.json');
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, until: Date.now() + 60000 }));
    const m = rig({ dialog: dialogOpen });
    m.sense.want('bar', 120000);
    const r = await m.sense.tick();
    m.advance(1000);
    await m.sense.tick();
    const blocked = { fronts: m.fronts, reads: m.reads };
    fs.rmSync(file, { force: true });
    m.advance(1000);
    await m.sense.tick();
    return { ok: r.skipped === 'dialog' && blocked.fronts === 0 && blocked.reads === 0 && m.reads === 1, note: `açıkken: ${r.skipped}, ${blocked.fronts} ön / ${blocked.reads} okuma · kapanınca ${m.reads} okuma` };
  });

  await check('Okunacak bir şeyi olmayan uygulama (tam ekran oyun) dakikada bir okunuyor: başlık değişse de, ona geri dönülse de; başka uygulama hemen; kontroller gelince eski haline dönüyor', async () => {
    const m = rig();
    const GAME = { app: 'Oyun', bundleId: 'com.example.game', pid: 50, window: 'Bölüm 1' };
    const NOTHING = { elements: [], texts: [] };
    m.front = { ...GAME };
    m.window = NOTHING;
    m.sense.want('bar', 10 * 60000);
    await m.sense.tick(); // t = 0: the first read, nothing in it
    const marked = m.sense.emptyApps.includes('com.example.game');
    m.advance(1000);
    m.front = { ...GAME, window: 'Bölüm 2' };
    await m.sense.tick(); // a new title: no read
    const afterTitle = m.reads;
    m.advance(1000);
    m.front = { app: 'Safari', bundleId: 'com.apple.Safari', pid: 11, window: 'YouTube' };
    m.window = WINDOW;
    await m.sense.tick(); // another app: at once
    const otherApp = m.reads;
    m.advance(1000);
    m.front = { ...GAME, window: 'Bölüm 3' };
    m.window = NOTHING;
    await m.sense.tick(); // back to the game: no read
    const backToGame = m.reads;
    for (let i = 0; i < 50; i++) { m.advance(1000); m.front = { ...GAME, window: `Bölüm ${4 + i}` }; await m.sense.tick(); } // t = 53 s
    const t0 = Date.now();
    await m.sense.fresh(5000, 700); // a job starting now doesn't wait for the game
    const waited = Date.now() - t0;
    const before60 = m.reads;
    m.advance(7000); // t = 60 s
    await m.sense.tick();
    const at60 = m.reads;
    m.window = WINDOW; // the game shows controls (a menu)
    m.advance(60000); // t = 120 s
    await m.sense.tick();
    const cleared = !m.sense.emptyApps.includes('com.example.game');
    const at120 = m.reads;
    m.advance(1000);
    m.front = { ...GAME, window: 'Ana menü' };
    await m.sense.tick(); // a normal app again: a new title is read at once
    return {
      ok: marked && afterTitle === 1 && otherApp === 2 && backToGame === 2 && before60 === 2 && waited < 100 && at60 === 3 && at120 === 4 && cleared && m.reads === 5,
      note: `boş işaretli: ${marked} · başlık değişince ${afterTitle} · başka uygulama ${otherApp} · oyuna dönünce ${backToGame} · 53 sn: ${before60} (fresh ${waited} ms beklemedi) · 60 sn: ${at60} · kontroller gelince ${at120}, işaret kalktı: ${cleared} · sonra başlık: ${m.reads}`
    };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // What is visible (desktop.visible(), the light tick): real use, 17 Dec: Steam's window closed with the red X, Steam
  // still in front, the desktop with a "gezi" folder showing; Handry kept saying "Steam açık".

  /** A rig where Steam is in front, windowless; m.vis is what desktop.visible() answers. */
  const steamRig = (windows, opts = {}) => {
    const m = rig({ visible: x => x.vis, desktopNames: () => DESK, ...opts });
    m.front = { ...STEAM };
    m.window = { elements: [], texts: [] };
    m.vis = vis(STEAM, windows);
    return m;
  };

  await check('Steam öndeyken penceresiz, başka bir şey yok: "… açık penceresi yok; ekranda masaüstü görünüyor." (kısa satırda ve blokta, önce); masaüstündeki adlar', async () => {
    const m = steamRig([]);
    m.sense.want('voice', 60000);
    await m.sense.tick();
    const s = m.sense.now();
    const sentence = 'Öndeki uygulama Steam ama açık penceresi yok; ekranda masaüstü görünüyor.';
    const block = stripMarks(screenBlock(s));
    const ok = s.short.startsWith(sentence) && s.short.includes('Masaüstünde: gezi, belgeler, notlar, arsiv') && s.full.split('\n')[0] === sentence
      && s.full.split('\n')[1] === 'Masaüstünde (klasörler ve son açılan dosyalar): gezi, belgeler, notlar, arsiv' && block.startsWith(`[Ekranda şu an (0,0 sn önce okundu): ${sentence}`) && m.visibles === 1;
    return { ok, note: `kısa: ${s.short}\n  blok: ${block.split('\n').slice(0, 3).join(' | ')}` };
  });

  await check('Steam penceresiz, başka pencereler görünüyor: "… açık penceresi yok; görünen: Finder — gezi; VS Code — jev"; masaüstü adları da (öndeki uygulamanın penceresi yok)', async () => {
    const m = steamRig([W.finder, W.code]);
    m.sense.want('voice', 60000);
    await m.sense.tick();
    const s = m.sense.now();
    const sentence = 'Öndeki uygulama Steam ama açık penceresi yok; görünen: Finder — gezi; VS Code — jev';
    const ok = s.short.startsWith(sentence) && s.full.startsWith(sentence) && !s.short.includes('\n') && s.short.length <= 300;
    return { ok, note: `kısa: ${s.short}\n  blok: ${s.full.split('\n').slice(0, 3).join(' | ')}` };
  });

  await check('Pencereler önden arkaya (en çok 6, başlıksızsa sadece uygulama, uzun başlık ~50 harf); masaüstü görünmüyorsa adları yok; İngilizcesi', async () => {
    const m = rig({ visible: x => x.vis, desktopNames: () => DESK });
    m.front = { app: 'Safari', bundleId: 'com.apple.Safari', pid: 11, window: 'Chess.com' };
    const more = [1, 2, 3, 4, 5].map(i => ({ app: `App${i}`, bundleId: `x.app${i}`, pid: 100 + i, title: i === 1 ? '' : `Başlık ${i} ${'z'.repeat(80)}` }));
    m.vis = vis(m.front, [W.safari, W.finder, W.code]);
    m.sense.want('voice', 60000);
    await m.sense.tick();
    const s = m.sense.now();
    const sentence = 'Görünen pencereler (önden arkaya): Safari — Chess.com; Finder — gezi; VS Code — jev';
    const lines = s.full.split('\n');
    m.vis = vis(m.front, [W.safari, ...more, W.code]);
    m.advance(1000);
    await m.sense.tick();
    const many = m.sense.now().full.split('\n')[0];
    const items = many.replace(/^[^:]+:\s*/, '').split('; ');
    process.env.JEVIS_LANG = 'en';
    const en = m.sense.now().full.split('\n')[0];
    process.env.JEVIS_LANG = 'tr';
    const ok = s.short.startsWith(`${sentence} · Safari — "Chess.com"`) && lines[0] === sentence && lines[1] === 'Safari — "Chess.com"' && lines.includes('[button] Kaydet') && !s.full.includes('Masaüstünde') && !s.short.includes('Masaüstünde')
      && items.length === 6 && items[1] === 'App1' && items.slice(2).every(x => x.length <= 'App2 — '.length + 50) && !many.includes('VS Code') && en.startsWith('Windows on screen (front to back): Safari — Chess.com; App1;');
    return { ok, note: `kısa: ${s.short}\n  6 pencere: ${many}\n  en: ${en.slice(0, 90)}` };
  });

  await check('Pencere takımı değişince (uygulamalar + başlıklar, sırayla) satır yeniden kuruluyor; başlık değişimi gibi hemen okunuyor', async () => {
    const m = rig({ visible: x => x.vis });
    m.front = { app: 'Safari', bundleId: 'com.apple.Safari', pid: 11, window: 'Chess.com' };
    m.vis = vis(m.front, [W.safari]);
    m.sense.want('voice', 60000);
    await m.sense.tick();
    const before = m.sense.now().short;
    const r0 = m.reads;
    m.advance(1000);
    await m.sense.tick(); // same windows, 1 s: no read
    const same = m.reads;
    m.vis = vis(m.front, [W.safari, W.finder]);
    m.advance(1000);
    await m.sense.tick();
    const after = m.sense.now();
    m.vis = vis(m.front, [W.finder, W.safari]); // the same windows, another order
    m.advance(1000);
    await m.sense.tick();
    const reordered = m.sense.now().short;
    const ok = before.startsWith('Görünen pencereler (önden arkaya): Safari — Chess.com ·') && same === r0 && m.reads === r0 + 2 && after.short.startsWith('Görünen pencereler (önden arkaya): Safari — Chess.com; Finder — gezi') && after.ageMs === 0
      && reordered.startsWith('Görünen pencereler (önden arkaya): Finder — gezi; Safari — Chess.com');
    return { ok, note: `önce: ${before.slice(0, 70)} · sonra: ${after.short.slice(0, 80)} · sıra: ${reordered.slice(0, 70)} · okumalar ${r0} → ${same} → ${m.reads}` };
  });

  await check('visible() null döner, hata atar ya da takılırsa (300 ms sınırı) blok bugünkü gibi', async () => {
    const base = rig();
    base.sense.want('voice', 60000);
    await base.sense.tick();
    const want = base.sense.now();
    const outs = {};
    for (const [name, fn, extra] of [['null', () => null], ['hata', () => { throw new Error('helper died'); }], ['takılma', () => new Promise(() => {}), { visibleTimeoutMs: 60 }], ['bozuk', () => ({ front: {} })]]) {
      const m = rig({ visible: fn, ...(extra || {}) });
      m.sense.want('voice', 60000);
      const t0 = Date.now();
      const r = await m.sense.tick();
      const s = m.sense.now();
      outs[name] = { same: s.short === want.short && s.full === want.full && screenBlock(s) === screenBlock(want), ms: Date.now() - t0, read: r.read };
    }
    const def = await (async () => { const m = rig(); m.sense.want('voice', 60000); await m.sense.tick(); return m.sense.now(); })();
    const ok = Object.values(outs).every(o => o.same && o.read) && outs['takılma'].ms < 250 && def.short === want.short;
    return { ok, note: Object.entries(outs).map(([k, o]) => `${k}: aynı ${o.same}, ${o.ms} ms`).join(' · ') };
  });

  await check('visible() onay penceresi açıkken ve duyu istenmezken sorulmuyor', async () => {
    let open = true;
    const m = rig({ visible: x => x.vis, dialog: () => open });
    m.vis = vis(m.front, []);
    for (let i = 0; i < 3; i++) { await m.sense.tick(); m.advance(1000); } // not wanted
    const idle = m.visibles;
    m.sense.want('voice', 60000);
    await m.sense.tick(); // wanted, dialog open
    const dialog = m.visibles;
    open = false;
    m.advance(1000);
    await m.sense.tick();
    return { ok: idle === 0 && dialog === 0 && m.visibles === 1 && m.fronts === 1, note: `istenmezken ${idle} · onayda ${dialog} · sonra ${m.visibles}` };
  });

  await check('Kısa satır tek satır ve 300 harfin altında (uzun başlıklar, satırlı adlar, 30 masaüstü adı); blok bugünkü sınırda (görünen için yer kontrollerden)', async () => {
    const long = i => ({ app: `Uygulama\n${i}`, bundleId: `x.${i}`, pid: 200 + i, title: `Çok uzun bir başlık\n${i} ${'w'.repeat(120)}` });
    const names = Array.from({ length: 40 }, (_, i) => `Masaüstü öğesi ${i} ${'q'.repeat(i % 3 ? 5 : 40)}`);
    const m = steamRig([1, 2, 3, 4, 5, 6, 7, 8].map(long), { desktopNames: () => names });
    m.sense.want('voice', 60000);
    await m.sense.tick();
    const a = m.sense.now();
    // a window full of controls behind a window list: the controls give the room
    const elements = Array.from({ length: 300 }, (_, i) => ({ role: 'Button', name: `Düğme ${i} ${'x'.repeat(30)}` }));
    const b = rig({ visible: x => x.vis, desktopNames: () => names });
    b.window = { elements, texts: [] };
    b.vis = { ...vis(b.front, [{ ...W.finder, app: 'Notlar', bundleId: 'com.apple.Notes', pid: 10, title: 'Notlar' }, ...[1, 2, 3, 4, 5].map(long)]), desktop: true };
    b.sense.want('voice', 60000);
    await b.sense.tick();
    const s = b.sense.now();
    const plain = rig();
    plain.window = { elements, texts: [] };
    plain.sense.want('voice', 60000);
    await plain.sense.tick();
    const limit = 'Notlar — "Notlar"'.length + 2500; // today's cap: the head and 2.500 characters of controls
    const deskLine = a.full.split('\n')[1];
    const ok = [a.short, s.short].every(x => !x.includes('\n') && x.length <= 300) && a.short.startsWith('Öndeki uygulama Steam ama açık penceresi yok; görünen: Uygulama 1 —')
      && s.full.length <= limit && s.full.split('\n')[0].startsWith('Görünen pencereler') && s.full.includes('[button] Düğme 0') && deskLine.split(', ').length === 30;
    return { ok, note: `Steam kısa ${a.short.length} harf: ${a.short.slice(0, 120)}… · dolu pencere: kısa ${s.short.length}, blok ${s.full.length} ≤ ${limit} · masaüstü adı ${deskLine.split(', ').length}` };
  });

  await check('Masaüstü adları dizinden (computer.json, Spotlight ile kurulan): sadece ~/Desktop\'un kendi öğeleri, en çok 30; dizin yoksa boş', async () => {
    const { desktopNamesFromIndex } = await import('../core/screen.js');
    const { resetIndex } = await import('../core/computer.js');
    resetIndex();
    const none = desktopNamesFromIndex();
    const folders = [{ name: 'gezi', path: '~/Desktop/gezi' }, { name: 'deep', path: '~/Desktop/a/deep' }, { name: 'Belgeler işi', path: '~/Documents/x' },
      ...Array.from({ length: 40 }, (_, i) => ({ name: `k${i}`, path: `~/Desktop/k${i}` }))];
    const recent = [{ name: 'not.txt', path: '~/Desktop/not.txt' }, { name: 'iç.pdf', path: '~/Desktop/gezi/iç.pdf' }];
    fs.writeFileSync(path.join(process.env.JEVIS_HOME, 'computer.json'), JSON.stringify({ version: 2, builtAt: new Date().toISOString(), apps: [], folders: folders.slice(0, 5), recent }));
    resetIndex();
    const some = desktopNamesFromIndex();
    fs.writeFileSync(path.join(process.env.JEVIS_HOME, 'computer.json'), JSON.stringify({ version: 2, builtAt: new Date().toISOString(), apps: [], folders, recent }));
    resetIndex();
    const capped = desktopNamesFromIndex();
    fs.rmSync(path.join(process.env.JEVIS_HOME, 'computer.json'));
    resetIndex();
    const ok = none.length === 0 && JSON.stringify(some) === JSON.stringify(['gezi', 'k0', 'k1', 'not.txt']) && capped.length === 30 && capped[0] === 'gezi';
    return { ok, note: `yokken ${JSON.stringify(none)} · ${JSON.stringify(some)} · 40+ → ${capped.length}` };
  });

  await check('Çalışanın bloğunda da (Steam penceresiz): "Öndeki uygulama Steam ama açık penceresi yok" ilk satır', async () => {
    const m = steamRig([W.finder]);
    m.sense.want('bar', 120000);
    await m.sense.tick();
    m.advance(500);
    const b = { asked: [], id: 'test', label: 'Test' };
    b.run = async ({ text }) => { b.asked.push(text); return { text: 'tamam', sessionId: 's' }; };
    await runCommand({ text: 'gezi klasörünü aç', fast: false, chat: false, source: 'bar', brainOverride: b, sense: m.sense });
    const asked = stripMarks(b.asked[0] || '');
    return { ok: asked.includes('[Ekranda şu an (0,5 sn önce okundu): Öndeki uygulama Steam ama açık penceresi yok; görünen: Finder — gezi'), note: asked.split('\n').slice(0, 4).join(' | ') };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Watch mode

  await check('İzleme, sabit hız: dakikada 120 → 0,5 sn\'de bir okuma (oyun da), dakikada 1 → 60 sn\'de bir; istenmese de çalışıyor', async () => {
    const m = rig();
    m.sense.setWatch({ on: true, perMinute: 120 });
    await m.sense.tick();
    const fast0 = m.reads;
    for (let i = 0; i < 10; i++) { m.advance(500); await m.sense.tick(); }
    const fast = m.reads - fast0;
    const tick120 = m.sense.tickEvery;
    // a full-screen game (no controls) follows the rate too
    m.front = { app: 'Oyun', bundleId: 'com.example.game', pid: 50, window: 'Bölüm 1' };
    m.window = { elements: [], texts: [] };
    m.advance(500);
    await m.sense.tick();
    const g0 = m.reads;
    for (let i = 0; i < 10; i++) { m.advance(500); await m.sense.tick(); }
    const game = m.reads - g0;
    const marked = m.sense.emptyApps.includes('com.example.game');
    // 1 a minute
    m.front = { app: 'Notlar', bundleId: 'com.apple.Notes', pid: 10, window: 'Notlar' };
    m.window = WINDOW;
    m.sense.setWatch({ on: true, perMinute: 1 });
    m.advance(1000);
    await m.sense.tick(); // the app changed: read at once
    const s0 = m.reads;
    let at50 = null;
    for (let i = 1; i <= 130; i++) { m.advance(1000); await m.sense.tick(); if (i === 50) at50 = m.sense.now(); }
    const slowReads = m.reads - s0;
    return {
      ok: fast === 10 && tick120 === 500 && game === 10 && marked && slowReads === 2 && m.sense.tickEvery === 1000 && at50?.full?.includes('[button] Kaydet') && m.sense.running,
      note: `120/dk: 5 sn'de ${fast} okuma (tık ${tick120} ms) · oyun 120/dk: ${game} okuma (boş: ${marked}) · 1/dk: 130 sn'de ${slowReads} okuma, 50. sn'de blok ${at50?.full ? 'var' : 'yok'}`
    };
  });

  await check('İzleme: okuma hızdan yavaşsa üst üste binmiyor, bir sonraki bitince başlıyor', async () => {
    const m = rig({ readMs: 80, readTimeoutMs: 1000 });
    m.sense.setWatch({ on: true, perMinute: 180 });
    await m.sense.tick();
    const r0 = m.reads;
    for (let i = 0; i < 5; i++) {
      const a = m.sense.tick();
      m.advance(400);
      const b = m.sense.tick();
      const c = m.sense.tick();
      await Promise.all([a, b, c]);
      m.advance(400);
    }
    await m.sense.settled();
    return { ok: m.sense.stats.maxConcurrent === 1 && m.reads - r0 === 5 && Math.abs(m.sense.tickEvery - 60000 / 180) < 1, note: `5 tur: ${m.reads - r0} okuma, aynı anda en çok ${m.sense.stats.maxConcurrent} · tık ${m.sense.tickEvery.toFixed(0)} ms` };
  });

  await check('Otomatik hız: iş/seslenme 120 → değişiklik 60 → 10 → 30 sn aynı ekran 5 → 2 dk 2; ekran değişince yeniden', async () => {
    const m = rig();
    m.sense.setWatch({ on: true, perMinute: 'auto' });
    await m.sense.tick();
    const steps = [];
    const note = label => { const r = m.sense.rate(); steps.push(`${label}: ${r.perMinute} (${r.why})`); return r.perMinute; };
    const changed = note('ilk okuma');
    m.sense.want('job', 30 * 60000);
    const job = note('iş');
    m.sense.release('job');
    m.advance(5000);
    const addressed = note('iş bitti, 5 sn');
    // ticks at the rate, the same window: quiet
    const walk = ms => { const end = m.clock() + ms; return (async () => { while (m.clock() < end) { m.advance(1000); await m.sense.tick(); } })(); };
    await walk(12000);
    const steady = note('17 sn');
    await walk(20000);
    const quiet = note('37 sn');
    await walk(100000);
    const veryQuiet = note('2 dk+');
    m.sense.refresh();
    const said = note('seslenme');
    m.advance(16000);
    m.front = { ...m.front, window: 'Başka not' };
    await m.sense.tick();
    const change = note('pencere değişti');
    return { ok: changed === 60 && job === 120 && addressed === 120 && steady === 10 && quiet === 5 && veryQuiet === 2 && said === 120 && change === 60 && m.sense.stats.rate?.perMinute === 60, note: steps.join(' · ') };
  });

  await check('Görev hızlandırması: otomatikte her şeyin üstünde, sabit hızda sadece artırır; en çok 180 ve 10 dk; süresi bitince eski hız; izleme kapalıyken de o süre okur', async () => {
    const m = rig();
    m.sense.setWatch({ on: true, perMinute: 10 });
    const b1 = m.sense.boost(120, 5000);
    const lower = m.sense.boost(5, 5000);
    m.advance(6000);
    const after = m.sense.rate();
    m.sense.setWatch({ on: true, perMinute: 'auto' });
    m.sense.want('job', 30 * 60000);
    const autoBoost = m.sense.boost(30, 10000);
    const capped = m.sense.boost(500, 60 * 60000);
    m.advance(10 * 60000 + 1);
    const expired = m.sense.rate();
    // watch off: the boost alone reads at its rate for its time, then the usual rules
    const off = rig();
    off.sense.boost(60, 3000);
    await off.sense.tick();
    const r0 = off.reads;
    for (let i = 0; i < 2; i++) { off.advance(1000); await off.sense.tick(); }
    const boostedReads = off.reads - r0;
    off.advance(2000);
    const offRate = off.sense.rate();
    const ok = b1.perMinute === 120 && b1.why === 'boost' && lower.perMinute === 10 && lower.why === 'setting' && after.perMinute === 10
      && autoBoost.perMinute === 30 && autoBoost.why === 'boost' && capped.perMinute === 180 && expired.perMinute === 120 && expired.why === 'job'
      && boostedReads === 2 && offRate.perMinute === null && !offRate.on;
    return { ok, note: `10/dk + 120: ${b1.perMinute} · + 5: ${lower.perMinute} (${lower.why}) · 6 sn sonra ${after.perMinute} · oto + 30: ${autoBoost.perMinute} · 500/1 sa → ${capped.perMinute}, 10 dk sonra ${expired.perMinute} (${expired.why}) · kapalıyken 60/dk: 2 sn'de ${boostedReads} okuma, sonra ${offRate.why}` };
  });

  await check('Handry\'nin kendi çubuğu öndeyken: arkadaki uygulama ekran sayılıyor, checkedMs taze, okuma onun pid\'iyle', async () => {
    const m = rig();
    m.sense.want('bar', 10 * 60000);
    await m.sense.tick(); // Notlar (pid 10)
    m.front = { app: 'Handry', bundleId: 'studio.purpfox.foxie', pid: 99, window: '' };
    m.byPid[10] = { app: 'Notlar', bundleId: 'com.apple.Notes', window: 'Notlar 2' };
    m.advance(3000);
    const r1 = await m.sense.tick();
    const s1 = m.sense.now();
    m.advance(6000); // 9 s after the read: due (8 s rule)
    const r2 = await m.sense.tick();
    const s2 = m.sense.now();
    const lastArgs = m.readArgs.at(-1);
    // watch mode too: at its rate, by pid
    m.sense.setWatch({ on: true, perMinute: 120 });
    const before = m.reads;
    for (let i = 0; i < 4; i++) { m.advance(500); await m.sense.tick(); }
    const ok = r1.read === false && s1.full.startsWith('Notlar — "Notlar"') && s1.checkedMs === 0 && r2.read && lastArgs.app === 10 && s2.full.startsWith('Notlar — "Notlar 2"') && s2.checkedMs === 0 && m.reads - before === 4 && m.readArgs.at(-1).app === 10;
    return { ok, note: `3 sn: ${JSON.stringify(r1)}, blok "${s1.full.split('\n')[0]}", checkedMs ${s1.checkedMs} · 9 sn: ${JSON.stringify(r2)} pid ${lastArgs.app}, "${s2.full.split('\n')[0]}" · izlemede 2 sn: ${m.reads - before} okuma` };
  });

  await check('İzleme kapanınca eski kurallar (8 sn), tutulan resim siliniyor', async () => {
    let cleared = 0;
    const m = rig({ clearCapture: () => { cleared++; } });
    m.sense.setWatch({ on: true, perMinute: 120 });
    await m.sense.tick();
    m.sense.setWatch({ on: false, perMinute: 120 });
    const running = m.sense.running;
    m.sense.want('bar', 60000);
    const r0 = m.reads;
    for (let i = 0; i < 16; i++) { m.advance(1000); await m.sense.tick(); }
    return { ok: cleared === 1 && m.reads - r0 === 2 && m.sense.rate().perMinute === null && m.sense.tickEvery === 1000 && running, note: `silme ${cleared} · 16 sn: ${m.reads - r0} okuma · tık ${m.sense.tickEvery} ms` };
  });

  const watchMode = await import('../core/watch.js');
  await check('Ayar dosyası (watch.json) ve hızın en yakın değere oturması', async () => {
    const def = watchMode.watchSetting();
    const a = watchMode.setWatch({ perMinute: 50 });
    const b = watchMode.setWatch({ on: true });
    const file = JSON.parse(fs.readFileSync(path.join(process.env.JEVIS_HOME, 'watch.json'), 'utf8'));
    const c = watchMode.setWatch({ perMinute: 'auto', on: false });
    const snaps = [[7, 5], [0, 'auto'], [1000, 180], [45, 60], [12, 10], ['auto', 'auto'], ['x', 'auto'], [90, 120]];
    const bad = snaps.filter(([v, w]) => watchMode.snapRate(v) !== w).map(([v]) => `${v}→${watchMode.snapRate(v)}`);
    fs.writeFileSync(path.join(process.env.JEVIS_HOME, 'watch.json'), '{broken');
    const broken = watchMode.watchSetting();
    fs.rmSync(path.join(process.env.JEVIS_HOME, 'watch.json'));
    return { ok: def.on === false && def.perMinute === 'auto' && a.on === false && a.perMinute === 60 && b.on && b.perMinute === 60 && file.on === true && file.perMinute === 60 && !c.on && c.perMinute === 'auto' && !bad.length && broken.on === false && broken.perMinute === 'auto' && watchMode.RATES.join() === '1,2,5,10,15,30,60,120,180', note: `dosyasız ${JSON.stringify(def)} · 50 → ${a.perMinute} · ${JSON.stringify(file)}${bad.length ? ` · yanlış: ${bad.join(', ')}` : ''}` };
  });

  const quick = await import('../core/quick.js');
  const router = await import('../core/router.js');
  await check('Sesle/yazıyla izleme cümleleri (aç, kapat, hız, oto); "şu videoyu izle", "ekranı kilitle" gibileri yakalanmıyor', async () => {
    const want = {
      'ekranı izle': { on: true }, 'ekranı izlemeye başla': { on: true }, 'izleme modunu aç': { on: true }, 'watch the screen': { on: true }, 'start watching': { on: true },
      'ekranı izlemeyi bırak': { on: false }, 'izlemeyi kapat': { on: false }, 'izleme modunu kapat': { on: false }, 'stop watching': { on: false },
      'dakikada 60 bak': { on: true, perMinute: 60 }, 'dakikada 60 kere bak': { on: true, perMinute: 60 }, 'izleme hızı 120': { on: true, perMinute: 120 },
      'saniyede bir bak': { on: true, perMinute: 60 }, 'saniyede iki kere bak': { on: true, perMinute: 120 }, 'look 30 times a minute': { on: true, perMinute: 30 },
      'izlemeyi otomatik yap': { on: true, perMinute: 'auto' }, 'oto izle': { on: true, perMinute: 'auto' }, 'izleme hızı oto': { on: true, perMinute: 'auto' }, 'watch rate auto': { on: true, perMinute: 'auto' }
    };
    const not = ['şu videoyu izle', 'bunu izle', 'film izleyelim', 'ekranı kilitle', 'ekran görüntüsü al', 'dizi izle', 'izle bakalım', 'youtube izle'];
    const bad = [];
    for (const [t, args] of Object.entries(want)) {
      const q = quick.quickStep(t);
      if (q?.route !== 'watch' || JSON.stringify(q.args) !== JSON.stringify(args)) bad.push(`${t} → ${JSON.stringify(q)}`);
    }
    for (const t of not) { const q = quick.quickStep(t); if (q?.route === 'watch') bad.push(`yakalandı: ${t}`); }
    if (!quick.CHAINABLE.has('watch')) bad.push('CHAINABLE');
    // through the fast path: the file changes, one short sentence
    const outs = [];
    for (const t of ['dakikada 30 bak', 'ekranı izle', 'izleme hızı oto', 'izlemeyi bırak']) {
      const r = await router.tryFast(t, () => {});
      outs.push({ t, handled: r.handled, text: r.text, setting: watchMode.watchSetting() });
    }
    const [a, b, c, d] = outs;
    if (!outs.every(o => o.handled && o.text && o.text.split(/[.!]\s/).length <= 2)) bad.push(`cevaplar: ${JSON.stringify(outs)}`);
    if (!(a.setting.on && a.setting.perMinute === 30 && b.setting.perMinute === 30 && /zaten/.test(b.text) && c.setting.perMinute === 'auto' && !d.setting.on)) bad.push(`ayar: ${JSON.stringify(outs.map(o => o.setting))}`);
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${Object.keys(want).length} cümle, ${not.length} yakalanmayan · ${outs.map(o => `"${o.text}"`).join(' ')}` };
  });

  const { TOOLS } = await import('../core/tools.js');
  await check('screen_watch: seconds ile geçici hızlandırma dosyası (en çok 180 ve 600 sn), ayar değişmez; seconds olmadan ayar', async () => {
    const tool = TOOLS.find(t => t.name === 'screen_watch');
    const before = watchMode.watchSetting();
    const r1 = await tool.run({ per_minute: 120, seconds: 30 });
    const b1 = watchMode.readBoost();
    await tool.run({ per_minute: 900, seconds: 99999 });
    const b2 = watchMode.readBoost();
    const same = JSON.stringify(watchMode.watchSetting()) === JSON.stringify(before);
    await tool.run({ per_minute: 'auto', seconds: 0 });
    const b3 = watchMode.readBoost();
    const r4 = await tool.run({ per_minute: 15 });
    const set = watchMode.watchSetting();
    await tool.run({ on: false });
    const off = watchMode.watchSetting();
    const left = Math.round((b1?.until - Date.now()) / 1000);
    const ok = b1?.perMinute === 120 && left >= 29 && left <= 30 && b2?.perMinute === 180 && b2.until - Date.now() <= 600000 && b2.until - Date.now() > 590000 && same && b3 === null
      && set.on && set.perMinute === 15 && !off.on && off.perMinute === 15 && /dakikada 120/.test(r1.content[0].text) && /İzleme açık/.test(r4.content[0].text) && tool.description.split('. ').length <= 3;
    return { ok, note: `${r1.content[0].text} · 900/99999 → ${b2?.perMinute}, ${Math.round((b2?.until - Date.now()) / 1000)} sn · ${r4.content[0].text} · kapalı: ${JSON.stringify(off)}` };
  });

  await check('Tutulan resim: izleme açıkken en çok dakikada 30, üst üste değil, sadece izlemede; desktop_screenshot 1,5 sn içinde ve aynı pencerede onu veriyor (tık eşlemesi aynı); kapanınca siliniyor', async () => {
    const shots = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const m = rig({
      capture: async f => { inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); await sleep(30); shots.push({ at: m.clock(), windowId: f.windowId }); inFlight--; },
      clearCapture: watchMode.clearLatest
    });
    m.front = { ...m.front, windowId: 7, bounds: { X: 100, Y: 50, Width: 1000, Height: 600 } };
    m.sense.boost(120, 5000);
    await m.sense.tick();
    const whileOff = shots.length; // a boost without watch mode: no pictures
    m.sense.boost(0, 0);
    m.sense.setWatch({ on: true, perMinute: 120 });
    for (let i = 0; i < 40; i++) { m.advance(500); await m.sense.tick(); } // 20 s
    const n = shots.length;
    const gaps = shots.slice(1).map((s, i) => s.at - shots[i].at);
    // the real writer with a stand-in for screencapture/sips (no real picture is taken)
    const exec = async (cmd, args) => {
      if (cmd === 'screencapture') fs.writeFileSync(args.at(-1), 'JPEGDATA');
      return { stdout: cmd === 'sips' && args[0] === '-g' ? 'pixelWidth: 1400\npixelHeight: 840\n' : '' };
    };
    const front = { app: 'Notlar', pid: 10, window: 'Notlar', windowId: 7, bounds: { X: 100, Y: 50, Width: 1000, Height: 600 } };
    const meta = await watchMode.captureLatest(front, { exec });
    const dir = path.join(process.env.JEVIS_HOME, 'shots');
    const reused = watchMode.reuseLatest(front, { dir });
    const { shotToScreen } = await import('../hands/desktop.js');
    const point = shotToScreen(700, 420);
    const otherWindow = watchMode.reuseLatest({ ...front, windowId: 8 }, { dir });
    const moved = watchMode.reuseLatest({ ...front, bounds: { ...front.bounds, X: 300 } }, { dir });
    const old = watchMode.reuseLatest(front, { dir, now: () => Date.now() + 2000 });
    const noWindow = await watchMode.captureLatest({ ...front, windowId: undefined }, { exec });
    m.sense.setWatch({ on: false });
    const gone = !fs.existsSync(watchMode.LATEST_JPG()) && !fs.existsSync(watchMode.LATEST_JSON());
    const ok = whileOff === 0 && n >= 9 && n <= 11 && gaps.every(g => g >= 2000) && maxInFlight === 1
      && meta?.image.w === 1400 && reused?.reused && fs.readFileSync(reused.path, 'utf8') === 'JPEGDATA' && reused.width === 1400 && point.x === 600 && point.y === 350
      && otherWindow === null && moved === null && old === null && noWindow === null && gone;
    return { ok, note: `kapalıyken ${whileOff} · 120/dk izlemede 20 sn: ${n} resim (aralar ≥ ${Math.min(...gaps)} ms, aynı anda en çok ${maxInFlight}) · yeniden: ${reused?.reused} ${reused?.width}×${reused?.height}, (700,420) → (${point.x},${point.y}) · başka pencere/taşınmış/eski: ${otherWindow}/${moved}/${old} · kapanınca silindi: ${gone}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  const brain = () => {
    const b = { asked: [], id: 'test', label: 'Test' };
    b.run = async ({ text }) => { b.asked.push(text); return { text: 'tamam', sessionId: 's' }; };
    return b;
  };

  await check('Çalışanın ilk mesajında ekran bloğu: çubuktan gelen işte var (adlarla, #id değil), telefon ve zamanlayıcı işinde yok', async () => {
    const m = rig();
    m.sense.want('bar', 120000);
    await m.sense.tick();
    m.advance(800);
    const asked = {};
    for (const source of ['bar', 'voice', 'phone', 'timer']) {
      const b = brain();
      await runCommand({ text: 'kaydet', fast: false, chat: false, source, brainOverride: b, sense: m.sense });
      asked[source] = stripMarks(b.asked[0] || '');
    }
    const bar = asked.bar;
    const ok = bar.includes('[Ekranda şu an (0,8 sn önce okundu): Notlar — "Notlar"') && bar.includes('[button] Kaydet') && bar.includes('#id değil') && !/#d\d/.test(bar) && !bar.includes('hunter2')
      && asked.voice.includes('[button] Kaydet') && !asked.phone.includes('Ekranda şu an') && !asked.timer.includes('Ekranda şu an') && asked.phone.startsWith('kaydet');
    return { ok, note: bar.split('\n').slice(0, 6).join('\n') };
  });

  await check('Okuma 5 sn\'den eskiyse iş başlarken yenisi okunuyor (kısa bekleme); duran duyu hiç okumuyor, blok yok', async () => {
    const m = rig();
    m.sense.want('bar', 120000);
    await m.sense.tick();
    m.advance(6000);
    m.window = { elements: [{ role: 'Button', name: 'Gönder' }], texts: [] };
    const b = brain();
    const t0 = Date.now();
    await runCommand({ text: 'gönder', fast: false, chat: false, source: 'bar', brainOverride: b, sense: m.sense });
    const waited = Date.now() - t0;
    const refreshed = b.asked[0].includes('[button] Gönder') && b.asked[0].includes('(0,0 sn önce okundu)') && m.reads === 2;
    const idle = rig();
    const b2 = brain();
    await runCommand({ text: 'gönder', fast: false, chat: false, source: 'bar', brainOverride: b2, sense: idle.sense });
    return { ok: refreshed && idle.reads === 0 && idle.fronts === 0 && !b2.asked[0].includes('Ekranda şu an'), note: `yenilendi: ${refreshed} (${waited} ms) · durgun duyu: ${idle.fronts} ön, ${idle.reads} okuma` };
  });

  await check('Blok İngilizcede de adlarla; boş durumda blok yok', async () => {
    const s = { full: 'Notes — "Notes"\n[button] Save', lines: ['[button] Save'], ageMs: 1234 };
    process.env.JEVIS_LANG = 'en';
    const en = stripMarks(screenBlock(s));
    process.env.JEVIS_LANG = 'tr';
    const tr = stripMarks(screenBlock(s));
    return { ok: en.startsWith('[On screen now (read 1.2 s ago): Notes') && en.includes('not #ids') && tr.startsWith('[Ekranda şu an (1,2 sn önce okundu)') && screenBlock({ full: 'X', lines: [], ageMs: 0 }) === '' && screenBlock(null) === '', note: en.split('\n')[0] };
  });

  await check('Çalışanın bloğunda izleme hızı satırı (izleme açıkken)', async () => {
    const m = rig();
    m.sense.setWatch({ on: true, perMinute: 60 });
    await m.sense.tick();
    const fixed = screenBlock(m.sense.now());
    m.sense.setWatch({ on: true, perMinute: 'auto' });
    const auto = screenBlock(m.sense.now());
    m.sense.setWatch({ on: false });
    m.sense.want('bar', 60000);
    const off = screenBlock(m.sense.now());
    return { ok: fixed.includes('(izleme açık: dakikada 60)]') && /\(izleme açık: otomatik, şu an dakikada \d+\)\]$/.test(auto) && !off.includes('izleme açık') && off.includes('[button] Kaydet'), note: `${fixed.split('\n').at(-1)} · ${auto.split('\n').at(-1)}` };
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
