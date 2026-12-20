// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Drag and drop (desktop_drag) without touching the real mouse:
//   - the helper is built to a throwaway folder and only asked for its plan (drag --dry-run): the events it would
//     post (pointer to the start, button down and held, eased steps through the waypoints, a pause over the
//     target, button up exactly there), the modifier keys, the limits (at most 8 waypoints, the move capped);
//   - in Node the helper is a stand-in (useFakeHelper): screenshot pixels map like desktop_click_at, a named
//     source/target uses the control's centre (also #dN), the Trash and another app ask first and "no" stops,
//     pixels alone don't make a question, an open confirmation dialog blocks it, the tool and its schema are
//     listed, the call is logged.
// Throwaway Handry home; no Jev, no real app, no click, no window, no sound.
// Usage: node tests/drag-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-drag-'));
const asked = path.join(root, 'asked.log');
Object.assign(process.env, { JEVIS_HOME: path.join(root, 'jevis'), JEVIS_JEV: 'off', JEVIS_LANG: 'tr', JEVIS_TALKER: 'off', JEVIS_TEST_CONFIRM: 'allow', JEVIS_TEST_CONFIRM_LOG: asked, JEVIS_CALLER: 'Test · sürükle' });
fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });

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

// ---------------------------------------------------------------------------------------------------------------
// The helper's plan (dry run: nothing is posted)

const HELPER = path.join(root, 'jevis-ax');
execFileSync('swiftc', ['-O', '-o', HELPER, path.join(ROOT, 'hands', 'ax-helper', 'main.swift')], { stdio: 'pipe' });
const plan = (...args) => {
  const r = spawnSync(HELPER, ['drag', ...args.map(String), '--dry-run'], { encoding: 'utf-8' });
  return { status: r.status, ...JSON.parse(r.stdout) };
};
const drags = p => p.events.filter(e => e.type === 'drag');
const MASK = { alt: 0x80000, cmd: 0x100000, shift: 0x20000, ctrl: 0x40000 };

