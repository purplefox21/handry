// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Waiting for the screen to change (desktop_wait change: true) and a name by its sound, from the user's session of
// 17 December 2026: the model waited for the other chess player with desktop_wait "zzzz" (a text that never comes),
// 33 times, 112 s; "Bim IT tracker var ya ona tıkla" did not find "Beam Eye Tracker Demo" on Steam's list.
//   1. waitForChange with a fake helper drawing a made-up window: returns at the change, after it rests (settle),
//      watches only the region given (a ticking clock elsewhere is left out), nothing changing is an answer (ok, not
//      an error), no picture while a confirmation dialog is open (not at the start, not in the middle), a window that
//      closes, the region from the last screenshot's pixels, the tool's answer through callTool;
//   2. a name by its sound with a fake tree and seen text: one clear winner is clicked, two close ones are listed,
//      "Kaydet" never presses "Kaydetme";
//   3. the real helper (built into a temp folder; bin/jevis-ax is not touched): `sig` twice on whatever window is in
//      front and its streaming mode for a second: how long a picture takes and that an unchanged window gives the
//      same signature. Only pixels in memory; nothing is written, no image is printed.
// Nothing is clicked, typed or opened (the clicks of part 2 go to the fake helper).
// Usage: node tests/wait-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-wait-'));
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_TALKER = 'off';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TEST_CONFIRM = 'deny';
fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });

const desktop = await import('../hands/desktop.js');
const { ROOT, saveState } = await import('../core/config.js');
const { callTool } = await import('../core/tools.js');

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

// ---------------------------------------------------------------------------------------------------------------
// A made-up window: 64×64 grey pixels drawn as a function of time; `sig` crops the rect and averages into cells
// the way the helper does.

const WIN = { app: 'Chess', pid: 77, bundleId: 'com.example.chess', window: 'Satranç', windowId: 501, bounds: { X: 100, Y: 50, Width: 800, Height: 800 } };
const N = 64;
let scene = () => null; // (t ms since start) → [{ x0, y0, x1, y1, v }] patches in fractions, drawn over grey 40
let sceneStart = Date.now();
let sigCalls = 0;
let windowGoneAt = Infinity;
let lastRect = null;
const confirmFile = () => path.join(process.env.JEVIS_HOME, 'confirming.json');
let sigWhileDialog = 0;

function picture(t) {
  const px = new Array(N * N).fill(40);
  for (const p of scene(t) || []) {
    for (let y = Math.floor(p.y0 * N); y < Math.ceil(p.y1 * N); y++) for (let x = Math.floor(p.x0 * N); x < Math.ceil(p.x1 * N); x++) px[y * N + x] = p.v;
  }
  return px;
}
let pauseFileSeen = null;
function fakeSig(args) {
  // like the helper: no picture while the dialog file given with --pause-file is open
  const p = args.indexOf('--pause-file');
  pauseFileSeen = p >= 0 ? args[p + 1] : null;
  if (pauseFileSeen && fs.existsSync(pauseFileSeen)) {
    try { if (JSON.parse(fs.readFileSync(pauseFileSeen, 'utf8')).until > Date.now()) return { paused: true }; } catch {}
  }
  sigCalls++;
  if (fs.existsSync(confirmFile())) sigWhileDialog++;
  const t = Date.now() - sceneStart;
  if (t >= windowGoneAt) return { error: 'Pencere yakalanamadı: pencere ekranda değil', code: 'NO_WINDOW' };
  const i = args.indexOf('--rect');
  const [fx, fy, fw, fh] = i >= 0 ? args[i + 1].split(',').map(Number) : [0, 0, 1, 1];
  lastRect = [fx, fy, fw, fh];
  const gw = fw >= fh ? 32 : Math.max(2, Math.round(32 * fw / fh)), gh = fh >= fw ? 32 : Math.max(2, Math.round(32 * fh / fw));
  const px = picture(t);
  let cells = '';
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      // the average of the pixels under the cell
      let sum = 0, n = 0;
      const x0 = Math.floor((fx + (cx / gw) * fw) * N), x1 = Math.max(x0 + 1, Math.floor((fx + ((cx + 1) / gw) * fw) * N));
      const y0 = Math.floor((fy + (cy / gh) * fh) * N), y1 = Math.max(y0 + 1, Math.floor((fy + ((cy + 1) / gh) * fh) * N));
      for (let y = y0; y < y1 && y < N; y++) for (let x = x0; x < x1 && x < N; x++) { sum += px[y * N + x]; n++; }
      cells += Math.round(n ? sum / n : 40).toString(16).padStart(2, '0');
    }
  }
  return { windowId: WIN.windowId, bounds: WIN.bounds, gw, gh, cells, hash: String(cells.length), ms: 40 };
}
desktop.useFakeHelper(args => {
  if (args[0] === 'trusted') return { trusted: true, screenRecording: true };
  if (args[0] === 'frontmost') return { ...WIN };
  if (args[0] === 'apps') return [{ name: WIN.app, pid: WIN.pid, bundleId: WIN.bundleId }];
  if (args[0] === 'sig') return fakeSig(args);
  return { ok: true };
});
const start = (fn, { gone = Infinity } = {}) => { scene = fn; sceneStart = Date.now(); sigCalls = 0; windowGoneAt = gone; lastRect = null; sigWhileDialog = 0; };
const POLL = 60;

