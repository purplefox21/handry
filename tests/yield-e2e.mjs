// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Ben dokununca dur" (S20-E): the user's own mouse or keyboard ends what Handry is putting in, without a single real
// event, window or sound:
//   - the app's half (`Handry --test-yield`, compiled to a throwaway folder): the threshold (a bump is not a touch; a click,
//     a scroll, more than 12 px in 300 ms, a key are), our own marked events and their 150 ms echoes, ⌥Esc and Handry's own
//     hotkeys, Handry's own windows, the confirmation card, the mark read back from real CGEvents (made, never posted) through
//     NSEvent, the yield.json that only has { at, kind } and is throttled;
//   - the helper (compiled to the same folder, `--simulate`): every event it would post carries the mark; a yield.json written
//     after its start ends typing, dragging and gliding midway with STOPPED / reason "user", exit 3, buttons and modifiers
//     let go; an older one, JEVIS_YIELD=off, and no file do not; no STOP file is written and the next command runs;
//   - the Node side (fake helper, fake clock, throwaway Handry home): the input signal, the bilingual tool error, the next
//     model input tool waits until the user is still and then goes on with a note, refuses when they keep going, the user's own
//     direct commands and every read never wait, the setting, a loop ends on a touch, nothing about what was touched is kept.
// No real mouse, key or scroll event, no app opened or activated, no picture, no sound, no server, no permission question.
// Usage: node tests/yield-e2e.mjs [--no-swift]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-yield-'));
const HOME = path.join(root, 'jevis');
Object.assign(process.env, { JEVIS_HOME: HOME, JEVIS_JEV: 'off', JEVIS_LANG: 'tr', JEVIS_TALKER: 'off', JEVIS_BRAKE: 'off', JEVIS_CALLER: 'Test · dokununca dur' });
delete process.env.JEVIS_YIELD;
fs.mkdirSync(HOME, { recursive: true });
const file = name => path.join(HOME, name);
const readJson = name => { try { return JSON.parse(fs.readFileSync(file(name), 'utf-8')); } catch { return null; } };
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
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 4).join('\n            ')}` : ''}`);
}

const SECRET = 'geheim-xyzzy-4711';   // typed in the tests below: must never appear in what the feature keeps

// ---------------------------------------------------------------------------------------------------------------
// The app's half

