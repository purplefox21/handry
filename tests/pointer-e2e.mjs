// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry's pointer signal: every desktop action that moves or presses the real mouse writes ~/.jevis/mouse.json
// { at, until, kind, x, y } just before the helper acts (the app shows Handry's purple pointer meanwhile,
// app/macos/Cursor.swift); keyboard-only actions and reads don't. Throwaway Handry home, a stand-in helper
// (useFakeHelper): no real mouse, key, window or sound; Jev off.
// The app part: Handry compiled to the temp folder (never dist/, never installed), then `--test-pointer` (the state
// machine, windowless) and `--render-pointer` (the pointer drawn offscreen into a PNG, the launch video's look).
// Usage: node tests/pointer-e2e.mjs [--no-swift]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-pointer-'));
Object.assign(process.env, { JEVIS_HOME: path.join(root, 'jevis'), JEVIS_JEV: 'off', JEVIS_LANG: 'tr', JEVIS_TALKER: 'off', JEVIS_TEST_CONFIRM: 'allow', JEVIS_TEST_CONFIRM_LOG: path.join(root, 'asked.log'), JEVIS_CALLER: 'Test · imleç' });
fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });
const SIGNAL = path.join(process.env.JEVIS_HOME, 'mouse.json');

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

try {
  const desktop = await import('../hands/desktop.js');
  const { callTool } = await import('../core/tools.js');
  const { saveState } = await import('../core/config.js');

  const FINDER = { app: 'Finder', pid: 100, bundleId: 'com.apple.finder', window: 'Belgeler', windowId: 7, bounds: { X: 200, Y: 100, Width: 800, Height: 600 } };
  const ELEMENTS = [
    { role: 'Row', name: 'rapor.pdf', path: '0/1/1', x: 300, y: 200, w: 120, h: 20 },
    { role: 'Row', name: 'Arşiv', path: '0/1/2', x: 300, y: 260, w: 120, h: 20 },
    { role: 'Button', name: 'Yenile', path: '0/3/1', x: 600, y: 120, w: 60, h: 24 }
  ];
  const read = () => { try { return JSON.parse(fs.readFileSync(SIGNAL, 'utf-8')); } catch { return null; } };
  let seen = {};          // helper command → mouse.json as it was when the helper was asked
  let pressMethod = 'AXPress';
  desktop.useFakeHelper(args => {
    const [cmd] = args;
    seen[cmd] = { signal: read(), at: Date.now() };
    if (cmd === 'trusted') return { trusted: true };
    if (cmd === 'frontmost') return FINDER;
    if (cmd === 'apps') return { apps: [{ name: 'Finder', bundleId: 'com.apple.finder', pid: 100 }] };
    if (cmd === 'tree') return { app: 'Finder', pid: 100, bundleId: 'com.apple.finder', window: 'Belgeler', elements: ELEMENTS.map(e => ({ ...e })), texts: [], truncated: false };
    if (cmd === 'hit') return { found: true, role: 'Row', name: '', pid: 100, app: 'Finder' };
    if (cmd === 'press') return pressMethod === 'click' ? { ok: true, method: 'click', x: 630, y: 132 } : { ok: true, method: 'AXPress' };
    if (cmd === 'drag') return { ok: true, steps: 20, totalMs: 460 };
    return { ok: true };
  });
  const call = async (name, args) => { seen = {}; fs.rmSync(SIGNAL, { force: true }); const r = await callTool(name, args); return { error: Boolean(r.isError), text: r.content.map(c => c.text).join('\n') }; };
  const sane = (s, kind, before) => s && s.kind === kind && s.at >= before - 5 && s.until > s.at + 1200 && s.until - s.at < 15000;
  const SCREEN = { app: 'Finder', pid: 100, windowId: null, area: { x: 0, y: 0, w: 1440, h: 900 }, image: { w: 1440, h: 900 } };

  await check('desktop_click_at: mouse.json tıktan önce yazılır (click, nokta, makul until); bitince en geç 1,2 sn sonra biter', async () => {
    saveState({ shot: { ...SCREEN, at: Date.now() } });
    const before = Date.now();
    const r = await call('desktop_click_at', { x: 700, y: 400, description: 'boş alan' });
    const s = seen.click?.signal, after = read();
    return { ok: !r.error && sane(s, 'click', before) && s.x === 700 && s.y === 400 && after && after.until <= Date.now() + 1200 && after.at === s.at,
      note: `${JSON.stringify(s)} · sonra until-şimdi ${after ? after.until - Date.now() : '?'} ms` };
  });

  await check('desktop_drag: sürüklemeden önce drag, başlangıç noktasıyla', async () => {
    const before = Date.now();
    const r = await call('desktop_drag', { from: 'rapor.pdf', to: 'Arşiv' });
    const s = seen.drag?.signal;
    return { ok: !r.error && sane(s, 'drag', before) && s.x === 360 && s.y === 210 && s.until - s.at >= 2500, note: JSON.stringify(s) };
  });

  await check('desktop_scroll: imleç pencerenin ortasına gider, scroll', async () => {
    const before = Date.now();
    const r = await call('desktop_scroll', { direction: 'down' });
    const s = seen.scroll?.signal;
    return { ok: !r.error && sane(s, 'scroll', before) && s.x === 600 && s.y === 400, note: JSON.stringify(s) };
  });

  await check('Adıyla basma: erişilebilirlikle basınca fare yok, mouse.json yazılmaz; tıkla basınca sonradan click', async () => {
    pressMethod = 'AXPress';
    const a = await call('desktop_click', { target: 'Yenile' });
    const none = read();
    pressMethod = 'click';
    const b = await call('desktop_click', { target: 'Yenile' });
    const s = read();
    pressMethod = 'AXPress';
    return { ok: !a.error && !b.error && seen.press && !none && s && s.kind === 'click' && s.x === 630 && s.until > Date.now(), note: `${a.text.split('\n')[0]} · ${JSON.stringify(s)}` };
  });

  await check('Tuşa basma ve yazma fareye dokunmaz: mouse.json yok', async () => {
    const k = await call('desktop_key', { keys: 'cmd+c' });
    const k2 = read(), pressed = Boolean(seen.key);
    const t = await call('desktop_type', { text: 'merhaba' });
    return { ok: !k.error && !t.error && pressed && seen.type && !k2 && !read(), note: `${k.text.split('\n')[0]} · ${t.text.split('\n')[0]}` };
  });

  await check('mouseUse: hangi yardımcı komutu fareyi kullanır', () => {
    const u = desktop.mouseUse;
    const ok = u(['click', '10', '20']).kind === 'click' && u(['glide', '1', '2']).kind === 'move' && u(['drag', '1', '2', '3', '4', '--slow']).ms > u(['drag', '1', '2', '3', '4']).ms
      && u(['scroll', '-300', '0', '--at', '5,6']).x === 5 && u(['scroll', '-300', '0']) === null
      && ['key', 'type', 'tree', 'press', 'pressat', 'hit', 'setvalue', 'focus', 'capture'].every(c => u([c, 'x']) === null)
      && u(['click', '1', '2'], true).ms > u(['click', '1', '2']).ms;
    return { ok, note: JSON.stringify(u(['drag', '1', '2', '3', '4'])) };
  });

  if (!process.argv.includes('--no-swift')) {
    const { APP_SOURCES, APP_FRAMEWORKS } = await import('../app/macos/build.js');
    const bin = path.join(root, 'Handry');
    await check('uygulama derlenir (geçici klasör, -O, macOS 13)', () => {
      execFileSync('swiftc', ['-O', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13.0`, '-o', bin, ...APP_SOURCES, ...APP_FRAMEWORKS], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
      return fs.existsSync(bin);
    });
    const run = args => { try { return execFileSync(bin, args, { encoding: 'utf-8', timeout: 60000 }); } catch (err) { return err.stdout || ''; } };
    await check('Handry --test-pointer: off / mouse / always durumları, tick bir kez, gizle-göster dengeli (penceresiz)', () => {
      const res = JSON.parse(run(['--test-pointer', path.join(root, 'pointer')]).trim().split('\n').at(-1));
      return { ok: res.ok === true, note: ['off', 'mouse', 'always'].map(m => `${m}: ${res[m]?.states?.join('→')}`).join(' · ') };
    });
    await check('Handry --render-pointer: imleç ekrana değil PNG\'ye çizilir (2×; normal, basılı, halka; açık ve koyu zemin)', () => {
      const out = path.join(root, 'pointer.png');
      const res = JSON.parse(run(['--render-pointer', out]).trim().split('\n').at(-1));
      const png = fs.existsSync(out) ? fs.readFileSync(out) : Buffer.alloc(0);
      const sig = png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const w = png.length > 24 ? png.readUInt32BE(16) : 0, h = png.length > 24 ? png.readUInt32BE(20) : 0;
      // the cell is one pointer panel: 38 pt arrow, pad 34 → 73 × 84 pt; 3 × 2 cells at 2×
      const ok = res.ok === true && sig && w === 438 && h === 336 && res.width === w && res.height === h && png.length > 4000;
      return { ok, note: `${w} × ${h} px, ${png.length} bayt, hücre ${res.cell?.join(' × ')} pt` };
    });
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
