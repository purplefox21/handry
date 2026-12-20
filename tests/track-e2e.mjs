// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Pinned labels that stay and follow (screen_draw pin / id / follow / remove; hands/overlay.js pinLabel …;
// app/macos/Track.swift). Two parts, neither touches the real screen:
//  1. The app's tracking, compiled to a temp folder and run as `Handry --test-track <dir>`: Vision's object tracker on
//     frames made in code (no window, no capture, no camera, no permission), the smoothing, lost → hidden after 1 s →
//     gone after 20 s on a made-up clock, faces to labels with made-up boxes, the board reading pins.json. It prints
//     how fast it is (Vision ms a frame, CPU at 15 frames a second, lag).
//  2. The Node side with a throwaway Handry home: pins.json and overlay.json contents, the same id replacing, the
//     text alone updated (a score), remove, the cap of 12, clear, the emergency stop, labels the app dropped told
//     once, a control target (stand-in desktop helper), and drawings without id/pin exactly as before.
// Usage: node tests/track-e2e.mjs [--no-swift]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-track-'));
const home = path.join(root, 'jevis');
fs.mkdirSync(home, { recursive: true });
Object.assign(process.env, { JEVIS_HOME: home, JEVIS_JEV: 'off', JEVIS_LANG: 'en', JEVIS_TALKER: 'off', JEVIS_TEST_CONFIRM: 'allow', JEVIS_TEST_OVERLAY_BG: '[255,255,255]', JEVIS_TEST_APP_RUNNING: '1', JEVIS_CALLER: 'Test · etiket' });

let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false, note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack?.split('\n').slice(0, 3).join(' ') || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${note}` : ''}`);
}

