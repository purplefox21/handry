// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Background mode ("Ben çalışırken arkada çalış": core/background.js) without touching the real screen:
//   - Node with a stand-in helper (two apps: Notlar in front, the target behind): the setting; mode off keeps today's argument
//     lists; mode on, in the front app (no app named, the user's own command, front: true, handry_do, recipes) the same steps
//     without the user's mouse: no real click, wheel at a point, drag or glide goes out unless the user lent it on the card
//     (once per app), and then it goes back; behind, only
//     `behind …` goes out (never activate, press, click, type, key, scroll); the ways and the memory of what works; NEEDS_FRONT
//     instead of a silent fallback; what changed is read from the target; the questions (risk, mail and chat, terminal) and
//     the target window compared after them; the user going into the target app; the user's touch elsewhere; the open approval
//     card; show-only mode; the emergency stop; the second pointer's signal; `open -g`; the probe;
//   - the helper itself (built to a throwaway folder, `--simulate` only): every event goes to the one process, marked and with
//     the window number; stopping between the chunks (STOP, SIGTERM, card, target in front, focus moved), keys let go there;
//   - the browser: a headless Chrome with its own profile: nothing calls bringToFront, new tabs stay in the background;
//   - the setting's route and row by their source.
// Throwaway Handry home; no key, mouse or scroll event, no app opened or activated, no picture, no sound, no server.
// Usage: node tests/background-e2e.mjs [--no-swift] [--no-chrome]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-behind-'));
const HOME = path.join(root, 'jevis');
const ASKED = path.join(root, 'asked.log');
Object.assign(process.env, { JEVIS_HOME: HOME, JEVIS_JEV: 'off', JEVIS_LANG: 'tr', JEVIS_TALKER: 'off', JEVIS_TEST_CONFIRM: 'allow', JEVIS_TEST_CONFIRM_LOG: ASKED, JEVIS_CALLER: 'Test · arka plan', JEVIS_CODEX_BIN: '', JEVIS_AGY_BIN: '' });
delete process.env.JEVIS_BACKGROUND;
delete process.env.JEVIS_YIELD;
const PORT = 9700 + (process.pid % 200);
fs.mkdirSync(HOME, { recursive: true });
fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ browser: { cdpPort: PORT, profileDir: path.join(root, 'chrome') } }));

let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false, note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 5).join('\n            ')}` : ''}`);
}
const file = name => path.join(HOME, name);
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const desktop = await import('../hands/desktop.js');
const bg = await import('../core/background.js');
const { callTool, TOOLS, backgroundNote } = await import('../core/tools.js');
const { saveState } = await import('../core/config.js');
const { direct } = await import('../guard/direct.js');
const { markTurn } = await import('../core/brake.js');

// ---------------------------------------------------------------------------------------------------------------
// The stand-in Mac

const APPS = {
  100: { app: 'Notlar', bundleId: 'com.apple.Notes', window: 'Günlük', windowId: 11, bounds: { X: 0, Y: 0, Width: 700, Height: 800 } },
  200: { app: 'TextEdit', bundleId: 'com.apple.TextEdit', window: 'Mektup', windowId: 22, bounds: { X: 800, Y: 100, Width: 600, Height: 500 } },
  300: { app: 'Slack', bundleId: 'com.tinyspeck.slackmacgap', window: 'genel', windowId: 33, bounds: { X: 800, Y: 100, Width: 600, Height: 500 } },
  400: { app: 'Terminal', bundleId: 'com.apple.Terminal', window: 'zsh', windowId: 44, bounds: { X: 800, Y: 100, Width: 600, Height: 500 } }
};
let S; // what the stand-in shows and answers
function reset(more = {}) {
  S = {
    front: 100, version: '1.0', windows: {}, calls: [], ticks: 0, changes: true, hit: { found: true, role: 'Button', name: 'Ekle' }, focused: { found: true, role: 'TextArea', name: 'Mesaj' },
    behind: null, afterAsk: null, asked: fs.existsSync(ASKED) ? fs.statSync(ASKED).size : 0,
    elements: [
      { role: 'Button', name: 'Ekle', path: 'w.0', x: 820, y: 140, w: 60, h: 20 },
      { role: 'Button', name: 'Gönder', path: 'w.1', x: 900, y: 140, w: 60, h: 20 },
      { role: 'TextField', name: 'Konu', path: 'w.2', x: 820, y: 200, w: 300, h: 24, value: '' }
    ], ...more
  };
  for (const f of ['background-apps.json', 'mouse.json', 'input.json', 'yield.json', 'yield-ack.json', 'confirming.json', 'STOP', 'show-only.json']) fs.rmSync(file(f), { force: true });
  bg.forgetBehind();
  process.env.JEVIS_TEST_CONFIRM = 'allow';
  bg.setBackgroundMode('on');
}
const info = pid => ({ pid: Number(pid), ...APPS[pid], ...(S.windows[pid] || {}) });
const fail = (code, extra = {}) => { throw desktop._helperError({ code, ...extra }) || Object.assign(new Error(code), { code }); };
desktop.useFakeHelper(args => {
  const a = args.map(String);
  const pid = a.includes('--pid') ? a[a.indexOf('--pid') + 1] : null;
  S.calls.push(a);
  if (S.afterAsk && fs.existsSync(ASKED) && fs.statSync(ASKED).size > S.asked) { const f = S.afterAsk; S.afterAsk = null; f(); }
  switch (a[0]) {
    case 'trusted': return { trusted: true, screenRecording: true };
    case 'apps': return { apps: Object.entries(APPS).map(([p, x]) => ({ name: x.app, pid: Number(p), bundleId: x.bundleId, active: Number(p) === S.front })) };
    case 'frontmost': return { ...info(pid || S.front), ...(a.includes('--behind') ? { version: S.version } : {}) };
    case 'tree': {
      const p = pid || S.front;
      return { ...info(p), windowElements: S.elements.length, texts: ['Metin', ...(S.changes ? [`durum ${S.ticks}`] : [])], elements: S.elements.map(e => ({ ...e })) };
    }
    case 'behind': S.ticks++; return S.behind ? S.behind(a) : { ok: true, way: a.includes('--no-ax') || a[1] === 'key' ? 'event' : 'ax', method: 'AXPress', x: 850, y: 150 };
    case 'hit': case 'hitin': return S.hit;
    case 'focused': return S.focused;
    case 'activate': S.front = Number(pid); return { ok: true };
    case 'press': case 'setvalue': case 'type': case 'key': case 'click': case 'scroll': S.ticks++; return { ok: true, method: 'AXPress' };
    case 'windows': return { app: APPS[pid].app, pid: Number(pid), windows: [{ index: 1, title: APPS[pid].window, x: 0, y: 0, w: 10, h: 10 }] };
    case 'cursor': return S.cursor || { x: 5, y: 5 };
    case 'menubar': return { menus: [] };
    default: return { ok: true };
  }
});
const opened = [];
desktop.useFakeOpen(args => { opened.push(args); return { stdout: '' }; });
const pictures = [];
desktop.useFakeCapture((cmd, args) => {
  pictures.push([cmd, ...args]);
  if (cmd === 'screencapture') fs.writeFileSync(args.at(-1), 'x');
  return { stdout: 'pixelWidth: 600\npixelHeight: 500\n' };
});
desktop.lookAfterActions(true);