const noSwift = process.argv.includes('--no-swift');
if (!noSwift) {
  const { APP_SOURCES, APP_FRAMEWORKS } = await import('../app/macos/build.js');
  const bin = path.join(root, 'Handry');
  const compile = () => execFileSync('swiftc', ['-O', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13.0`, '-o', bin, ...APP_SOURCES, ...APP_FRAMEWORKS], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
  const helperBin = path.join(root, 'jevis-ax');
  // the two Swift programs build side by side
  await Promise.all([
    new Promise((resolve, reject) => spawn('swiftc', ['-O', '-o', helperBin, path.join(ROOT, 'hands', 'ax-helper', 'main.swift')], { stdio: 'ignore' }).on('exit', c => (c === 0 ? resolve() : reject(new Error('yardımcı derlenemedi'))))),
    new Promise((resolve, reject) => { try { compile(); resolve(); } catch (e) { reject(e); } })
  ]);

  await check('Uygulama: eşikler, işaretli olaylar, yankı, kısayollar, kendi pencereleri, onay kartı, işaretin NSEvent\'ten okunması, yield.json yalnız { at, kind } (Handry --test-yield)', () => {
    const r = spawnSync(bin, ['--test-yield', path.join(root, 'app-test')], { encoding: 'utf-8' });
    let out = {};
    try { out = JSON.parse(r.stdout.trim().split('\n').pop()); } catch {}
    const bad = Object.entries(out).filter(([, v]) => typeof v === 'string' && v !== 'ok' && !/^[0-9a-f]{16}$/.test(v));
    return { ok: r.status === 0 && out.ok === true && !bad.length && Object.keys(out).length >= 30, note: bad.map(([k, v]) => `${k}: ${v}`).join(' | ') || `${Object.keys(out).length} kontrol` };
  });

  await check('İşaret iki programda aynı sayı (yardımcı ve uygulama)', () => {
    const num = f => fs.readFileSync(path.join(ROOT, f), 'utf-8').match(/HANDRY_EVENT_MARK: Int64 = (0x[0-9A-Fa-f_]+)/)?.[1]?.replace(/_/g, '').toLowerCase();
    const a = num('hands/ax-helper/main.swift'), b = num('app/macos/Touch.swift');
    return { ok: Boolean(a) && a === b, note: `${a} · ${b}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // The helper (--simulate: the loops run, nothing is posted)

  const YIELD = file('yield.json'), STOP = file('STOP');
  const env = (extra = {}) => ({ ...process.env, JEVIS_HOME: HOME, ...extra });
  const json = text => { try { return JSON.parse(text); } catch { return { raw: text }; } };
  const helper = (args, extra = {}) => { const r = spawnSync(helperBin, args.map(String), { encoding: 'utf-8', env: env(extra) }); return { status: r.status, ...json(r.stdout) }; };
  /** A helper call acted on while it runs: { status, ...answer }. */
  const helperDuring = (args, delayMs, act, extra = {}) => new Promise(resolve => {
    const child = spawn(helperBin, args.map(String), { env: env(extra), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    const timer = setTimeout(act, delayMs);
    const kill = setTimeout(() => child.kill('SIGKILL'), 20000);
    child.on('exit', status => { clearTimeout(timer); clearTimeout(kill); resolve({ status, ...json(out) }); });
  });
  const touch = (at = Date.now(), kind = 'key') => fs.writeFileSync(YIELD, JSON.stringify({ at, kind }));
  const clean = () => { fs.rmSync(YIELD, { force: true }); fs.rmSync(STOP, { force: true }); };
  const longText = `${SECRET} ${'a'.repeat(1600)}`;
  const sim = (...rest) => ['type', '--simulate', '--pace-ms', '10', '--no-front-check', ...rest];

  await check('Yardımcının bastığı her olay işaretli: tuş, yazma, kaydırma, sürükleme (simülasyonda sayılır, hiçbiri gerçekten basılmaz)', () => {
    clean();
    const rs = [helper(['key', 'cmd+c', '--simulate']), helper(sim('merhaba')), helper(['scroll', -600, '--simulate']), helper(['drag', 10, 10, 120, 40, '--mods', 'alt', '--simulate', '--pace-ms', 1])];
    return { ok: rs.every(r => r.status === 0 && r.simulated && r.posted > 0 && r.marked === r.posted), note: rs.map(r => `${r.marked}/${r.posted}`).join(' ') };
  });

  await check('Yazarken yield.json (yardımcı başladıktan sonra yazılan) parçalar arasında durdurur: STOPPED, reason "user", çıkış 3, kaç karakter yazıldı; STOP dosyası yazılmaz', async () => {
    clean();
    const r = await helperDuring(sim(longText), 250, () => touch());
    const stopFile = fs.existsSync(STOP);
    return { ok: r.status === 3 && r.code === 'STOPPED' && r.reason === 'user' && r.typed > 0 && r.typed < r.total && r.released.length === 0 && !stopFile, note: `${r.typed}/${r.total} STOP var mı: ${stopFile}` };
  });

  await check('Sürüklerken: basılı sol tuş başlangıçta bırakılır, alt ve cmd son basılan önce kaldırılır', async () => {
    clean();
    const r = await helperDuring(['drag', 100, 100, 900, 700, '--mods', 'alt,cmd', '--simulate', '--pace-ms', 30], 350, () => touch(Date.now(), 'mouse'));
    return { ok: r.status === 3 && r.code === 'STOPPED' && r.reason === 'user' && JSON.stringify(r.released) === JSON.stringify(['leftMouseUp', 'keyUp:cmd', 'keyUp:alt']) && !fs.existsSync(STOP), note: JSON.stringify(r.released) };
  });

  await check('İnsan hızında kayan fare (glide) ve uzun kaydırma da aynı şekilde durur', async () => {
    clean();
    const g = await helperDuring(['glide', 6000, 6000, '--simulate', '--pace-ms', 12], 250, () => touch(Date.now(), 'mouse'), { JEVIS_HUMAN: '1' });
    clean();
    const s = await helperDuring(['scroll', -60000, '--simulate'], 60, () => touch(Date.now(), 'mouse'));
    return { ok: g.status === 3 && g.reason === 'user' && s.status === 3 && s.reason === 'user' && !fs.existsSync(STOP), note: `${g.reason} ${s.reason}` };
  });

  await check('Yardımcıdan eski bir yield.json (başlamadan önceki dokunuş) hiçbir şeyi durdurmaz; dosya yeni ama içindeki zaman eskiyse de durmaz', async () => {
    clean();
    touch(Date.now() - 60000);
    const old = helper(sim('hello 👍🏽 world'));
    // the file is rewritten after the start, but the touch itself is older than the start
    const stale = await helperDuring(sim('x'.repeat(300)), 80, () => touch(Date.now() - 60000));
    clean();
    return { ok: old.status === 0 && old.typed === 13 && stale.status === 0 && stale.typed === 300, note: `${old.typed}, ${stale.typed}` };
  });

  await check('Ayar kapalıyken (JEVIS_YIELD=off) dokunuş durdurmaz; sonraki komut normal çalışır (engellenmez)', async () => {
    clean();
    const off = await helperDuring(sim('y'.repeat(200)), 100, () => touch(), { JEVIS_YIELD: 'off' });
    // the touch above is before this start: the next command is not blocked by it
    const next = helper(sim('sonraki'));
    clean();
    return { ok: off.status === 0 && off.typed === 200 && next.status === 0 && next.typed === 7, note: `${off.typed}, ${next.typed}` };
  });

  await check('STOP dosyası yine "stop" nedeniyle durdurur (acil durdurma aynı kaldı)', async () => {
    clean();
    const r = await helperDuring(sim(longText), 250, () => fs.writeFileSync(STOP, JSON.stringify({ at: Date.now(), reason: 'test' })));
    clean();
    return { ok: r.status === 3 && r.reason === 'stop', note: `${r.reason}` };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The Node side

const desktop = await import('../hands/desktop.js');
const { callTool } = await import('../core/tools.js');
const userYield = await import('../core/yield.js');
const { direct } = await import('../guard/direct.js');
const loop = await import('../core/loop.js');
const { loopLine } = await import('../core/talk.js');
const { saveState } = await import('../core/config.js');

const FINDER = { app: 'Finder', pid: 100, bundleId: 'com.apple.finder', window: 'Belgeler', windowId: 7, bounds: { X: 200, Y: 100, Width: 800, Height: 600 } };
const seenCommands = [];
let helperScript = null;   // a function (args) → answer, or throws, for the next helper call
const fakeAnswer = args => {
  const [cmd] = args;
  seenCommands.push(cmd);
  if (helperScript) { const r = helperScript(args); if (r !== undefined) return r; }
  if (cmd === 'trusted') return { trusted: true };
  if (cmd === 'frontmost') return FINDER;
  if (cmd === 'apps') return { apps: [{ name: 'Finder', bundleId: 'com.apple.finder', pid: 100 }] };
  if (cmd === 'tree') return { app: 'Finder', pid: 100, bundleId: 'com.apple.finder', window: 'Belgeler', elements: [{ role: 'Button', name: 'Yenile', path: '0/3/1', x: 600, y: 120, w: 60, h: 24 }], texts: [], truncated: false };
  if (cmd === 'hit') return { found: true, role: 'Button', name: '', pid: 100, app: 'Finder' };
  if (cmd === 'press') return { ok: true, method: 'AXPress' };
  return { ok: true };
};
desktop.useFakeHelper(fakeAnswer);
const fake = { t: 5_000_000_000_000, onSleep: null };
userYield.useYieldClock({ now: () => fake.t, sleep: async ms => { fake.t += ms; fake.onSleep?.(); } });
const touchAt = (at, kind = 'key') => fs.writeFileSync(file('yield.json'), JSON.stringify({ at, kind }));
const reset = () => {
  for (const f of ['yield.json', 'yield-ack.json', 'input.json', 'yield-setting.json', 'STOP']) fs.rmSync(file(f), { force: true });
  seenCommands.length = 0; helperScript = null; fake.onSleep = null; process.env.JEVIS_YIELD = ''; delete process.env.JEVIS_YIELD;
};
const text = r => r.content.map(c => c.text).join('\n');
const FRESH = () => saveState({ shot: { app: 'Finder', pid: 100, windowId: null, area: { x: 0, y: 0, w: 1440, h: 900 }, image: { w: 1440, h: 900 }, at: Date.now() } });

await check('Yardımcı komutları girdi sinyalini yazar: tuş ve yazma "key", tıklama ve sürükleme "mouse", okuma yazmaz; bitince en geç 6 sn izlemeye devam eder', async () => {
  reset();
  const seen = {};
  helperScript = args => { seen[args[0]] = readJson('input.json'); };
  await desktop.key('right');
  await desktop.type('merhaba', {}).catch(() => {});
  const afterKey = readJson('input.json');
  await desktop.apps();
  fs.rmSync(file('input.json'), { force: true });
  helperScript = null;
  await desktop.apps();
  const none = readJson('input.json');
  const k = seen.key, ty = seen.type;
  const kinds = ['click', 'glide', 'scroll', 'drag', 'key', 'type', 'setvalue', 'press', 'pressat', 'activate', 'tree', 'frontmost', 'windows', 'screen'].map(c => `${c}:${userYield.inputKind(c)}`).join(' ');
  return { ok: kinds === 'click:mouse glide:mouse scroll:mouse drag:mouse key:key type:key setvalue:key press:press pressat:press activate:press tree:null frontmost:null windows:null screen:null' && k?.kind === 'key' && k.until > k.at + 6000 && afterKey && afterKey.until - afterKey.at <= 6000 + 5 && !none && (!ty || ty.kind === 'key'), note: `${JSON.stringify(k)} → ${JSON.stringify(afterKey)} · okuma: ${JSON.stringify(none)}` };
});

await check('Yardımcı "dokundun" diye durursa araç hatası iki dilde açık: ne yazıldı, tutulanlar bırakıldı, ekrana yeniden bak; acil durdurma değil', () => {
  reset();
  touchAt(fake.t - 100, 'key');
  const tr = desktop._helperError({ code: 'STOPPED', reason: 'user', typed: 12, total: 80 });
  touchAt(fake.t - 100, 'mouse');
  process.env.JEVIS_LANG = 'en';
  const en = desktop._helperError({ code: 'STOPPED', reason: 'user', typed: 12, total: 80 });
  process.env.JEVIS_LANG = 'tr';
  const stop = desktop._helperError({ code: 'STOPPED', reason: 'stop' });
  return {
    ok: tr.code === 'USER_TOOK_OVER' && /klavyeyi kullandı/.test(tr.message) && /80 karakterin 12/.test(tr.message) && /ekrana yeniden bak/.test(tr.message)
      && en.code === 'USER_TOOK_OVER' && /used the mouse/.test(en.message) && /12 of 80/.test(en.message) && /Look at the screen again/.test(en.message)
      && stop.code === 'STOPPED' && /acil durdurma/.test(stop.message) && !fs.existsSync(file('STOP')),
    note: `${tr.message}\n${en.message}`
  };
});

await check('Yazma yarıda kesilince callTool kullanıcıya açık hata verir, STOP dosyası yazılmaz, bir sonraki komut engellenmez', async () => {
  reset();
  FRESH();
  helperScript = args => { if (args[0] === 'type') throw desktop._helperError({ code: 'STOPPED', reason: 'user', typed: 5, total: 20 }); };
  const first = await callTool('desktop_type', { text: SECRET });
  const stopFile = fs.existsSync(file('STOP'));
  helperScript = null;
  const next = await callTool('desktop_key', { keys: 'right' });
  return { ok: first.isError && /kullandı, o yüzden durdum/.test(text(first)) && /20 karakterin 5/.test(text(first)) && !stopFile && !next.isError, note: text(first).slice(0, 150) };
});

await check('Dokunuştan sonra modelin sıradaki girdi aracı kullanıcı 1,5 sn durulana kadar bekler (en çok 10 sn), sonra notla devam eder; not bir kez söylenir', async () => {
  reset();
  FRESH();
  const t0 = fake.t;
  touchAt(fake.t - 200, 'key');
  const r = await callTool('desktop_key', { keys: 'right' });
  const waited = fake.t - t0;
  const ack = readJson('yield-ack.json');
  const again = await callTool('desktop_key', { keys: 'left' });
  return { ok: !r.isError && /Kullanıcı klavyeyi kullandı; devam etmeden önce ekrana yeniden bak/.test(text(r)) && waited >= 1200 && waited <= 1700 && ack?.at === t0 - 200 && !/Kullanıcı klavyeyi/.test(text(again)) && seenCommands.includes('key'), note: `${waited} ms beklendi · ${text(r).slice(-90)}` };
});

await check('Kullanıcı o sırada hâlâ dokunuyorsa süre uzar; 10 sn\'yi geçerse araç hiçbir şey yapmadan döner ve modele durup kısaca söylemesini söyler', async () => {
  reset();
  FRESH();
  const t0 = fake.t;
  touchAt(fake.t - 100, 'mouse');
  fake.onSleep = () => touchAt(fake.t, 'mouse');          // the user never stops
  const r = await callTool('desktop_click_at', { x: 700, y: 400, description: 'boş alan' });
  const waited = fake.t - t0;
  const acted = seenCommands.some(c => ['click', 'press', 'pressat'].includes(c));
  const noAck = readJson('yield-ack.json');
  // goes on once they stop
  fake.onSleep = null;
  fake.t += 2000;
  const later = await callTool('desktop_key', { keys: 'right' });
  return { ok: r.isError && /kullanmaya devam ediyor/.test(text(r)) && /kullanıcıya kısaca söyle/.test(text(r)) && waited >= 10000 && waited <= 10300 && !acted && !noAck && !later.isError && /Kullanıcı fareyi kullandı/.test(text(later)),
    note: `${waited} ms · ${text(r).slice(0, 120)}` };
});

await check('Kullanıcı zaten durulmuşsa (1,5 sn önce dokunmuş) beklemeden devam eder, yine de notla; erişilebilirlik basışı (desktop_click) de bekler', async () => {
  reset();
  FRESH();
  const t0 = fake.t;
  touchAt(fake.t - 5000, 'key');
  const r = await callTool('desktop_key', { keys: 'right' });
  const quick = fake.t - t0;
  touchAt(fake.t - 300, 'key');
  const t1 = fake.t;
  const press = await callTool('desktop_click', { target: 'Yenile' });
  return { ok: !r.isError && quick === 0 && /ekrana yeniden bak/.test(text(r)) && !press.isError && fake.t - t1 >= 1000 && seenCommands.includes('press'), note: `${quick} ms · basış ${fake.t - t1} ms` };
});

await check('Gerçek yardımcı yolu (yerine konan betik): dokunuş yardımcıyı keser, hata kullanıcıya yazılan ve yazılmayanla gelir, STOP yazılmaz; ayar kapalıyken yardımcıya "off" gider', async () => {
  reset();
  desktop.useFakeHelper(null);
  const target = path.join(root, 'stand-in-ax');
  try {
    fs.writeFileSync(target, `#!/bin/sh
echo "$JEVIS_YIELD" > "$JEVIS_HOME/helper-env.txt"
case "$1" in
  trusted) echo '{"trusted":true}';;
  type) trap 'echo "{\\"error\\":\\"x\\",\\"code\\":\\"STOPPED\\",\\"reason\\":\\"signal\\",\\"typed\\":3,\\"total\\":9,\\"released\\":[]}"; exit 3' TERM
        sleep 4 >/dev/null 2>&1 & wait $!
        echo '{"ok":true}';;
  *) echo '{"ok":true}';;
esac
`, { mode: 0o755 });
    desktop._useHelperPath(target);
    userYield.useYieldClock(null);
    const started = Date.now();
    setTimeout(() => fs.writeFileSync(file('yield.json'), JSON.stringify({ at: Date.now(), kind: 'key' })), 400);
    const err = await desktop._axWithin(20000, 'type', 'abc').then(() => null, e => e);
    const took = Date.now() - started;
    const envOn = fs.readFileSync(file('helper-env.txt'), 'utf-8').trim();
    const stopFile = fs.existsSync(file('STOP'));
    // the user's own short command runs through with a hand on the mouse; their dictated typing is still cut
    await direct(() => desktop._axWithin(20000, 'scroll', -100));
    const envShort = fs.readFileSync(file('helper-env.txt'), 'utf-8').trim();
    await direct(() => desktop._axWithin(20000, 'drag'));
    const envLong = fs.readFileSync(file('helper-env.txt'), 'utf-8').trim();
    // an old touch is not this run's
    fs.writeFileSync(file('yield-setting.json'), JSON.stringify({ enabled: false }));
    await desktop._axWithin(20000, 'scroll', -100);
    const envOff = fs.readFileSync(file('helper-env.txt'), 'utf-8').trim();
    return { ok: err?.code === 'USER_TOOK_OVER' && /9 karakterin 3/.test(err.message) && took < 2500 && took >= 350 && envOn === 'on' && envShort === 'off' && envLong === 'on' && envOff === 'off' && !stopFile, note: `${err?.code} · ${took} ms · env ${envOn}/${envShort}/${envLong}/${envOff}` };
  } finally {
    desktop._useHelperPath(null);
    desktop.useFakeHelper(fakeAnswer);
    userYield.useYieldClock({ now: () => fake.t, sleep: async ms => { fake.t += ms; fake.onSleep?.(); } });
  }
});

await check('Kullanıcının kendi komutu (direct, hızlı yol) hiç bekletilmez; okuma, bakma ve ekran görüntüsü de beklemez', async () => {
  reset();
  FRESH();
  touchAt(fake.t - 100, 'key');
  const t0 = fake.t;
  const mine = await direct(() => callTool('desktop_key', { keys: 'right' }));
  const reads = [];
  for (const [name, args] of [['desktop_read', {}], ['desktop_windows', {}], ['desktop_apps', {}]]) reads.push(await callTool(name, args));
  const waited = fake.t - t0;
  return { ok: !mine.isError && waited === 0 && !/Kullanıcı klavyeyi/.test(text(mine)) && reads.every(r => !/Kullanıcı klavyeyi/.test(text(r))) && !readJson('yield-ack.json'), note: `${waited} ms beklendi` };
});

await check('Ayar kapalıyken (JEVIS_YIELD=off ya da menünün yield-setting.json\'u) ne sinyal yazılır ne beklenir; yardımcıya "off" gider', async () => {
  reset();
  FRESH();
  touchAt(fake.t - 100, 'key');
  process.env.JEVIS_YIELD = 'off';
  const t0 = fake.t;
  const a = await callTool('desktop_key', { keys: 'right' });
  const noSignal = !readJson('input.json');
  const offByEnv = !userYield.enabled() && fake.t === t0 && !/Kullanıcı klavyeyi/.test(text(a));
  delete process.env.JEVIS_YIELD;
  fs.writeFileSync(file('yield-setting.json'), JSON.stringify({ enabled: false }));
  const b = await callTool('desktop_key', { keys: 'left' });
  const offByMenu = !userYield.enabled() && fake.t === t0 && !/Kullanıcı klavyeyi/.test(text(b));
  fs.writeFileSync(file('yield-setting.json'), JSON.stringify({ enabled: true }));
  const onAgain = userYield.enabled();
  return { ok: noSignal && offByEnv && offByMenu && onAgain && userYield.touchedSince(0), note: `${noSignal} ${offByEnv} ${offByMenu} ${onAgain}` };
});

await check('Döngü dokunuşta biter: bir sonraki vuruş yapılmaz, "Durdum (sen fareye ya da klavyeye dokundun): N kez."; dokunmadıkça sürer', async () => {
  reset();
  const clock = {
    t: 1_000_000, q: [], now: () => clock.t,
    setTimeout(fn, ms) { const h = { fn, at: clock.t + ms }; clock.q.push(h); return h; },
    clearTimeout(h) { clock.q = clock.q.filter(x => x !== h); }
  };
  const advance = async ms => {
    const until = clock.t + ms;
    for (;;) {
      clock.q.sort((a, b) => a.at - b.at);
      const h = clock.q[0];
      if (!h || h.at > until) break;
      clock.q.shift();
      clock.t = Math.max(clock.t, h.at);
      await h.fn();
    }
    clock.t = until;
  };
  loop.useLoopClock(clock);
  const ends = [];
  const off = loop.onLoop(ev => { if (ev.type === 'end') ends.push(ev); });
  let beats = 0;
  loop.startLoop({ run: async () => { beats++; return { text: 'ok' }; }, everyMs: 600, label: 'test', stopped: () => false });
  await advance(2000);
  const going = beats;
  // an older touch (before the loop started) does not end it
  touchAt(1_000_000 - 5000, 'key');
  await advance(1200);
  const stillGoing = Boolean(loop.looping());
  touchAt(clock.t, 'mouse');
  const atTouch = beats;
  await advance(3000);
  const end = ends.at(-1);
  // a beat's tool that fails because the user took over ends it the same way
  loop.startLoop({ run: async () => { throw desktop._helperError({ code: 'STOPPED', reason: 'user' }); }, everyMs: 600, label: 'test2', stopped: () => false });
  fs.rmSync(file('yield.json'), { force: true });
  await advance(2000);
  const end2 = ends.at(-1);
  off();
  loop.useLoopClock(null);
  return { ok: going >= 3 && stillGoing && end?.reason === 'user_took_over' && beats === atTouch && !loop.looping() && loopLine(end) === `Durdum (sen fareye ya da klavyeye dokundun): ${atTouch} kez.` && end2?.reason === 'user_took_over' && !fs.existsSync(file('STOP')),
    note: `${going} vuruş · ${loopLine(end)} · ${end2?.reason}` };
});

await check('Doktor satırı: durum dosyası yok / açık / Girdi İzleme yok / Erişilebilirlik yok / ayar kapalı', () => {
  reset();
  fs.rmSync(file('yield-status.json'), { force: true });
  const none = userYield.doctorStatus();
  fs.writeFileSync(file('yield-status.json'), JSON.stringify({ state: 'on', listen: true }));
  const on = userYield.doctorStatus();
  fs.writeFileSync(file('yield-status.json'), JSON.stringify({ state: 'on', listen: false }));
  const noListen = userYield.doctorStatus();
  fs.writeFileSync(file('yield-status.json'), JSON.stringify({ state: 'off', reason: 'accessibility' }));
  const noAx = userYield.doctorStatus();
  fs.writeFileSync(file('yield-setting.json'), JSON.stringify({ enabled: false }));
  const off = userYield.doctorStatus();
  fs.rmSync(file('yield-status.json'), { force: true });
  return { ok: !none.on && on.on && /fare ve klavyene/.test(on.detail) && noListen.on && /Girdi İzleme/.test(noListen.detail) && !noAx.on && /Erişilebilirlik/.test(noAx.detail) && !off.on && /kapalı/.test(off.detail), note: [none, noListen, noAx].map(x => x.detail).join(' | ') };
});

await check('Dokunulanın hiçbir şeyi tutulmaz: yield / input / yield-ack dosyalarında sadece zaman ve tür; yazılan metin hiçbir yerde yok', async () => {
  // run a typing tool and a touch round, then look at every file the feature wrote and at the logs
  reset();
  FRESH();
  touchAt(fake.t - 100, 'key');
  await callTool('desktop_key', { keys: 'right' });
  helperScript = args => { if (args[0] === 'type') throw desktop._helperError({ code: 'STOPPED', reason: 'user', typed: 5, total: 20 }); };
  await callTool('desktop_type', { text: SECRET }).catch(() => {});
  const allowed = { 'yield.json': ['at', 'kind'], 'input.json': ['at', 'kind', 'until'], 'yield-ack.json': ['at'] };
  const keysOk = Object.entries(allowed).every(([f, keys]) => { const j = readJson(f); return !j || JSON.stringify(Object.keys(j).sort()) === JSON.stringify(keys); });
  const files = ['yield.json', 'input.json', 'yield-ack.json', 'yield-status.json'].filter(f => fs.existsSync(file(f)));
  const leak = files.filter(f => fs.readFileSync(file(f), 'utf-8').includes(SECRET));
  const swift = fs.readFileSync(path.join(ROOT, 'app', 'macos', 'Touch.swift'), 'utf-8');
  const noKeyLogging = !/characters\b|charactersIgnoringModifiers|\.characters/.test(swift.replace(/\/\/.*$/gm, ''));
  return { ok: keysOk && !leak.length && noKeyLogging && files.length >= 3, note: `${files.join(', ')}${leak.length ? ` · sızıntı: ${leak}` : ''}` };
});

await check('Menü öğesi iki dilde ve ayrıntılı ayarlarda; config varsayılanı açık; dosyalar CLAUDE ve rehberlerde', () => {
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf-8');
  const swift = read('app/macos/Handry.swift');
  const cfg = JSON.parse(read('handry.config.json'));
  return {
    ok: /case "yield": userTouch\.setEnabled\(on\)/.test(swift) && /data-app-switch="yield"/.test(fs.readFileSync(new URL('../app/public/index.html', import.meta.url), 'utf8')) && swift.includes('--test-yield') && cfg.yield?.enabled === true
      && /Ben dokununca dur/.test(read('docs/REHBER.md')) && /Stop when I touch it/.test(read('docs/GUIDE.md')),
    note: 'menü, config, rehberler'
  };
});

console.log(`\n${passed}/${total} geçti`);
fs.rmSync(root, { recursive: true, force: true });
process.exit(passed === total ? 0 : 1);