// a piece that slides from one square to another between 600 and 900 ms, then rests
const PIECE = t => (t < 600 ? [{ x0: 0.25, y0: 0.5, x1: 0.375, y1: 0.625, v: 220 }]
  : t < 900 ? [{ x0: 0.25 + ((t - 600) / 300) * 0.25, y0: 0.5, x1: 0.375 + ((t - 600) / 300) * 0.25, y1: 0.625, v: 220 }]
    : [{ x0: 0.5, y0: 0.5, x1: 0.625, y1: 0.625, v: 220 }]);
// a clock in the top right corner that changes every 250 ms
const CLOCK = t => [{ x0: 0.85, y0: 0.02, x1: 0.98, y1: 0.08, v: 60 + (Math.floor(t / 250) % 2) * 120 }];

await check('1. Görüntü değişince döner, hareket bitince (settle) — kayan taş 600–900 ms', async () => {
  start(PIECE);
  const r = await desktop.waitForChange({ seconds: 5, settleMs: 200, pollMs: POLL });
  const ok = r.changed && r.settled && r.changedAt >= 550 && r.changedAt <= 800 && r.waited >= 900 + 150 && r.waited <= 1600 && r.box && r.box.y >= 50 + 380 && r.box.y <= 50 + 420;
  return { ok, note: `değişti ${r.changedAt} ms, döndü ${r.waited} ms, kutu ${JSON.stringify(r.box)} · ${desktop.formatOutcome(r).split('\n')[0]}` };
});

await check('1. Bölge: köşedeki saat her 250 ms değişse de tahtayı izleyen bekleme taş oynayınca döner; bölgesiz bekleme saatle hemen döner', async () => {
  start(t => [...CLOCK(t), ...PIECE(t)]);
  const whole = await desktop.waitForChange({ seconds: 3, settleMs: 0, pollMs: POLL });
  start(t => [...CLOCK(t), ...PIECE(t)]);
  saveState({ shot: { at: Date.now(), app: WIN.app, pid: WIN.pid, windowId: WIN.windowId, area: { x: 100, y: 50, w: 800, h: 800 }, image: { w: 1600, h: 1600 } } });
  const board = await desktop.waitForChange({ seconds: 3, settleMs: 150, pollMs: POLL, region: { x: 0, y: 400, w: 1600, h: 1200 } });
  const rectOk = lastRect && Math.abs(lastRect[1] - 0.25) < 0.001 && Math.abs(lastRect[3] - 0.75) < 0.001;
  const ok = whole.changed && whole.changedAt < 450 && board.changed && board.changedAt >= 550 && rectOk && board.region && board.box?.shot && board.box.shot.y >= 760 && board.box.shot.y <= 840;
  return { ok, note: `bölgesiz ${whole.changedAt} ms · tahta ${board.changedAt} ms (bölge ${lastRect?.map(v => v.toFixed(3))}) · son görüntüde kutu ${JSON.stringify(board.box?.shot)}` };
});

