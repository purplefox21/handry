// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// What is visible on the screen (the helper's `visible`, hands/desktop.js › visible()): the user closed Steam's window
// with the red X, Steam stayed in front with no window and the desktop showed, but Handry kept saying "Steam açık".
//   - the helper (built into a temp folder; bin/jevis-ax is not touched) answers `visible` with the right keys and
//     types (only the window list is read: no picture, no accessibility walk; real windows vary, so only the shape);
//   - with a fake helper: the front app with no window, an empty list → desktop true, a failing helper → null,
//     an answer of the wrong shape → null, the 500 ms cache and one call for callers at the same time.
// No window title is printed. Nothing is captured, clicked or opened.
// Usage: node tests/visible-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-visible-'));
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_TALKER = 'off';
fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });

const desktop = await import('../hands/desktop.js');
const { ROOT } = await import('../core/config.js');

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

const isInt = v => Number.isInteger(v);
const isStr = v => typeof v === 'string';
function shapeProblems(v) {
  const bad = [];
  if (!v || typeof v !== 'object') return ['not an object'];
  const keys = Object.keys(v).sort().join(',');
  if (keys !== 'desktop,front,windows') bad.push(`keys ${keys}`);
  const f = v.front || {};
  if (Object.keys(f).sort().join(',') !== 'app,bundleId,pid,windows') bad.push(`front keys ${Object.keys(f).sort()}`);
  if (!isStr(f.app) || !isStr(f.bundleId) || !isInt(f.pid) || !isInt(f.windows) || f.windows < 0) bad.push('front types');
  if (!Array.isArray(v.windows) || v.windows.length > 12) bad.push('windows not a list of ≤ 12');
  for (const w of v.windows || []) {
    if (Object.keys(w).sort().join(',') !== 'app,bundleId,h,pid,title,w,x,y') bad.push(`window keys ${Object.keys(w).sort()}`);
    if (!isStr(w.app) || !isStr(w.bundleId) || !isInt(w.pid) || !isStr(w.title) || ![w.x, w.y, w.w, w.h].every(isInt)) bad.push('window types');
    if (w.w < 120 || w.h < 80) bad.push('window too small');
    if (w.bundleId === 'studio.purpfox.foxie' || ['com.apple.dock', 'com.apple.controlcenter', 'com.apple.notificationcenterui'].includes(w.bundleId)) bad.push(`left-out app listed: ${w.bundleId}`);
  }
  if (typeof v.desktop !== 'boolean' || v.desktop !== (v.windows?.length === 0)) bad.push('desktop flag');
  if (f.windows > (v.windows?.length ?? 0) && v.windows?.length < 12) bad.push('front.windows more than listed');
  return bad;
}

// ---------------------------------------------------------------------------------------------------------------
// 1. The real helper's answer: keys and types

const helper = path.join(root, 'jevis-ax');
await check('Yardımcı derleniyor; "visible" doğru alanlarla ve türlerle cevap veriyor (sadece pencere listesi)', () => {
  execFileSync('swiftc', ['-O', '-o', helper, path.join(ROOT, 'hands', 'ax-helper', 'main.swift')], { stdio: 'pipe' });
  execFileSync(helper, ['visible'], { encoding: 'utf8' }); // first start of a new binary is slow; the second is timed
  const t0 = process.hrtime.bigint();
  const v = JSON.parse(execFileSync(helper, ['visible'], { encoding: 'utf8' }));
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const bad = shapeProblems(v);
  return { ok: bad.length === 0, note: `${bad.join('; ') || 'alanlar doğru'} · önde ${v.front.app} (${v.front.windows} pencere) · ${v.windows.length} pencere: ${[...new Set(v.windows.map(w => w.app))].join(', ')} · masaüstü: ${v.desktop} · süreç ${ms.toFixed(0)} ms` };
});

// ---------------------------------------------------------------------------------------------------------------
// 2. desktop.visible() with a fake helper

const fake = { calls: 0, answer: null, fail: false };
desktop.useFakeHelper(args => {
  if (args[0] !== 'visible') return { ok: true };
  fake.calls++;
  if (fake.fail) throw new Error('helper crashed');
  return typeof fake.answer === 'function' ? fake.answer() : fake.answer;
});
const forget = () => sleep(550); // the 500 ms cache

await check('Steam önde ama penceresi yok, ekranda sadece masaüstü: front.windows 0, desktop true', async () => {
  fake.answer = { front: { app: 'Steam', bundleId: 'com.valvesoftware.steam', pid: 500, windows: 0 }, windows: [], desktop: true };
  const v = await desktop.visible();
  return { ok: v?.front?.app === 'Steam' && v.front.windows === 0 && v.desktop === true && v.windows.length === 0 && shapeProblems(v).length === 0, note: JSON.stringify(v) };
});

await check('Önde Steam yok ama Finder penceresi var: desktop false, pencere listesi aynen', async () => {
  await forget();
  fake.answer = { front: { app: 'Steam', bundleId: 'com.valvesoftware.steam', pid: 500, windows: 0 }, windows: [{ app: 'Finder', bundleId: 'com.apple.finder', pid: 456, title: '', x: 0, y: 25, w: 900, h: 600 }], desktop: false };
  const v = await desktop.visible();
  return { ok: v?.desktop === false && v.windows[0].app === 'Finder' && v.front.windows === 0, note: `${v?.windows.map(w => w.app)} · masaüstü ${v?.desktop}` };
});

await check('500 ms önbellek: hemen ikinci çağrı yardımcıyı çağırmıyor, aynı anda iki çağrı tek yardımcı çağrısı; 0,5 sn sonra yeniden', async () => {
  await forget();
  fake.calls = 0;
  let n = 0;
  fake.answer = () => ({ front: { app: 'Finder', bundleId: 'com.apple.finder', pid: 456, windows: 1 }, windows: [{ app: 'Finder', bundleId: 'com.apple.finder', pid: 456, title: '', x: 0, y: 25, w: 900, h: 600 }], desktop: false, n: ++n });
  const [a, b] = await Promise.all([desktop.visible(), desktop.visible()]);
  const c = await desktop.visible();
  const together = fake.calls;
  await forget();
  const d = await desktop.visible();
  return { ok: together === 1 && a === b && b === c && fake.calls === 2 && d.n === 2, note: `aynı anda + hemen: ${together} çağrı · 0,55 sn sonra: ${fake.calls}` };
});

await check('Yardımcı hata verirse null; yanlış biçimli cevap da null; sonra düzelince yine nesne', async () => {
  await forget();
  fake.fail = true;
  const a = await desktop.visible();
  fake.fail = false;
  await forget();
  fake.answer = { ok: true };
  const b = await desktop.visible();
  await forget();
  fake.answer = { error: 'x', code: 'ERROR' };
  const c = await desktop.visible();
  await forget();
  fake.answer = { front: { app: 'Finder', bundleId: 'com.apple.finder', pid: 456, windows: 0 }, windows: [], desktop: true };
  const d = await desktop.visible();
  return { ok: a === null && b === null && c === null && d?.desktop === true, note: `hata: ${a} · yanlış biçim: ${b} · hata nesnesi: ${c} · sonra: ${d?.front.app}` };
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