const words = r => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
/** The commands that act, as they went to the helper. */
const ACTS = new Set(['behind', 'press', 'pressat', 'click', 'type', 'key', 'setvalue', 'scroll', 'drag', 'glide', 'activate', 'raise', 'focus']);
const acts = () => S.calls.filter(a => ACTS.has(a[0]));
const show = list => list.map(a => a.join(' ')).join(' | ');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const onlyBehind = () => acts().length > 0 && acts().every(a => a[0] === 'behind');
const shot = pid => saveState({ shot: { at: Date.now(), app: APPS[pid].app, pid, windowId: APPS[pid].windowId, area: { x: 800, y: 100, w: 600, h: 500 }, image: { w: 600, h: 500 } } });

try {
  // --- the setting ------------------------------------------------------------------------------------------------
  await check('Ayar: varsayılan kapalı; dosya, ortam değişkeni ve yanlış değer', () => {
    fs.rmSync(file('background.json'), { force: true });
    const first = bg.backgroundMode();
    bg.setBackgroundMode('on');
    const on = bg.backgroundMode(), stored = json(file('background.json'));
    process.env.JEVIS_BACKGROUND = 'off';
    const env = bg.backgroundMode();
    delete process.env.JEVIS_BACKGROUND;
    let bad = false;
    try { bg.setBackgroundMode('maybe'); } catch { bad = true; }
    const config = json(path.join(ROOT, 'handry.config.json')).background;
    return { ok: first === 'off' && on === 'on' && same(stored, { mode: 'on' }) && env === 'off' && bad && config.mode === 'off', note: `${first} → ${on} · JEVIS_BACKGROUND=off → ${env}` };
  });

  // --- today's way stays today's way ------------------------------------------------------------------------------
  const TODAY = [
    ['desktop_click', { target: 'Ekle', app: 'TextEdit' }, [['press', 'w.0', '--pid', '200', '--expect', 'Ekle']]],
    ['desktop_type', { target: 'Konu', text: 'merhaba', app: 'TextEdit' }, [['setvalue', 'w.2', 'merhaba', '--pid', '200']]],
    ['desktop_type', { text: 'merhaba', app: 'TextEdit' }, [['activate', '--pid', '200'], ['type', 'merhaba']]],
    ['desktop_key', { keys: 'cmd+b', app: 'TextEdit' }, [['activate', '--pid', '200'], ['key', 'cmd+b']]],
    ['desktop_scroll', { direction: 'down', pixels: 300, app: 'TextEdit' }, [['activate', '--pid', '200'], ['scroll', '-300', '0', '--at', '1100,350']]],
    ['desktop_click_at', { x: 50, y: 40, description: 'ekle' }, [['activate', '--pid', '200'], ['click', '850', '140', '--pid', '200']]]
  ];
  // background mode on, in the front app: the same steps with the second mouse (typing and keys as today)
  const OWN = TODAY.map(([name, args, want]) => [name, args, want.map(a => ({
    press: ['behind', 'press', 'w.0', '--expect', 'Ekle', '--pid', '200', '--in-front'],
    setvalue: [...a, '--no-pointer'],
    scroll: ['behind', ...a, '--pid', '200', '--in-front'],
    click: ['behind', 'click', '850', '140', '--pid', '200', '--in-front']
  })[a[0]] || a)]);
  const today = async (label, prepare, more = {}, wrap = f => f()) => check(label, async () => {
    const wrong = [];
    for (const [name, args, want] of prepare.off ? TODAY : OWN) {
      reset(prepare.front ? { front: 200 } : {});
      if (prepare.off) bg.setBackgroundMode('off');
      shot(200);
      const r = await wrap(() => callTool(name, { ...args, ...more }));
      const expected = prepare.front ? want.filter(a => a[0] !== 'activate') : want;
      if (r.isError || !same(acts(), expected) || (prepare.off && (S.calls.some(a => a.includes('--behind')) || fs.existsSync(file('background-apps.json'))))) wrong.push(`${name}: ${show(acts())} ${r.isError ? words(r) : ''}`);
    }
    return { ok: !wrong.length, note: wrong.join('\n') || `${TODAY.length} araç` };
  });
  await today('Kip kapalı: her adım bugünkü komutlarla', { off: true });
  await today('Uygulama zaten önde: aynı adımlar, kullanıcının faresi olmadan', { front: true });
  await today('front: true: uygulama öne gelir, fare yine kullanıcının', {}, { front: true });
  await today('Kullanıcının kendi komutu (direct): önde, faresi olmadan', {}, {}, f => direct(f));
  await today('Tarif oynatma ve handry_do (asToday): önde, faresi olmadan', {}, {}, f => bg.asToday(f));
  await check('Uygulama söylenmemişse öndeki uygulamada, ikinci fareyle', async () => {
    reset();
    await callTool('desktop_click', { target: 'Ekle' });
    return { ok: same(acts(), [['behind', 'press', 'w.0', '--expect', 'Ekle', '--pid', '100', '--in-front']]), note: show(acts()) };
  });

  // --- the user's mouse is theirs ---------------------------------------------------------------------------------
  // what moves the real pointer: a click, a wheel over a point, a drag, a glide; a press or a write that may click
  const movesPointer = a => ['click', 'drag', 'glide'].includes(a[0]) || (a[0] === 'scroll' && a.includes('--at')) || (['press', 'setvalue', 'pressat'].includes(a[0]) && !a.includes('--no-pointer') && !a.includes('--press-only'));
  const asks = () => (fs.existsSync(ASKED) ? fs.readFileSync(ASKED).subarray(S.asked).toString('utf8') : '');
  const fresh = more => { reset(more); shot(200); bg.takeMouseBack(); };
  const STEPS = [
    ['desktop_click', { target: 'Ekle', app: 'TextEdit' }],
    ['desktop_click', { target: 'Ekle' }],
    ['desktop_click', { target: 'Ekle', app: 'TextEdit', own_mouse: true }],
    ['desktop_click_at', { x: 50, y: 40, description: 'ekle' }],
    ['desktop_click_at', { x: 50, y: 40, description: 'ekle', double: true }],
    ['desktop_click_at', { x: 50, y: 40, description: 'ekle', right: true }],
    ['desktop_click_at', { x: 50, y: 40, description: 'ekle', own_mouse: true }],
    ['desktop_type', { target: 'Konu', text: 'merhaba', app: 'TextEdit', press_enter: true }],
    ['desktop_scroll', { direction: 'down', pixels: 300, app: 'TextEdit' }],
    ['desktop_scroll', { direction: 'up', pixels: 300, side: 'left' }],
    ['desktop_scroll', { direction: 'down', pixels: 300, x: 50, y: 40 }],
    ['desktop_drag', { from: 'Ekle', to: 'Gönder', app: 'TextEdit' }],
    ['desktop_drag', { from_x: 5, from_y: 5, to_x: 90, to_y: 90 }]
  ];
  const HELPERS = { // the ways a helper may answer
    'olur': null, 'ikinci fare yapamaz': () => fail('NEEDS_FRONT', { why: 'no_press' })
  };
  const WHO = { model: f => f(), 'kullanıcının sözü': f => direct(f), 'handry_do / tarif': f => bg.asToday(f) };
  await check('Kip açıkken kullanıcı "Hayır" derse hiçbir yol gerçek fareyi oynatmaz (her araç, önde / arkada, kim isterse istesin)', async () => {
    const out = [];
    let n = 0;
    desktop.lookAfterActions(false); // only the commands matter here, and the pauses between them don't
    const timer = globalThis.setTimeout;
    globalThis.setTimeout = (f, ms, ...a) => timer(f, Math.min(ms, 1), ...a);
    for (const [how, behind] of Object.entries(HELPERS)) for (const [who, wrap] of Object.entries(WHO)) for (const front of [100, 200]) for (const extra of [{}, { front: true }]) for (const [name, args] of STEPS) {
      fresh({ front, behind });
      process.env.JEVIS_TEST_CONFIRM = 'deny';
      await wrap(() => callTool(name, { ...args, ...extra }));
      n++;
      const moved = acts().filter(movesPointer);
      if (moved.length) out.push(`${how} · ${who} · önde ${front} · ${name} ${JSON.stringify({ ...args, ...extra })}: ${show(moved)}`);
    }
    globalThis.setTimeout = timer;
    desktop.lookAfterActions(true);
    return { ok: !out.length && n > 300, note: out.slice(0, 5).join('\n') || `${n} deneme` };
  });
  await check('Sürükleme: fare kartla istenir; "Evet" → gerçek fare ve geri dönüş (--return), 10 dakika aynı uygulamada yeniden sorulmaz, başkasında sorulur', async () => {
    fresh({ front: 200 });
    const r = await callTool('desktop_drag', { from: 'Ekle', to: 'Gönder', app: 'TextEdit' });
    const first = asks(), cmd = acts().find(a => a[0] === 'drag');
    S.asked = fs.statSync(ASKED).size;
    await callTool('desktop_drag', { from: 'Ekle', to: 'Gönder', app: 'TextEdit' });
    const second = asks();
    const later = bg.mouseLent('com.apple.TextEdit', Date.now() + 11 * 60_000);
    await callTool('desktop_drag', { from: 'Ekle', to: 'Gönder', app: 'Notlar' });
    const other = asks();
    S.calls = [];
    await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit', front: true }); // lent or not: the second mouse first
    return { ok: !r.isError && /senin fareni kullanmak istiyor/.test(first) && /eski yerine döner/.test(first) && cmd?.at(-1) === '--return' && !second && !later && /Notlar/.test(other) && !acts().some(movesPointer), note: `${show([cmd || []])}\n${JSON.parse(first.split('\n')[0]).split('\n').filter(Boolean).slice(0, 4).join(' / ')}` };
  });
  await check('Arkadaki uygulamada sürükleme: "Hayır" → uygulama öne bile gelmez', async () => {
    fresh(); process.env.JEVIS_TEST_CONFIRM = 'deny';
    const r = await callTool('desktop_drag', { from: 'Ekle', to: 'Gönder', app: 'TextEdit' });
    return { ok: r.isError && !acts().length && S.front === 100 && /faresini vermedi/.test(words(r)), note: words(r) };
  });
  await check('own_mouse: true: önce kart, sonra gerçek tık ve geri dönüş; kip kapalıyken hiçbir şey değişmez', async () => {
    fresh({ front: 200 });
    await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit', own_mouse: true });
    const on = show(acts()), asked = asks();
    fresh({ front: 200 }); bg.setBackgroundMode('off');
    await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit', own_mouse: true });
    return { ok: on === 'click 850 150 --pid 200 --return' && /ikinci fare burada bir şey yapmadı/.test(asked) && show(acts()) === 'press w.0 --pid 200 --expect Ekle' && !asks(), note: `${on} · kapalı: ${show(acts())}` };
  });
  await check('İkinci farenin olayı bir şey yapmadıysa sonuç own_mouse yolunu söyler; 3 kez etkisizse kart kendiliğinden çıkar', async () => {
    fresh({ front: 200, changes: false, behind: a => (a.includes('--no-events') ? fail('NEEDS_FRONT', { why: 'no_effect' }) : { ok: true, way: 'event', method: 'click', x: 850, y: 140, window: 99 }) });
    const at = { x: 50, y: 40, description: 'ekle' };
    await callTool('desktop_read', { app: 'TextEdit' }); // what the earlier checks left on the window isn't a change
    const r = await callTool('desktop_click_at', at);
    const mark = json(file('mouse.json'));
    await callTool('desktop_click_at', at); await callTool('desktop_click_at', at);
    const quiet = !asks() && !acts().some(movesPointer);
    S.calls = [];
    await callTool('desktop_click_at', at);
    return { ok: /own_mouse: true/.test(words(r)) && mark.second && mark.windowId === 99 && quiet && /kabul etmiyor/.test(asks()) && show(acts().filter(movesPointer)) === 'click 850 140 --pid 200 --return', note: `${show(acts())} · ${fs.existsSync(file('background-apps.json')) ? fs.readFileSync(file('background-apps.json'), 'utf8') : 'hafıza yok'} · ${words(r)}` };
  });
  await check('Erişilebilirlikle basılan düğme "bir şey değişmedi" diye sayılmaz (öndeyken Kopyala gibi)', async () => {
    fresh({ front: 200, changes: false });
    for (let i = 0; i < 5; i++) await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    return { ok: acts().length === 5 && acts().every(a => a[1] === 'press' && !a.includes('--no-ax')) && !asks() && !fs.existsSync(file('background-apps.json')), note: show(acts().slice(-1)) };
  });
  await check('"Aşağı kaydır" (kullanıcının sözü): imleç o pencerenin üstündeyse tekerlek orada döner, imleç oynamaz; değilse ikinci fare', async () => {
    fresh({ front: 200, cursor: { x: 900, y: 300 } });
    await direct(() => callTool('desktop_scroll', { direction: 'down', pixels: 300 }));
    const here = show(acts());
    fresh({ front: 200, cursor: { x: 5, y: 5 } });
    await direct(() => callTool('desktop_scroll', { direction: 'down', pixels: 300 }));
    return { ok: here === 'scroll -300 0 --no-pointer' && show(acts()) === 'behind scroll -300 0 --at 1100,350 --pid 200 --in-front', note: `${here} · ${show(acts())}` };
  });
  await check('"Sormadan yap" açıkken de fare kartla istenir', async () => {
    fresh({ front: 200 });
    fs.writeFileSync(file('no-ask.json'), JSON.stringify({ on: true, pid: process.pid, at: Date.now() }));
    process.env.JEVIS_TEST_CONFIRM = 'deny';
    const r = await callTool('desktop_drag', { from: 'Ekle', to: 'Gönder', app: 'TextEdit' });
    fs.rmSync(file('no-ask.json'), { force: true });
    return { ok: r.isError && !acts().length && /fareni/.test(asks()), note: words(r) };
  });
  await check('Masaüstü değiştirme: imleç o ekrandaysa kıpırdamaz; öbür ekranda modele kart, kullanıcının sözünde gidip döner', async () => {
    const d = { display: 2, bounds: { x: 1000, y: 0, w: 1000, h: 800 } };
    fresh({ cursor: { x: 1200, y: 300 } });
    await desktop._pointerTo(d);
    await desktop._pointerBack({ x: 1200, y: 300 });
    const there = !acts().length;
    fresh(); process.env.JEVIS_TEST_CONFIRM = 'deny';
    let no = '';
    try { await desktop._pointerTo(d); } catch (e) { no = e.code; }
    const quiet = !acts().length;
    await direct(() => desktop._pointerTo(d));
    const went = show(acts());
    S.cursor = { x: 1500, y: 400 };
    await desktop._pointerBack({ x: 5, y: 5 });
    return { ok: there && no === 'DENIED' && quiet && went === 'glide 1500 400' && show(acts()) === 'glide 1500 400 | glide 5 5', note: show(acts()) };
  });

  // --- behind -----------------------------------------------------------------------------------------------------
  await check('Arkadaki uygulamada tıklama: sadece "behind press", öne getirme yok; sonuç hedef pencereden', async () => {
    reset();
    const r = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    const want = [['behind', 'press', 'w.0', '--expect', 'Ekle', '--pid', '200', '--window', '22']];
    const reads = S.calls.filter(a => a[0] === 'tree').every(a => a.includes('200'));
    return { ok: !r.isError && same(acts(), want) && reads && S.front === 100 && /Arkada: TextEdit — Mektup/.test(words(r)) && /durum 1/.test(words(r)) && !/Önde:/.test(words(r)), note: `${show(acts())}\n${words(r).split('\n').slice(1, 5).join(' / ')}` };
  });
  await check('#id: hangi uygulamadan okunduysa o; ad söylenmese de arkada', async () => {
    reset();
    await callTool('desktop_read', { app: 'TextEdit' });
    S.calls = [];
    await callTool('desktop_click', { target: '#d1' });
    return { ok: onlyBehind() && acts()[0].includes('200'), note: show(acts()) };
  });
  await check('Yazma, tuş, kaydırma, noktaya tıklama: hepsi sadece "behind"', async () => {
    const out = [];
    const cases = [
      ['desktop_type', { target: 'Konu', text: 'merhaba', app: 'TextEdit' }, ['text', 'w.2', 'merhaba']],
      ['desktop_type', { text: 'merhaba', app: 'TextEdit' }, ['text', '-', 'merhaba']],
      ['desktop_key', { keys: 'cmd+b', app: 'TextEdit' }, ['key', 'cmd+b']],
      ['desktop_scroll', { direction: 'down', pixels: 300, app: 'TextEdit' }, ['scroll', '-300', '0', '--at', '1100,350']],
      ['desktop_click_at', { x: 50, y: 40, description: 'ekle', double: true }, ['click', '850', '140', '--double']]
    ];
    for (const [name, args, want] of cases) {
      reset(); shot(200);
      const r = await callTool(name, args);
      if (r.isError || !same(acts(), [['behind', ...want, '--pid', '200', '--window', '22']])) out.push(`${name}: ${show(acts())} ${words(r)}`);
      if (S.front !== 100 || fs.existsSync(file('input.json'))) out.push(`${name}: önde ${S.front}, input.json ${fs.existsSync(file('input.json'))}`);
    }
    return { ok: !out.length, note: out.join('\n') || `${cases.length} araç` };
  });
  await check('Yazıp Enter: metin, sonra o alanın odağı denetlenerek Return', async () => {
    reset();
    await callTool('desktop_type', { target: 'Konu', text: 'merhaba', app: 'TextEdit', press_enter: true });
    return { ok: onlyBehind() && acts().length === 2 && show(acts()).includes('behind key return --focus w.2 --pid 200'), note: show(acts()) };
  });
  await check('desktop_screenshot app: o pencerenin resmi numarasıyla, uygulama öne gelmeden; küçültülmüşse NEEDS_FRONT, front: true ile bugünkü gibi', async () => {
    reset(); pictures.length = 0;
    const r = await callTool('desktop_screenshot', { app: 'TextEdit' });
    const quiet = !acts().length && pictures[0].includes('22') && json(file('state.json')).shot.pid === 200;
    S.windows = { 200: { windowId: undefined, bounds: undefined } }; // minimized
    const hidden = await callTool('desktop_screenshot', { app: 'TextEdit' });
    const stayed = S.front === 100;
    await callTool('desktop_screenshot', { app: 'TextEdit', front: true });
    return { ok: !r.isError && quiet && /önde olmalı/.test(words(hidden)) && stayed && show(acts()) === 'activate --pid 200', note: pictures[0].slice(0, 7).join(' ') };
  });
  await check('desktop_open_app: open -g; sonuç arkadaki pencere. Kullanıcının kendi komutunda -g yok', async () => {
    reset(); opened.length = 0;
    const r = await callTool('desktop_open_app', { name: 'TextEdit' });
    const quiet = [...opened];
    S.front = 200;
    await direct(() => callTool('desktop_open_app', { name: 'TextEdit' }));
    return { ok: same(quiet, [['-g', '-a', 'TextEdit']]) && same(opened[1], ['-a', 'TextEdit']) && /Arkada: TextEdit/.test(words(r)) && !acts().length, note: `open ${quiet[0].join(' ')} · ${words(r).split('\n')[0]}` };
  });

  // --- NEEDS_FRONT ------------------------------------------------------------------------------------------------
  await check('Olmayan yol: NEEDS_FRONT, iki dilde ne yapılacağı; sessizce öne geçilmez', async () => {
    reset({ behind: () => fail('NEEDS_FRONT', { why: 'menu' }) });
    const tr = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    process.env.JEVIS_LANG = 'en';
    const en = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    process.env.JEVIS_LANG = 'tr';
    return { ok: tr.isError && /TextEdit önde olmalı/.test(words(tr)) && /front: true/.test(words(tr)) && /TextEdit has to be in front/.test(words(en)) && onlyBehind() && S.front === 100, note: `${words(tr)}\n${words(en)}` };
  });
  await check('Sağ tık, pencereyi öne alma, ekranda olmayan pencere: NEEDS_FRONT, hiçbir komut çıkmaz', async () => {
    const out = [];
    for (const [name, args, w] of [
      ['desktop_click_at', { x: 5, y: 5, description: 'x', right: true }],
      ['desktop_focus_window', { app: 'TextEdit', window: 'Mektup' }],
      ['desktop_click', { target: 'Ekle', app: 'TextEdit' }, { 200: { windowId: undefined, bounds: undefined } }]
    ]) {
      reset(w ? { windows: w } : {}); shot(200);
      const r = await callTool(name, args);
      if (!r.isError || acts().length || !/önde olmalı/.test(words(r))) out.push(`${name}: ${show(acts())} ${words(r)}`);
    }
    return { ok: !out.length, note: out.join('\n') };
  });

  // --- the memory of ways -----------------------------------------------------------------------------------------
  await check('Hafıza: 3 kez etkisiz erişilebilirlik → olaylar; onlar da 3 kez → NEEDS_FRONT; yeni sürüm sıfırlar', async () => {
    reset({ changes: false });
    const used = [];
    for (let i = 0; i < 7; i++) {
      const r = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
      const last = acts().at(-1);
      used.push(r.isError ? 'NEEDS_FRONT' : last.includes('--no-ax') ? 'olay' : 'ax');
      if (i === 0 && !/hiçbir şey değişmedi/.test(words(r))) used.push('?');
    }
    const stored = json(file('background-apps.json'))['com.apple.TextEdit'];
    S.version = '1.1';
    await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    const after = json(file('background-apps.json'))['com.apple.TextEdit'];
    const text = fs.readFileSync(file('background-apps.json'), 'utf8');
    return {
      ok: same(used, ['ax', 'ax', 'ax', 'olay', 'olay', 'olay', 'NEEDS_FRONT']) && same(stored.click, { ax: { works: 0, none: 3 }, event: { works: 0, none: 3 } }) && after.version === '1.1' && after.click.ax.none === 1 && !after.click.event
        && !/Mektup|Ekle|durum/.test(text), note: `${used.join(' → ')}\n${text}`
    };
  });
  await check('Hafıza: bir kez işe yarayan yol bırakılmaz; cmd kısayolu, menü ve uçtaki kaydırma "etkisiz" sayılmaz', async () => {
    reset();
    await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    S.changes = false;
    for (let i = 0; i < 4; i++) await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    const click = json(file('background-apps.json'))['com.apple.TextEdit'].click;
    const still = bg.waysFor('com.apple.TextEdit', '1.0', 'click').ax;
    await callTool('desktop_key', { keys: 'cmd+c', app: 'TextEdit' });
    S.behind = () => ({ ok: true, way: 'ax', method: 'AXScrollBar', moved: false });
    await callTool('desktop_scroll', { app: 'TextEdit' });
    const all = json(file('background-apps.json'))['com.apple.TextEdit'];
    return { ok: click.ax.works === 1 && click.ax.none === 4 && still && !all.keys && !all.scroll, note: JSON.stringify(all) };
  });

  // --- questions and the target after them ------------------------------------------------------------------------
  await check('Riskli düğme sorulur; onaydan sonra HEDEF pencere aynıysa basılır, değiştiyse basılmaz', async () => {
    reset();
    const ok = await callTool('desktop_click', { target: 'Gönder', app: 'TextEdit' });
    const pressed = show(acts());
    const out = [];
    for (const [label, change, want] of [
      ['başka pencere', () => { S.windows[200] = { windowId: 23 }; }, /başka bir pencere/],
      ['başka başlık', () => { S.windows[200] = { window: 'Rapor' }; }, /başka bir pencere/],
      ['kullanıcı ona geçti', () => { S.front = 200; }, /şimdi önde/]
    ]) {
      reset({ afterAsk: change });
      const r = await callTool('desktop_click', { target: 'Gönder', app: 'TextEdit' });
      if (!r.isError || acts().length || !want.test(words(r))) out.push(`${label}: ${show(acts())} ${words(r)}`);
    }
    // the user's own front window changing meanwhile is nobody's business
    reset({ afterAsk: () => { S.windows[100] = { windowId: 12, window: 'Başka not' }; } });
    const other = await callTool('desktop_click', { target: 'Gönder', app: 'TextEdit' });
    return { ok: !ok.isError && /Kullanıcı onayladı/.test(words(ok)) && /behind press w.1/.test(pressed) && !out.length && !other.isError, note: out.join('\n') || words(ok).split('\n')[1] };
  });
  await check('"Hayır": hiçbir şey basılmaz', async () => {
    reset(); process.env.JEVIS_TEST_CONFIRM = 'deny';
    const r = await callTool('desktop_click', { target: 'Gönder', app: 'TextEdit' });
    return { ok: r.isError && !acts().length, note: words(r) };
  });
  await check('Sohbet uygulaması: ⌘Return, mesaj alanında Return ve satır sonlu yazı sorulur; hedefin kendi odağına bakılır', async () => {
    const out = [];
    for (const [name, args] of [['desktop_key', { keys: 'cmd+return', app: 'Slack' }], ['desktop_key', { keys: 'return', app: 'Slack' }], ['desktop_type', { text: 'selam\n', app: 'Slack' }], ['desktop_type', { target: 'Konu', text: 'selam', press_enter: true, app: 'Slack' }]]) {
      reset(); process.env.JEVIS_TEST_CONFIRM = 'deny';
      const r = await callTool(name, args);
      if (!r.isError || acts().length || fs.statSync(ASKED).size <= S.asked) out.push(`${name}: ${show(acts())} ${words(r)}`);
      if (args.keys === 'return' && !S.calls.some(a => a[0] === 'focused' && a.includes('300'))) out.push('odak hedeften sorulmadı');
    }
    // after a yes the focus must still be where it was
    reset({ afterAsk: () => { S.focused = { found: true, role: 'TextArea', name: 'Başka alan' }; } });
    const moved = await callTool('desktop_key', { keys: 'cmd+return', app: 'Slack' });
    reset();
    const fine = await callTool('desktop_key', { keys: 'cmd+return', app: 'Slack' });
    return { ok: !out.length && moved.isError && /odak/.test(words(moved)) && !fine.isError && onlyBehind(), note: out.join('\n') || words(moved) };
  });
  await check('Terminal: arkada da yazmadan önce sorulur', async () => {
    reset(); process.env.JEVIS_TEST_CONFIRM = 'deny';
    const r = await callTool('desktop_type', { text: 'rm -rf ~/x', app: 'Terminal' });
    return { ok: r.isError && !acts().length && fs.statSync(ASKED).size > S.asked, note: words(r) };
  });
  await check('Onay penceresi açıkken, sadece göster modunda ve acil durdurmada hiçbir şey çıkmaz', async () => {
    const out = [];
    for (const [f, value] of [['confirming.json', { pid: process.pid, until: Date.now() + 60000 }], ['show-only.json', { on: true, at: Date.now() }], ['STOP', { at: Date.now(), reason: 'kullanıcı' }]]) {
      reset();
      fs.writeFileSync(file(f), JSON.stringify(value));
      const r = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
      if (!r.isError || acts().length) out.push(`${f}: ${show(acts())}`);
    }
    return { ok: !out.length, note: out.join('\n') };
  });

  // --- the user ---------------------------------------------------------------------------------------------------
  await check('Kullanıcı arkadaki uygulamaya geçerse sıradaki adım yapılmaz; başka uygulamaya dönünce, front: true ile ya da yeni sözde sürer', async () => {
    reset();
    await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    S.front = 200; S.calls = [];
    const busy = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    const none = acts().length === 0;
    S.front = 100;
    const back = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    S.front = 200; S.calls = [];
    const agreed = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit', front: true });
    const usual = show(acts());
    S.front = 100;
    await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    S.front = 200;
    markTurn(Date.now() + 5);
    const turn = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    return { ok: busy.isError && none && /TextEdit şimdi önde/.test(words(busy)) && !back.isError && !agreed.isError && /^behind press .*--in-front$/.test(usual) && !turn.isError, note: words(busy) };
  });
  await check('Kullanıcının başka yerdeki dokunuşu arkadaki işi bekletmez; öndeki iş eskisi gibi bekler', async () => {
    reset();
    const touch = () => fs.writeFileSync(file('yield.json'), JSON.stringify({ at: Date.now(), kind: 'mouse' }));
    touch();
    let t = Date.now();
    const r = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    const quick = Date.now() - t;
    const told = fs.existsSync(file('yield-ack.json'));
    touch();
    t = Date.now();
    await callTool('desktop_click', { target: 'Ekle' });
    const waited = Date.now() - t;
    return { ok: !r.isError && quick < 1400 && !told && !/kullandı/.test(words(r)) && waited >= 1400, note: `arkada ${quick} ms, önde ${waited} ms` };
  });
  await check('Uygulama kendisi öne gelirse sonuç bunu söyler', async () => {
    reset({ behind: () => { S.front = 200; return { ok: true, way: 'ax', method: 'AXPress' }; } });
    const r = await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    return { ok: /kendisi öne geldi/.test(words(r)) && /Önde: TextEdit/.test(words(r)), note: words(r).split('\n').slice(1, 3).join(' / ') };
  });

  // --- the second pointer -----------------------------------------------------------------------------------------
  await check('mouse.json: ikinci imleç, hedef pencerenin numarası ve öğenin ortası; basınca done, ~4 sn kalır', async () => {
    let during = null;
    reset({ behind: () => { during = json(file('mouse.json')); return { ok: true, way: 'ax', method: 'AXPress', x: 850, y: 150 }; } });
    await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    const m = json(file('mouse.json'));
    return { ok: during.second === true && during.windowId === 22 && during.x === 850 && during.y === 150 && !during.done && m.second && m.done && m.kind === 'click' && m.until - m.at === 4000, note: JSON.stringify(m) };
  });

  await check('mouse.json: yeri olmayan adımda (kısayol) imleç o penceredeki son yerinde, yoksa ortasında; halka yok', async () => {
    const at = async (tool, args) => { await callTool(tool, args); const m = json(file('mouse.json')); return [m.windowId, m.x, m.y, Boolean(m.done), m.kind]; };
    reset({ behind: () => ({ ok: true, way: 'ax', method: 'AXPress', x: 850, y: 150 }) });
    await callTool('desktop_click', { target: 'Ekle', app: 'TextEdit' });
    S.behind = () => ({ ok: true, way: 'event', method: 'key' });
    const last = await at('desktop_key', { keys: 'cmd+b', app: 'TextEdit' });
    const middle = await at('desktop_key', { keys: 'cmd+b', app: 'Slack' });
    return { ok: same(last, [22, 850, 150, false, 'type']) && same(middle, [33, 1100, 350, false, 'type']), note: JSON.stringify([last, middle]) };
  });

  // --- the probe --------------------------------------------------------------------------------------------------
  await check('probe: --yes olmadan hiçbir şey; açık olmayan ve öndeki uygulama reddedilir', async () => {
    const { probe } = await import('../hands/background-probe.js');
    reset();
    const dry = await probe('TextEdit');
    const quiet = !acts().length && !S.calls.some(a => a[0] === 'tree');
    const errors = [];
    for (const app of ['Safari', 'Notlar']) { try { await probe(app, { yes: true }); } catch (e) { errors.push(e.code); } }
    return { ok: !dry.ran && quiet && /--yes/.test(dry.text) && same(errors, ['NO_APP', 'BAD_ARGS']), note: dry.text };
  });
  await check('probe --yes: okur, kaydırır, odağa alır; --type ile yazıp siler; ön uygulama ve imleç aynı (kip kapalıyken de)', async () => {
    const { probe } = await import('../hands/background-probe.js');
    reset(); bg.setBackgroundMode('off');
    const r = await probe('TextEdit', { yes: true });
    const first = show(acts());
    reset(); bg.setBackgroundMode('off');
    const t = await probe('TextEdit', { yes: true, type: true });
    const typed = show(acts().filter(a => a[1] === 'text'));
    return { ok: r.sameFront && r.samePointer && !/ text | key /.test(first) && /behind scroll -300.*behind scroll 300.*focus w\.2/.test(first) && /text w\.2 handry .*text w\.2  /.test(typed) && t.results.every(x => x.ok) && process.env.JEVIS_BACKGROUND === undefined && bg.backgroundMode() === 'off', note: r.text };
  });

  // --- setting: route, row, nobody else --------------------------------------------------------------------------
  await check('Yol ve ayar satırı; hiçbir araç kipi açamaz; talimat satırı sadece açıkken; giriş araçlarında front', () => {
    const server = fs.readFileSync(path.join(ROOT, 'app', 'server.js'), 'utf8');
    const page = fs.readFileSync(path.join(ROOT, 'app', 'public', 'index.html'), 'utf8');
    const row = page.slice(page.indexOf('data-app-switch="yield"'), page.indexOf('data-app-switch="showOnly"'));
    const tools = fs.readFileSync(path.join(ROOT, 'core', 'tools.js'), 'utf8');
    bg.setBackgroundMode('off');
    const off = backgroundNote();
    bg.setBackgroundMode('on');
    const withFront = TOOLS.filter(t => t.inputSchema.properties?.front).map(t => t.name).sort();
    return {
      ok: /'GET \/api\/background': \(req, res\) => sendJson\(res, 200, \{ mode: backgroundMode\(\) \}\)/.test(server) && /'POST \/api\/background'[\s\S]{0,220}setBackgroundMode\(mode\)/.test(server)
        && /Ben çalışırken arkada çalış/.test(row) && /Work in the background while I work/.test(row) && /class="cost" data-en="free">ücretsiz/.test(row) && !/setBackgroundMode/.test(tools)
        && off === '' && /Name app/.test(backgroundNote())
        && same(withFront, ['desktop_click', 'desktop_click_at', 'desktop_drag', 'desktop_fill_secret', 'desktop_focus_window', 'desktop_key', 'desktop_open_app', 'desktop_screenshot', 'desktop_scroll', 'desktop_type', 'window_arrange']), note: withFront.join(', ')
    };
  });

  // --- the helper, simulated --------------------------------------------------------------------------------------
  if (!process.argv.includes('--no-swift')) {
    const HELPER = path.join(root, 'jevis-ax');
    execFileSync('swiftc', ['-O', '-o', HELPER, path.join(ROOT, 'hands', 'ax-helper', 'main.swift')], { stdio: 'pipe' });
    const front = path.join(root, 'front'), focus = path.join(root, 'focus');
    const SIM = ['--pid', '99999', '--window', '4242', '--simulate', '--fake-front', front, '--fake-focus', focus];
    const calm = () => { fs.writeFileSync(front, '1'); fs.writeFileSync(focus, 'ok'); for (const f of ['STOP', 'confirming.json', 'yield.json']) fs.rmSync(file(f), { force: true }); };
    const run = (...args) => { const r = spawnSync(HELPER, ['behind', ...args, ...SIM], { encoding: 'utf8', env: { ...process.env, JEVIS_HOME: HOME } }); return { status: r.status, ...JSON.parse(r.stdout) }; };
    const during = (args, act, pace = 25) => new Promise(resolve => {
      const child = spawn(HELPER, ['behind', ...args, ...SIM, '--pace-ms', String(pace)], { env: { ...process.env, JEVIS_HOME: HOME } });
      let out = '';
      child.stdout.on('data', d => { out += d; });
      setTimeout(() => act(child), 350);
      child.on('exit', (code, signal) => resolve({ status: code, signal, ...(out ? JSON.parse(out) : {}) }));
    });
    const LONG = 'uzun bir metin '.repeat(60);

    await check('Yardımcı: tuş, yazı, tıklama, kaydırma sadece o sürece gider (genel akışa 0), hepsi işaretli', () => {
      calm();
      const all = [run('key', 'cmd+shift+s', '--pace-ms', '1'), run('text', '-', 'merhaba dünya 👨‍👩‍👧', '--pace-ms', '1'), run('click', '900', '300', '--double', '--pace-ms', '1'), run('scroll', '-500', '--at', '900,300', '--pace-ms', '1')];
      const events = all.flatMap(r => r.behind);
      const mouse = [...all[2].behind, ...all[3].behind];
      return { ok: all.every(r => r.status === 0 && r.posted === 0 && r.way === 'event' && r.behind.length) && events.every(e => e.marked) && mouse.every(e => e.window === 4242 && e.x === 900 && e.y === 300) && same(all[2].behind.map(e => e.click), [1, 1, 2, 2]), note: `${events.length} olay; pencere ${mouse[0].window}` };
    });
    await check('Yardımcı: hedef öne gelmişse, onay penceresi açıksa, odak başka yerdeyse hiçbir olay yok', () => {
      calm(); fs.writeFileSync(front, '99999');
      const inUse = run('key', 'a');
      calm(); fs.writeFileSync(file('confirming.json'), JSON.stringify({ pid: process.pid, until: Date.now() + 60000 }));
      const card = run('click', '1', '1');
      calm(); fs.writeFileSync(focus, 'no');
      const moved = run('text', '-', 'x');
      calm();
      const dropped = run('key', 'a', '--no-events');
      return { ok: inUse.code === 'TARGET_IN_USE' && card.code === 'WAIT_USER' && moved.code === 'FOCUS_MOVED' && dropped.code === 'NEEDS_FRONT' && dropped.why === 'no_effect', note: [inUse, card, moved, dropped].map(r => r.code).join(', ') };
    });
    await check('Yardımcı --in-front: uygulama öndeyken de sadece o sürece gider; onay penceresi yine durdurur; menüsüz sağ tık yapılmaz', () => {
      calm(); fs.writeFileSync(front, '99999');
      const click = run('click', '900', '300', '--in-front', '--pace-ms', '1'), wheel = run('scroll', '-500', '--at', '900,300', '--in-front', '--pace-ms', '1');
      const right = run('click', '900', '300', '--right', '--in-front');
      fs.writeFileSync(file('confirming.json'), JSON.stringify({ pid: process.pid, until: Date.now() + 60000 }));
      const card = run('click', '1', '1', '--in-front');
      calm();
      const behindRight = run('click', '900', '300', '--right');
      return { ok: [click, wheel].every(r => r.status === 0 && r.posted === 0 && r.behind.length) && right.code === 'NEEDS_FRONT' && right.why === 'right' && card.code === 'WAIT_USER' && behindRight.why === 'menu', note: `${click.behind?.length} + ${wheel.behind?.length} olay · ${right.why} · ${card.code} · ${behindRight.why}` };
    });
    await check('Yardımcı --return: ödünç alınan fare kaydırmadan sonra eski yerine gönderilir (denemede sayılır, basılmaz)', () => {
      calm();
      const go = (...a) => JSON.parse(execFileSync(HELPER, ['scroll', '-300', '0', '--at', '500,400', '--simulate', ...a], { env: { ...process.env, JEVIS_HOME: HOME } }).toString());
      const plain = go(), back = go('--return');
      return { ok: back.posted === plain.posted + 1 && back.marked === back.posted, note: `${plain.posted} → ${back.posted} olay` };
    });
    await check('Yardımcı: yazının ortasında STOP, SIGTERM, hedefin öne gelmesi, odağın kayması keser; kullanıcının dokunuşu kesmez', async () => {
      calm();
      const stop = await during(['text', '-', LONG], () => fs.writeFileSync(file('STOP'), 'x'));
      calm();
      const term = await during(['text', '-', LONG], c => c.kill('SIGTERM'));
      calm();
      const use = await during(['text', '-', LONG], () => fs.writeFileSync(front, '99999'));
      calm();
      const moved = await during(['text', '-', LONG], () => fs.writeFileSync(focus, 'no'));
      calm();
      const touched = await during(['text', '-', LONG], () => fs.writeFileSync(file('yield.json'), JSON.stringify({ at: Date.now(), kind: 'key' })));
      calm();
      const mid = r => r.typed > 0 && r.typed < r.total;
      return { ok: stop.code === 'STOPPED' && stop.status === 3 && mid(stop) && term.code === 'STOPPED' && term.reason === 'signal' && mid(term) && use.code === 'TARGET_IN_USE' && mid(use) && moved.code === 'FOCUS_MOVED' && mid(moved) && touched.status === 0 && touched.typed === LONG.length, note: [stop, term, use, moved].map(r => `${r.code} ${r.typed}/${r.total}`).join(' · ') };
    });
    await check('Yardımcı: kısayolun ortasında SIGTERM: kısayol tamamlanır, tuşlar aynı sürece bırakılır (basılı kalan yok)', async () => {
      calm();
      const r = await during(['key', 'cmd+shift+s'], c => c.kill('SIGTERM'), 150);
      const last = r.behind?.at(-1);
      return { ok: r.posted === 0 && r.behind?.length === 6 && last.flags === 0 && last.marked, note: `${r.behind?.length} olay, son bayrak ${last?.flags}` };
    });
    await check('Yazının ortasında kullanıcı uygulamaya geçerse Node cevabı: USER_BUSY ve kaç karakter yazıldığı', () => {
      const err = desktop._helperError({ code: 'TARGET_IN_USE', typed: 3, total: 9 });
      return { ok: err.code === 'USER_BUSY' && /9 karakterin 3/.test(err.message), note: err.message };
    });
  }

  // --- the browser -----------------------------------------------------------------------------------------------
  const browser = await import('../hands/browser.js');
  await check('Chrome açılışı: kip kapalıyken aynı komut; açıkken open -g ve örtülünce uyumama bayrağı', () => {
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const today = browser.launchCommand(chrome, ['--a'], false), quiet = browser.launchCommand(chrome, ['--a'], true);
    return { ok: same(today, [chrome, ['--a']]) && same(quiet, ['/usr/bin/open', ['-g', '-n', '-a', '/Applications/Google Chrome.app', '--args', '--a', '--disable-backgrounding-occluded-windows']]), note: quiet[1].join(' ') };
  });
  const chromePath = json(path.join(ROOT, 'handry.config.json')).browser.chromePath;
  if (!process.argv.includes('--no-chrome') && fs.existsSync(chromePath)) {
    const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(root, 'chrome')}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
    try {
      for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch {} await sleep(200); }
      const pageUrl = `file://${path.join(root, 'sayfa.html')}`;
      fs.writeFileSync(path.join(root, 'sayfa.html'), '<title>Deneme</title><button onclick="document.title=document.hasFocus()+\' \'+document.visibilityState">Dene</button><a href="sayfa.html" target="_blank">Yeni</a><input aria-label="Ad">');
      let fronts = 0;
      const first = await browser.activePage();
      const proto = Object.getPrototypeOf(first), real = proto.bringToFront;
      proto.bringToFront = function () { fronts++; return real.call(this); };
      const tour = async () => {
        fronts = 0;
        const bad = [];
        for (const [name, args] of [['browser_open', { url: pageUrl }], ['browser_open', { url: pageUrl, new_tab: true }], ['browser_click', { target: 'Dene' }], ['browser_type', { target: 'Ad', text: 'Ali' }], ['browser_click', { target: 'Yeni' }], ['browser_screenshot', {}], ['browser_tabs', { action: 'switch', tab: '1' }]]) {
          const r = await callTool(name, args);
          if (r.isError) bad.push(`${name}: ${words(r)}`);
        }
        return bad;
      };
      await check('Tarayıcı: kip açıkken hiçbir adım bringToFront çağırmaz; sayfa yine odakta ve görünür çalışır', async () => {
        reset();
        const bad = await tour();
        const quiet = fronts;
        await callTool('browser_open', { url: pageUrl, new_tab: true });
        await callTool('browser_click', { target: 'Dene' });
        const state = await (await browser.activePage()).title();
        return { ok: !bad.length && quiet === 0 && fronts === 0 && state === 'true visible', note: bad.join('\n') || `bringToFront ${quiet}; sayfa: ${state}` };
      });
      await check('Tarayıcı: kip kapalıyken eskisi gibi öne getirir', async () => {
        reset(); bg.setBackgroundMode('off');
        const bad = await tour();
        return { ok: !bad.length && fronts >= 4, note: bad.join('\n') || `bringToFront ${fronts}` };
      });
    } finally { chrome.kill(); await sleep(500); }
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