await check('1. Hiçbir şey değişmezse hata değil: changed false, "değişmedi … hata değil"; araçtan isError yok', async () => {
  start(() => []);
  const r = await desktop.waitForChange({ seconds: 1, pollMs: POLL });
  start(() => []);
  const tool = await callTool('desktop_wait', { change: true, seconds: 1 });
  const text = tool.content?.[0]?.text || '';
  const ok = r.changed === false && r.waited >= 1000 && r.waited < 1500 && !tool.isError && /değişmedi/.test(text) && /hata değil/.test(text);
  return { ok, note: `${r.waited} ms · ${text.replace(/\n/g, ' | ')}` };
});

await check('1. Araçtan: değişince "Pencerenin görüntüsü değişti (… sn sonra …)"; yazısız ve change\'siz çağrı açık bir hata', async () => {
  start(PIECE);
  const tool = await callTool('desktop_wait', { change: true, seconds: 3, settle_ms: 100 });
  const bad = await callTool('desktop_wait', {});
  const text = tool.content?.[0]?.text || '';
  return { ok: !tool.isError && /Pencerenin görüntüsü değişti \(0,\d|Pencerenin görüntüsü değişti \(\d/.test(text) && bad.isError && /change: true/.test(bad.content?.[0]?.text || ''), note: `${text.replace(/\n/g, ' | ')} · boş: ${bad.content?.[0]?.text}` };
});

await check('1. Bekleme başlarken görüntü hâlâ hareket ediyorsa (kendi hamlemiz) durunca başlar ve bunu söyler', async () => {
  // moving for the first 400 ms, then still; a real change at 1200 ms
  start(t => (t < 400 ? [{ x0: (t / 400) * 0.5, y0: 0, x1: (t / 400) * 0.5 + 0.1, y1: 0.1, v: 200 }] : t < 1200 ? [{ x0: 0.5, y0: 0, x1: 0.6, y1: 0.1, v: 200 }] : [{ x0: 0.5, y0: 0, x1: 0.6, y1: 0.1, v: 200 }, { x0: 0.1, y0: 0.8, x1: 0.2, y1: 0.9, v: 250 }]));
  const r = await desktop.waitForChange({ seconds: 4, settleMs: 100, pollMs: POLL });
  const text = desktop.formatOutcome(r);
  return { ok: r.changed && r.moving > 0 && r.changedAt >= 1100 && /hâlâ değişiyordu/.test(text), note: `başta hareket ${r.moving} ms, değişti ${r.changedAt} ms · ${text.replace(/\n/g, ' | ')}` };
});

await check('1. Onay penceresi açıkken görüntü alınmaz: başta WAIT_USER; ortada açılırsa kapanana dek hiç alınmaz, sonra değişim bulunur', async () => {
  fs.writeFileSync(confirmFile(), JSON.stringify({ pid: process.pid, until: Date.now() + 60_000 }));
  start(PIECE);
  let first = null;
  try { await desktop.waitForChange({ seconds: 1, pollMs: POLL }); } catch (err) { first = err; }
  const callsAtStart = sigCalls;
  fs.rmSync(confirmFile(), { force: true });
  // opened at 300 ms, closed at 1200 ms; the piece moves 600–900 ms (while it is open)
  start(PIECE);
  const opener = sleep(300).then(() => fs.writeFileSync(confirmFile(), JSON.stringify({ pid: process.pid, until: Date.now() + 60_000 })));
  const closer = sleep(1200).then(() => fs.rmSync(confirmFile(), { force: true }));
  const r = await desktop.waitForChange({ seconds: 4, settleMs: 100, pollMs: POLL });
  await opener; await closer;
  const ok = first?.code === 'WAIT_USER' && callsAtStart === 0 && sigWhileDialog === 0 && pauseFileSeen === confirmFile() && r.changed && r.changedAt >= 1150;
  return { ok, note: `başta: ${first?.code} (${callsAtStart} görüntü) · açıkken alınan ${sigWhileDialog} · yardımcıya verilen dosya ${pauseFileSeen === confirmFile() ? 'doğru' : pauseFileSeen} · değişim ${r.changedAt} ms` };
});

await check('1. Pencere kapanırsa değişim sayılır ("Pencere kapandı ya da ekrandan gitti")', async () => {
  start(() => [], { gone: 400 });
  const r = await desktop.waitForChange({ seconds: 3, pollMs: POLL });
  return { ok: r.changed && r.windowGone && r.waited < 800 && /Pencere kapandı/.test(desktop.formatOutcome(r)), note: `${r.waited} ms · ${desktop.formatOutcome(r).split('\n')[0]}` };
});

await check('1. Bölge son ekran görüntüsünün başka bir penceresinden verilirse açık bir hata (STALE)', async () => {
  saveState({ shot: { at: Date.now(), app: 'Safari', pid: 5, windowId: 999, area: { x: 0, y: 0, w: 800, h: 600 }, image: { w: 1600, h: 1200 } } });
  start(() => []);
  let err = null;
  try { await desktop.waitForChange({ seconds: 1, pollMs: POLL, region: { x: 0, y: 0, w: 100, h: 100 } }); } catch (e) { err = e; }
  return { ok: err?.code === 'STALE' && sigCalls === 0, note: `${err?.code}: ${err?.message}` };
});

// ---------------------------------------------------------------------------------------------------------------
// 2. A name by its sound

const STEAM = { app: 'Steam', pid: 3, bundleId: 'com.valvesoftware.steam', window: 'Steam', windowId: 42, bounds: { X: 0, Y: 0, Width: 1200, Height: 800 } };
let steamWindow = 42;
function steamHelper({ tree = [], seen = [] } = {}) {
  const calls = [];
  // a window of its own each time: the seen text of a window is kept for a second (hands/desktop.js › seeText)
  const front = { ...STEAM, windowId: ++steamWindow };
  desktop.useFakeHelper(args => {
    calls.push(args);
    switch (args[0]) {
      case 'trusted': return { trusted: true, screenRecording: true };
      case 'frontmost': return { ...front };
      case 'apps': return [{ name: 'Steam', pid: 3, bundleId: STEAM.bundleId }];
      case 'tree': return { app: 'Steam', pid: 3, bundleId: STEAM.bundleId, window: 'Steam', elements: args.includes('--only-menus') ? [{ role: 'MenuItem', name: 'Steam', path: 'm.0' }, { role: 'MenuItem', name: 'Görünüm', path: 'm.1' }] : tree, texts: [], windowElements: tree.length, started: 1 };
      case 'ocr': return { ...front, hash: `h${front.windowId}`, ms: { capture: 10, recognize: 30 }, items: seen };
      case 'hit': return { found: true, role: 'AXGroup', name: '' };
      default: return { ok: true };
    }
  });
  return calls;
}
const row = (text, y) => ({ text, x: 40, y, w: 300, h: 20, confidence: 0.95 });
const LIST = [row('MAĞAZA KÜTÜPHANE TOPLULUK', 10), row('Counter-Strike 2', 120), row('Dota 2', 150), row('Beam Eye Tracker Demo', 180), row('Hepsini gör', 210)];

await check('2. "Bim IT tracker" adıyla bulunmuyor; sesçe tek açık aday "Beam Eye Tracker Demo" ortasına tıklanır (görülen yazı)', async () => {
  const calls = steamHelper({ seen: LIST });
  const r = await desktop.click('Bim IT tracker');
  const click = calls.find(a => a[0] === 'click');
  const text = desktop.formatOutcome(r);
  return { ok: r.element?.name === 'Beam Eye Tracker Demo' && click && Number(click[1]) === 190 && Number(click[2]) === 190 && /sesçe en yakın ad "Beam Eye Tracker Demo"/.test(text), note: `${JSON.stringify(click)} · ${text.split('\n').slice(0, 2).join(' | ')}` };
});

await check('2. Düğme listesi olan pencerede de: [button] "Beam Eye Tracker Demo" basılır', async () => {
  const tree = [{ role: 'AXButton', name: 'Mağaza', path: 'w.0', x: 0, y: 0, w: 80, h: 20 }, { role: 'AXButton', name: 'Kütüphane', path: 'w.1', x: 90, y: 0, w: 80, h: 20 },
    { role: 'AXButton', name: 'Topluluk', path: 'w.2', x: 180, y: 0, w: 80, h: 20 }, { role: 'AXButton', name: 'Beam Eye Tracker Demo', path: 'w.3', x: 0, y: 100, w: 200, h: 20 }];
  const calls = steamHelper({ tree });
  const r = await desktop.click('Bim IT tracker');
  const press = calls.find(a => a[0] === 'press');
  return { ok: r.element?.name === 'Beam Eye Tracker Demo' && press?.[1] === 'w.3', note: `${JSON.stringify(press)} · ${r.element?.name}` };
});

await check('2. İki yakın aday ("… Demo" ve "… Pro"): tahmin yok, ikisi #id ile listelenir, tıklanmaz', async () => {
  const calls = steamHelper({ seen: [...LIST, row('Beam Eye Tracker Pro', 240)] });
  let err = null;
  try { await desktop.click('Bim IT tracker'); } catch (e) { err = e; }
  const names = (err?.alternatives || []).map(a => a.label).join(' / ');
  return { ok: err?.code === 'LOW_CONFIDENCE' && /Demo/.test(names) && /Pro/.test(names) && !calls.some(a => a[0] === 'click' || a[0] === 'press'), note: `${err?.code}: ${names}` };
});

await check('2. "Kaydet" ekranda yokken "Kaydetme"ye, "Sil" "Silgi"ye basılmaz', async () => {
  const out = [];
  for (const [said, name] of [['Kaydet', 'Kaydetme'], ['Sil', 'Silgi']]) {
    const calls = steamHelper({ tree: [{ role: 'AXButton', name, path: 'w.0', x: 0, y: 0, w: 80, h: 20 }, { role: 'AXButton', name: 'İptal', path: 'w.1', x: 90, y: 0, w: 80, h: 20 }, { role: 'AXButton', name: 'Yardım', path: 'w.2', x: 180, y: 0, w: 80, h: 20 }] });
    let err = null;
    try { await desktop.click(said); } catch (e) { err = e; }
    out.push({ said, code: err?.code, pressed: calls.some(a => a[0] === 'press' || a[0] === 'click') });
  }
  return { ok: out.every(o => o.code && !o.pressed), note: out.map(o => `${o.said}: ${o.code}${o.pressed ? ' BASILDI' : ''}`).join(' · ') };
});

await check('2. Eşikler: tek açık kazanan ≥ 0,85 ve en az 0,08 önde; kısa ya da biri ötekinin başı olan kelimeler 0', async () => {
  const s = (a, b) => desktop.alikeScore(a, b);
  const fits = [['Bim IT tracker', 'Beam Eye Tracker'], ['kaunter strayk', 'Counter-Strike'], ['kütüpane', 'Kütüphane']];
  const zero = [['Kaydet', 'Kaydetme'], ['Sil', 'Silgi'], ['Oyna', 'Oynat'], ['Ara', 'Araba'], ['Yayınla', 'Yayınlama'], ['Kart', 'Kartal']];
  const bad = [...fits.filter(([a, b]) => s(a, b) < desktop.ALIKE_MIN).map(([a, b]) => `${a}↔${b} ${s(a, b)}`), ...zero.filter(([a, b]) => s(a, b) !== 0).map(([a, b]) => `sıfır olmalı ${a}↔${b} ${s(a, b)}`)];
  const far = desktop.pickAlike('Kaydet', [{ name: 'Kayıt' }, { name: 'Kapat' }]);
  if (far?.hit) bad.push(`Kaydet → ${far.hit.item.name}`);
  return { ok: !bad.length, note: bad.join(' · ') || fits.map(([a, b]) => `${a}↔${b} ${s(a, b)}`).join(' · ') };
});

// ---------------------------------------------------------------------------------------------------------------
// 3. The real helper's signature (read-only: pixels in memory, nothing written or printed)

desktop.useFakeHelper(null);
const helper = path.join(root, 'jevis-ax');
await check('3. Gerçek yardımcı: "sig" önteki pencerede iki kez (aynı imza, süre) ve akış kipinde bir saniye (resim başına süre)', async () => {
  execFileSync('swiftc', ['-O', '-o', helper, path.join(ROOT, 'hands', 'ax-helper', 'main.swift')], { stdio: 'pipe' });
  const run = args => {
    const t0 = process.hrtime.bigint();
    let out;
    try { out = JSON.parse(execFileSync(helper, args, { encoding: 'utf8', maxBuffer: 4 << 20 })); } catch (err) { try { out = JSON.parse(err.stdout); } catch { out = { error: err.message }; } }
    return { ...out, wall: Number(process.hrtime.bigint() - t0) / 1e6 };
  };
  run(['trusted']); // the first start of a new binary is slow
  const a = run(['sig']);
  if (a.error) return { ok: /yakalanamadı|okunacak bir pencere yok|macOS 14/.test(a.error), note: `atlandı: ${a.code} ${a.error} (Ekran Kaydı izni ya da önde pencere yok)` };
  const b = run(['sig', '--window', String(a.windowId)]);
  // the streaming mode: one line a picture
  const lines = await new Promise(resolve => {
    const child = spawn(helper, ['sig', '--window', String(a.windowId), '--every', '150', '--for', '1200']);
    let buf = '';
    child.stdout.on('data', c => { buf += c; });
    child.on('exit', () => resolve(buf.trim().split('\n').filter(Boolean).map(l => JSON.parse(l))));
  });
  // with a dialog file that is open (this process's pid): no picture, paused lines only
  const pauseFile = path.join(root, 'confirming.json');
  fs.writeFileSync(pauseFile, JSON.stringify({ pid: process.pid, until: Date.now() + 60_000 }));
  const paused = await new Promise(resolve => {
    const child = spawn(helper, ['sig', '--window', String(a.windowId), '--every', '100', '--for', '500', '--pause-file', pauseFile]);
    let buf = '';
    child.stdout.on('data', c => { buf += c; });
    child.on('exit', () => resolve(buf.trim().split('\n').filter(Boolean).map(l => JSON.parse(l))));
  });
  const single = run(['sig', '--window', String(a.windowId), '--pause-file', pauseFile]);
  fs.rmSync(pauseFile, { force: true });
  const pausedOk = paused.length >= 3 && paused.every(l => l.paused === true && !l.cells) && single.code === 'WAIT_USER';
  const ms = lines.map(l => l.ms).filter(Number.isFinite);
  const median = ms.sort((x, y) => x - y)[Math.floor(ms.length / 2)];
  const hashes = new Set(lines.map(l => l.hash));
  const shape = Number.isInteger(a.gw) && Number.isInteger(a.gh) && a.cells.length === a.gw * a.gh * 2 && a.gw <= 32 && a.gh <= 32;
  // a window that is moving (a video, a typing user) changes its hash; said, not failed
  const same = a.hash === b.hash;
  return { ok: shape && pausedOk && lines.length >= 5 && median < 100, note: `onay dosyası açıkken: ${paused.length} satır, hepsi "paused" ${pausedOk ? 'evet' : 'HAYIR'} · önde ${a.app} · ${a.gw}×${a.gh} hücre · tek çağrı ${a.ms} ms (süreç ${a.wall.toFixed(0)} ms), --window ile ${b.ms} ms (süreç ${b.wall.toFixed(0)} ms) · iki imza ${same ? 'aynı' : 'farklı (pencere o arada değişti)'} · akış: ${lines.length} resim, resim başına ortanca ${median} ms (${ms.join(', ')}), ${hashes.size} farklı imza` };
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