try {
  if (!process.argv.includes('--no-swift')) {
    const { APP_SOURCES, APP_FRAMEWORKS } = await import('../app/macos/build.js');
    const bin = path.join(root, 'Handry');
    await check('the app compiles (temp folder, -O, macOS 13 target)', () => {
      execFileSync('swiftc', ['-O', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13.0`, '-o', bin, ...APP_SOURCES, ...APP_FRAMEWORKS], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
      return fs.existsSync(bin);
    });
    let res = null;
    await check('Handry --test-track: tracker, smoothing, lost/found, faces to labels, board (made-up frames; no window, no capture)', () => {
      let out;
      try { out = execFileSync(bin, ['--test-track', path.join(root, 'board')], { encoding: 'utf-8', timeout: 60000 }); } catch (err) { out = err.stdout || ''; }
      res = JSON.parse(out.trim().split('\n').at(-1));
      const bad = Object.entries(res).filter(([, v]) => v && typeof v === 'object' && v.ok === false).map(([k, v]) => `${k}: ${JSON.stringify(v.info)}`);
      return { ok: res.ok === true, note: bad.join(' | ') };
    });
    if (res?.thing) {
      const t = res.thing.info, f = (n, d = 1) => Number(n).toFixed(d);
      console.log(`          thing: found ${f(t.foundRatio * 100, 0)}% · error ${f(t.rawErrorMeanPx)} px (p95 ${f(t.rawErrorP95Px)}) at ${f(t.speedPxPerFrame)} px/frame · Vision ${f(t.visionMsPerFrame)} ms/frame (≈ ${f(t.maxUpdatesPerSecond, 0)} updates/s possible) · CPU ${f(t.cpuMsPerFrame)} ms/frame ≈ ${f(t.cpuPercentAt15fps)}% of a core at 15 fps · added lag ≈ ${f(t.lagMsAt15fps)} ms (+ capture)`);
      console.log(`          face detector: ${f(res.faceSpeed?.info?.faceDetectMsPerFrame)} ms/frame on 640 × 400 (≈ ${f(res.faceSpeed?.info?.maxUpdatesPerSecond, 0)} updates/s possible)`);
      console.log(`          square removed: ${res.thingRemoved?.notFoundFrames}/${res.thingRemoved?.of} frames not found · drawn face: ${res.faceDetector?.detected} detected (face path unverified on a real face)`);
      console.log(`          lost/found: ${res.lostFound?.info?.phases?.join(' → ')}`);
    }
  }

  const overlay = await import('../hands/overlay.js');
  const desktop = await import('../hands/desktop.js');
  const { callTool } = await import('../core/tools.js');
  const { saveState } = await import('../core/config.js');
  const call = async (name, args) => { const r = await callTool(name, args); return { error: Boolean(r.isError), text: r.content.filter(c => c.type === 'text').map(c => c.text).join('\n') }; };
  const file = name => { try { return JSON.parse(fs.readFileSync(path.join(home, name), 'utf-8')); } catch { return null; } };
  const pins = () => file('pins.json')?.labels || [];
  const shapes = () => (file('overlay.json')?.shapes || []).filter(s => s.until > Date.now());
  const writeState = labels => fs.writeFileSync(path.join(home, 'pins-state.json'), JSON.stringify({ at: Date.now(), capture: 'ok', labels }));
  // the last screenshot: the whole 1440 × 900 screen at 2× (pixels → points: half)
  const shot = () => saveState({ shot: { app: 'Photo Booth', pid: 100, windowId: null, area: { x: 0, y: 0, w: 1440, h: 900 }, image: { w: 2880, h: 1800 }, at: Date.now() } });
  shot();

  await check('drawings without id or pin are as before: overlay.json only, no key, no pins.json', async () => {
    const r = await call('screen_draw', { shape: 'note', text: 'Bu bir not', x: 400, y: 300 });
    const r2 = await call('screen_draw', { shape: 'circle', note: 'burası', x: 800, y: 600 });
    const s = shapes();
    return { ok: !r.error && !r2.error && s.length === 2 && s.every(x => !('key' in x)) && s[0].kind === 'note' && s[1].kind === 'circle' && !fs.existsSync(path.join(home, 'pins.json')),
      note: `${r.text} | ${JSON.stringify(s.map(x => x.kind))}` };
  });

  await check('id without pin: the second drawing with the same id takes the first one\'s place', async () => {
    overlay.clear();
    await call('screen_draw', { shape: 'note', text: 'bir', x: 400, y: 300, id: 'ipucu' });
    await call('screen_draw', { shape: 'note', text: 'iki', x: 500, y: 300, id: 'ipucu' });
    const s = shapes();
    return { ok: s.length === 1 && s[0].text === 'iki' && s[0].key === 'ipucu' && Boolean(s[0].replaces), note: JSON.stringify(s) };
  });

  let first;
  await check('pin a face label: pins.json has it at the point (screenshot pixels → points), follow face, 30 min; no app answer → "will follow when found"', async () => {
    overlay.clear();
    const r = await call('screen_draw', { pin: true, id: 'ali', text: 'Ali', x: 1000, y: 600, follow: 'face' });
    const p = pins();
    first = p[0];
    const mins = (first.until - first.at) / 60000;
    return { ok: !r.error && p.length === 1 && first.id === 'ali' && first.text === 'Ali' && first.follow === 'face' && first.rect.x + first.rect.w / 2 === 500 && first.rect.y + first.rect.h / 2 === 300
      && Math.abs(mins - 30) < 0.1 && /will follow when found/.test(r.text) && shapes().length === 0, note: r.text };
  });

  await check('the app finds a face within ~300 ms: the result says so', async () => {
    // a stand-in for the app: answers 120 ms after the label is written
    const t = setTimeout(() => { const l = pins().find(x => x.id === 'ayse'); if (l) writeState({ ayse: { v: l.v, phase: 'shown', found: true, follow: 'face' } }); }, 120);
    const r = await call('screen_draw', { pin: true, id: 'ayse', text: 'Ayşe', x: 1800, y: 620, follow: 'face' });
    clearTimeout(t);
    return { ok: !r.error && /a face was found there/.test(r.text) && pins().length === 2, note: r.text };
  });

  await check('no face there: the result says it will follow one when found', async () => {
    const t = setTimeout(() => { const l = pins().find(x => x.id === 'top'); if (l) writeState({ top: { v: l.v, phase: 'searching', found: false, follow: 'thing' } }); }, 60);
    const r = await call('screen_draw', { pin: true, id: 'top', text: 'top', x: 1400, y: 900, w: 120, h: 120, follow: 'thing' });
    clearTimeout(t);
    const l = pins().find(x => x.id === 'top');
    return { ok: !r.error && /no thing there right now; it will follow one when found/.test(r.text) && l.rect.w === 60 && l.rect.h === 60, note: `${r.text} | ${JSON.stringify(l.rect)}` };
  });

  await check('no Screen Recording for the app: the label stays put, and the result says so', async () => {
    const t = setTimeout(() => fs.writeFileSync(path.join(home, 'pins-state.json'), JSON.stringify({ at: Date.now(), capture: 'denied', labels: {} })), 30);
    const r = await call('screen_draw', { pin: true, id: 'top', text: 'top', x: 1400, y: 900, follow: 'thing' });
    clearTimeout(t);
    return { ok: !r.error && /no Screen Recording permission/.test(r.text), note: r.text };
  });

  await check('the same id again replaces (one label, a new v) and says so', async () => {
    fs.rmSync(path.join(home, 'pins-state.json'), { force: true });
    const r = await call('screen_draw', { pin: true, id: 'ali', text: 'Ali', x: 1100, y: 640, follow: 'face' });
    const l = pins().filter(x => x.id === 'ali');
    return { ok: !r.error && l.length === 1 && l[0].v !== first.v && /replaced the label with the same id/.test(r.text), note: r.text };
  });

  await check('id + text alone: only the text changes (the score), place and v stay', async () => {
    const before = pins().find(x => x.id === 'ali');
    const r = await call('screen_draw', { id: 'ali', text: 'Ali 2' });
    const after = pins().find(x => x.id === 'ali');
    return { ok: !r.error && after.text === 'Ali 2' && after.v === before.v && JSON.stringify(after.rect) === JSON.stringify(before.rect) && /now says "Ali 2"/.test(r.text) && shapes().length === 0, note: r.text };
  });

  await check('updateLabel / pinnedLabels / removeLabel as plain functions', () => {
    const e = pins().find(x => x.id === 'ayse');
    writeState({ ayse: { v: e.v, phase: 'shown', found: true, follow: 'face' } });
    const u = overlay.updateLabel('ayse', { text: 'Ayşe 1' });
    const none = overlay.updateLabel('yok', { text: 'x' });
    const list = overlay.pinnedLabels();
    const p = overlay.pinLabel({ id: 'kale', text: 'Kale', x: 200, y: 200 });
    const gone = overlay.removeLabel('kale');
    const again = overlay.removeLabel('kale');
    return { ok: u?.text === 'Ayşe 1' && none === null && list.some(l => l.id === 'ayse' && l.state?.found === true) && p.id === 'kale' && p.dropped.length === 0 && gone === true && again === false && !pins().some(l => l.id === 'kale'),
      note: JSON.stringify(list.map(l => [l.id, l.text, l.state?.found])) };
  });

  await check('a text update for an id that is nowhere: not found (no new label made up)', async () => {
    const r = await call('screen_draw', { id: 'hayalet', text: '3' });
    return { ok: r.error && /There is no label "hayalet"/.test(r.text) && !pins().some(l => l.id === 'hayalet'), note: r.text };
  });

  await check('remove: the label goes; an unknown id is said so', async () => {
    const r = await call('screen_draw', { remove: 'top' });
    const r2 = await call('screen_draw', { remove: 'top' });
    return { ok: !r.error && /"top" was removed/.test(r.text) && /There is no label "top"/.test(r2.text) && !pins().some(l => l.id === 'top'), note: `${r.text} | ${r2.text}` };
  });

  await check(`at most ${overlay.PIN_MAX} labels: the 13th drops the oldest and says which`, async () => {
    overlay.clearPins();
    for (let i = 1; i <= 12; i++) overlay.pinLabel({ id: `n${i}`, text: `${i}`, x: 10 * i, y: 10 });
    const r = await call('screen_draw', { pin: true, id: 'n13', text: '13', x: 200, y: 200 });
    const ids = pins().map(l => l.id);
    return { ok: !r.error && ids.length === 12 && !ids.includes('n1') && ids.includes('n13') && /oldest went \(n1\)/.test(r.text) && /stays where it is/.test(r.text), note: r.text };
  });

  await check('labels the app dropped (lost for 20 s, window closed) are told once by the next call and leave the file', async () => {
    const [a, b] = pins();
    writeState({ [a.id]: { v: a.v, gone: 'lost' }, [b.id]: { v: b.v, gone: 'window' } });
    const r = await call('screen_draw', { id: 'n13', text: '14' });
    const r2 = await call('screen_draw', { id: 'n13', text: '15' });
    return { ok: !r.error && new RegExp(`"${a.id}" \\(what it followed was not seen for 20 s\\)`).test(r.text) && new RegExp(`"${b.id}" \\(its window closed\\)`).test(r.text)
      && !/Labels gone/.test(r2.text) && !pins().some(l => l.id === a.id || l.id === b.id), note: r.text };
  });

  await check('clicks and typing do not clear them; clear: true does (drawings and labels)', async () => {
    await call('screen_draw', { shape: 'note', text: 'geçici', x: 100, y: 100 });
    const r = await call('screen_draw', { clear: true });
    return { ok: !r.error && pins().length === 0 && shapes().length === 0, note: r.text };
  });

  await check('the emergency stop takes every label pinned before it', () => {
    overlay.pinLabel({ id: 'a', text: 'A', x: 50, y: 50 });
    fs.writeFileSync(path.join(home, 'STOP'), JSON.stringify({ at: Date.now() + 1, reason: 'test' }));
    const after = overlay.pinnedLabels();
    const told = overlay.goneLabels();
    fs.rmSync(path.join(home, 'STOP'), { force: true });
    return { ok: after.length === 0 && told.length === 1 && told[0].reason === 'stopped', note: JSON.stringify(told) };
  });

  await check('a control target (desktop name): follow "control" by default, at the control\'s frame', async () => {
    desktop.useFakeHelper(args => {
      const [cmd] = args;
      if (cmd === 'trusted') return { trusted: true };
      if (cmd === 'frontmost') return { app: 'Finder', pid: 100, bundleId: 'com.apple.finder', window: 'Belgeler', windowId: 7, bounds: { X: 200, Y: 100, Width: 800, Height: 600 } };
      if (cmd === 'apps') return { apps: [{ name: 'Finder', bundleId: 'com.apple.finder', pid: 100 }] };
      if (cmd === 'tree') return { app: 'Finder', pid: 100, bundleId: 'com.apple.finder', window: 'Belgeler', elements: [{ role: 'Button', name: 'Yenile', path: '0/3/1', x: 600, y: 120, w: 60, h: 24 }], texts: [], truncated: false };
      return { ok: true };
    });
    const t = setTimeout(() => { const l = pins().find(x => x.id === 'btn'); if (l) writeState({ btn: { v: l.v, phase: 'shown', found: true, follow: 'control' } }); }, 50);
    const r = await call('screen_draw', { pin: true, id: 'btn', text: 'burada', desktop: 'Yenile' });
    clearTimeout(t);
    const l = pins().find(x => x.id === 'btn');
    return { ok: !r.error && l?.follow === 'control' && l.rect.x === 600 && l.rect.y === 120 && l.rect.w === 60 && /a control was found there/.test(r.text), note: `${r.text} | ${JSON.stringify(l)}` };
  });

  await check('a pinned label needs text; a pin without a place is refused', async () => {
    const r = await call('screen_draw', { pin: true, id: 'bos', x: 10, y: 10 });
    const r2 = await call('screen_draw', { pin: true, id: 'yersiz', text: 'x' });
    return { ok: r.error && r2.error && !pins().some(l => l.id === 'bos' || l.id === 'yersiz'), note: `${r.text} | ${r2.text}` };
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`\n${passed}/${total} passed`);
process.exit(passed === total ? 0 : 1);