try {
  await check('Yardımcının komut listesinde drag var', () => JSON.parse(execFileSync(HELPER, ['help'], { encoding: 'utf-8' })).commands.includes('drag'));

  await check('Düz sürükleme: başa gider, basar, en az 12 adım, tam hedefte bırakır', () => {
    const p = plan(100, 100, 130, 110);
    const ev = p.events, steps = drags(p), last = steps.at(-1), up = ev.find(e => e.type === 'up'), down = ev.find(e => e.type === 'down');
    const order = ev.map(e => e.type).join(' ');
    return { ok: p.dryRun && ev[0].type === 'move' && ev[0].x === 100 && ev[0].y === 100 && down.x === 100 && down.y === 100 && steps.length >= 12 && p.steps === steps.length
      && last.x === 130 && last.y === 110 && up.x === 130 && up.y === 110 && /^move down (drag )+up$/.test(order), note: `${steps.length} adım; ${order.slice(0, 60)}…` };
  });

  await check('Uzun sürüklemede adımlar ~12 noktalık, hareket 1,5 sn ile sınırlı; --ms ve --slow süreyi değiştirir', () => {
    const long = plan(0, 0, 3000, 0), short = plan(0, 0, 240, 0), ms = plan(0, 0, 240, 0, '--ms', 800), slow = plan(0, 0, 240, 0, '--slow');
    const gaps = drags(long).slice(1).map((e, i) => e.x - drags(long)[i].x);
    return { ok: long.steps >= 250 && long.moveMs <= 1500 && short.steps === 20 && short.moveMs === 160 && ms.moveMs === 800 && slow.moveMs === 480 && slow.holdMs === 360 && slow.pauseMs === 450 && Math.max(...gaps) < 40,
      note: `uzun ${long.steps} adım ${long.moveMs} ms, kısa ${short.moveMs} ms, --ms ${ms.moveMs}, --slow ${slow.moveMs}/${slow.holdMs}/${slow.pauseMs}` };
  });

  await check('Basılı tutma ve hedefte bekleme var (varsayılan 120 / 150 ms, değiştirilebilir)', () => {
    const d = plan(0, 0, 200, 0), c = plan(0, 0, 200, 0, '--hold', 300, '--pause', 400);
    const firstWait = p => drags(p)[0].wait, upWait = p => p.events.find(e => e.type === 'up').wait;
    return { ok: firstWait(d) >= 120 && upWait(d) === 150 && d.holdMs === 120 && firstWait(c) >= 300 && upWait(c) === 400, note: `${firstWait(d)}/${upWait(d)} · ${firstWait(c)}/${upWait(c)}` };
  });

  await check('Ara noktalardan sırayla, tam üstünden geçer', () => {
    const p = plan(0, 0, 300, 0, '--via', '100,100;200,-50;250,40');
    const marks = drags(p).map((e, i) => ({ ...e, i })).filter(e => e.via !== undefined);
    const want = [[100, 100], [200, -50], [250, 40]];
    return { ok: marks.length === 3 && marks.every((e, k) => e.via === k && e.x === want[k][0] && e.y === want[k][1]) && marks[0].i < marks[1].i && marks[1].i < marks[2].i && drags(p).at(-1).x === 300 && p.via.length === 3,
      note: marks.map(e => `${e.via}:(${e.x},${e.y})@${e.i}`).join(' ') };
  });

  await check('Tuşlar: önce basılır, sürükleme boyunca basılı, bırakınca kalkar', () => {
    const p = plan(0, 0, 50, 50, '--mods', 'option,cmd');
    const ev = p.events, both = MASK.alt | MASK.cmd;
    const downs = ev.filter(e => e.type === 'keyDown').map(e => e.key), ups = ev.filter(e => e.type === 'keyUp').map(e => e.key);
    const iDown = ev.findIndex(e => e.type === 'down'), iUp = ev.findIndex(e => e.type === 'up');
    const held = ev.filter(e => ['down', 'drag', 'up'].includes(e.type)).every(e => (e.flags & both) === both);
    return { ok: downs.join() === 'alt,cmd' && ups.join() === 'cmd,alt' && ev.findIndex(e => e.type === 'keyDown') < iDown && ev.findLastIndex(e => e.type === 'keyUp') > iUp && held && ev.at(-1).flags === 0 && p.modifiers.join() === 'alt,cmd',
      note: ev.filter(e => e.type.startsWith('key')).map(e => `${e.type} ${e.key} ${e.flags}`).join(', ') };
  });

  await check('9 ara nokta ve bilinmeyen tuş reddedilir (hiçbir şey planlanmaz)', () => {
    const nine = plan(0, 0, 10, 10, '--via', Array.from({ length: 9 }, (_, i) => `${i},${i}`).join(';'));
    const bad = plan(0, 0, 10, 10, '--mods', 'hyper');
    return { ok: nine.status === 1 && nine.code === 'BAD_ARGS' && /8/.test(nine.error) && !nine.events && bad.status === 1 && bad.code === 'BAD_ARGS', note: `${nine.error} · ${bad.error}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // Node with a stand-in helper

  const desktop = await import('../hands/desktop.js');
  const { callTool, TOOLS } = await import('../core/tools.js');
  const { saveState } = await import('../core/config.js');

  const FINDER = { app: 'Finder', pid: 100, bundleId: 'com.apple.finder', window: 'Belgeler', windowId: 7, bounds: { X: 200, Y: 100, Width: 800, Height: 600 } };
  const ELEMENTS = [
    { role: 'Row', name: 'rapor.pdf', path: '0/1/1', x: 300, y: 200, w: 120, h: 20 },
    { role: 'Row', name: 'Arşiv', path: '0/1/2', x: 300, y: 260, w: 120, h: 20 },
    { role: 'Row', name: 'Çöp Sepeti', path: '0/2/9', x: 40, y: 500, w: 100, h: 24 }
  ];
  let calls = [];
  let hits = () => ({ found: true, role: 'Row', name: '', pid: 100, app: 'Finder' });
  desktop.useFakeHelper(args => {
    calls.push(args);
    const [cmd, ...rest] = args;
    if (cmd === 'trusted') return { trusted: true };
    if (cmd === 'frontmost') return FINDER;
    if (cmd === 'apps') return { apps: [{ name: 'Finder', bundleId: 'com.apple.finder', pid: 100 }, { name: 'Mail', bundleId: 'com.apple.mail', pid: 200 }] };
    if (cmd === 'activate') return { ok: true };
    if (cmd === 'tree') return { app: 'Finder', pid: 100, bundleId: 'com.apple.finder', window: 'Belgeler', elements: ELEMENTS.map(e => ({ ...e })), texts: [], truncated: false };
    if (cmd === 'hit') return hits(Number(rest[0]), Number(rest[1]));
    if (cmd === 'drag' || cmd === 'click') return { ok: true, steps: 20, totalMs: 460 };
    return { ok: true };
  });
  const dragCall = () => calls.find(a => a[0] === 'drag');
  const call = async (name, args) => { calls = []; const r = await callTool(name, args); return { error: Boolean(r.isError), text: r.content.map(c => c.text).join('\n') }; };
  const questions = () => { try { return fs.readFileSync(asked, 'utf-8').trim().split('\n').filter(Boolean); } catch { return []; } };
  const SCREEN = { at: Date.now(), app: 'Finder', pid: 100, windowId: null, area: { x: 0, y: 0, w: 1440, h: 900 }, image: { w: 1400, h: 875 } };

  await check('desktop_drag araçlarda, düz ve anlaşılır şemayla', () => {
    const t = TOOLS.find(x => x.name === 'desktop_drag');
    const props = Object.keys(t?.inputSchema?.properties || {});
    const want = ['from', 'from_x', 'from_y', 'to', 'to_x', 'to_y', 'via', 'modifiers', 'app', 'slow'];
    return { ok: t && want.every(k => props.includes(k)) && t.inputSchema.additionalProperties === false && /desktop_read/.test(t.description) && /desktop_screenshot/.test(t.description) && /Trash/.test(t.description), note: props.join(', ') };
  });

  await check('Ekran görüntüsü pikselleri (tam ekran) desktop_click_at gibi çevrilir; ara noktalar da', async () => {
    saveState({ shot: { ...SCREEN, at: Date.now() } });
    const r = await call('desktop_drag', { from_x: 700, from_y: 437, to_x: 100, to_y: 50, via: [[350, 200]] });
    const a = dragCall();
    const s = desktop.shotToScreen(700, 437), e = desktop.shotToScreen(100, 50), v = desktop.shotToScreen(350, 200);
    return { ok: !r.error && a && +a[1] === s.x && +a[2] === s.y && +a[3] === e.x && +a[4] === e.y && a[a.indexOf('--via') + 1] === `${v.x},${v.y}` && !a.includes('--pid') && /Sürüklendi/.test(r.text), note: `${a?.join(' ')} · ${r.text.split('\n')[0]}` };
  });

  await check('Pencere görüntüsünde nokta pencerenin şimdiki yerine göre (desktop_click_at ile aynı), uygulama öne ve --pid', async () => {
    saveState({ shot: { at: Date.now(), app: 'Finder', pid: 100, windowId: 7, area: { x: 50, y: 50, w: 800, h: 600 }, image: { w: 1400, h: 1050 } } });
    await call('desktop_click_at', { x: 300, y: 210, description: 'boş alan' });
    const click = calls.find(a => a[0] === 'click');
    const r = await call('desktop_drag', { from_x: 300, from_y: 210, to_x: 1000, to_y: 800 });
    const a = dragCall();
    return { ok: !r.error && click && a && a[1] === click[1] && a[2] === click[2] && +a[1] === 200 + Math.round(300 * 800 / 1400) && a[a.indexOf('--pid') + 1] === '100', note: `tık ${click?.slice(1, 3)} · sürükle ${a?.slice(1, 5)}` };
  });

  await check('Adı verilen kaynak ve hedef: öğelerin ortası (#dN de)', async () => {
    const r = await call('desktop_drag', { from: 'rapor.pdf', to: 'Arşiv' });
    const a = dragCall();
    await call('desktop_read', {});
    const r2 = await call('desktop_drag', { from: '#d1', to: '#d2', modifiers: ['alt'] });
    const b = dragCall();
    const want = ['360', '210', '360', '270'];
    return { ok: !r.error && !r2.error && a && b && want.every((v, i) => a[i + 1] === v && b[i + 1] === v) && b[b.indexOf('--mods') + 1] === 'alt' && /rapor\.pdf/.test(r.text) && !questions().length,
      note: `${a?.join(' ')} · ${b?.join(' ')}` };
  });

  await check('Çöp Sepeti\'ne sürükleme sorulur; "hayır" deyince sürüklenmez', async () => {
    process.env.JEVIS_TEST_CONFIRM = 'deny';
    const before = questions().length;
    const r = await call('desktop_drag', { from: 'rapor.pdf', to: 'Çöp Sepeti' });
    process.env.JEVIS_TEST_CONFIRM = 'allow';
    const q = questions().slice(before);
    return { ok: r.error && /izin vermedi/.test(r.text) && !dragCall() && q.length === 1 && /silinir/.test(q[0]), note: r.text };
  });

  await check('Çöp Sepeti\'ne "evet" deyince sürüklenir ve onay sonuçta yazar', async () => {
    const before = questions().length;
    const r = await call('desktop_drag', { from: 'rapor.pdf', to: 'Çöp Sepeti' });
    return { ok: !r.error && dragCall() && questions().length === before + 1 && /onayladı/.test(r.text), note: r.text };
  });

  await check('Bitiş noktasının altında Dock\'taki Çöp Sepeti varsa (sadece pikseller) yine sorulur', async () => {
    saveState({ shot: { ...SCREEN, at: Date.now() } });
    hits = (x, y) => (y > 800 ? { found: true, role: 'DockItem', name: 'Çöp Sepeti', pid: 300, app: 'Dock' } : { found: true, role: 'Row', name: 'rapor.pdf', pid: 100, app: 'Finder' });
    process.env.JEVIS_TEST_CONFIRM = 'deny';
    const before = questions().length;
    const r = await call('desktop_drag', { from_x: 300, from_y: 200, to_x: 1300, to_y: 860 });
    process.env.JEVIS_TEST_CONFIRM = 'allow';
    return { ok: r.error && /izin vermedi/.test(r.text) && !dragCall() && questions().length === before + 1, note: r.text };
  });

  await check('Adı verilen dosya başka bir uygulamaya (Mail) bırakılacaksa sorulur', async () => {
    hits = (x, y) => (x > 1000 ? { found: true, role: 'TextArea', name: 'İleti', pid: 200, app: 'Mail' } : { found: true, role: 'Row', name: 'rapor.pdf', pid: 100, app: 'Finder' });
    process.env.JEVIS_TEST_CONFIRM = 'deny';
    const before = questions().length;
    const r = await call('desktop_drag', { from: 'rapor.pdf', to_x: 1300, to_y: 300 });
    process.env.JEVIS_TEST_CONFIRM = 'allow';
    const q = questions().slice(before);
    return { ok: r.error && !dragCall() && q.length === 1 && /Mail/.test(q[0]), note: q[0] };
  });

  await check('Sadece piksellerle (iki uç farklı uygulamada görünse de) tahmin yok, soru yok', async () => {
    const before = questions().length;
    const r = await call('desktop_drag', { from_x: 300, from_y: 200, to_x: 1300, to_y: 300 });
    return { ok: !r.error && dragCall() && questions().length === before, note: r.text.split('\n')[0] };
  });

  await check('Onay penceresi açıkken ekrana dokunmaz', async () => {
    const file = path.join(process.env.JEVIS_HOME, 'confirming.json');
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, until: Date.now() + 60000 }));
    const r = await call('desktop_drag', { from: 'rapor.pdf', to: 'Arşiv' });
    fs.rmSync(file);
    return { ok: r.error && /onay penceresi açık/.test(r.text) && !calls.length, note: r.text };
  });

  await check('Eksik uç, 9 ara nokta ve görüntüsüz piksel reddedilir; hiçbir şey sürüklenmez', async () => {
    const missing = await call('desktop_drag', { from: 'rapor.pdf' });
    saveState({ shot: { ...SCREEN, at: Date.now() } });
    const nine = await call('desktop_drag', { from_x: 1, from_y: 1, to_x: 5, to_y: 5, via: Array.from({ length: 9 }, (_, i) => [i, i]) });
    saveState({ shot: null });
    const noShot = await call('desktop_drag', { from_x: 1, from_y: 1, to: 'Arşiv' });
    return { ok: missing.error && nine.error && /8/.test(nine.text) && noShot.error && /desktop_screenshot/.test(noShot.text) && !dragCall(), note: [missing.text, nine.text, noShot.text].join(' | ') };
  });

  await check('Her çağrı kayda yazılıyor (callTool), ek bir şey gerekmiyor', () => {
    const dir = path.join(process.env.JEVIS_HOME, 'logs');
    const lines = fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf-8').trim().split('\n')).map(l => JSON.parse(l)).filter(e => e.tool === 'desktop_drag');
    return { ok: lines.length >= 8 && lines.some(e => e.ok) && lines.some(e => !e.ok), note: `${lines.length} kayıt` };
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
