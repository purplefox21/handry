// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The approval card (S20-F): another program or AI agent on the Mac must not be able to press "Yes".
//   1. the card's own decision (guard/dialog/main.swift › decidePress), fed made-up event facts through `--test-decide`
//      (the card is compiled to a temporary folder; no window is made, no event is posted, nothing is shown);
//   2. guard/confirm.js with stand-in card programs (shell scripts): the card's answer, a card killed while it was up counts
//      as "no" and never falls back to the AppleScript dialog, a card that can't start does (and the log says so), the card's
//      process id goes into confirming.json, the refusal line reaches the card in the language Handry speaks, the card's
//      refusals are logged;
//   3. the hands (hands/desktop.js): with confirming.json present every acting function refuses, and the card's app and window
//      are never listed, read or pressed; after an approval the same front app / window / named control is checked again
//      (changed → nothing pressed, a clear result).
// Throwaway Handry home; a stand-in for the desktop helper; a stand-in `osascript` first in PATH. No real window, event, key,
// mouse, picture or sound; no Keychain; the real app is not started. Usage: node tests/card-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-card-'));
const home = path.join(root, 'jevis');
const bins = path.join(root, 'bin');
const asked = path.join(root, 'asked.log');
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(bins, { recursive: true });
Object.assign(process.env, {
  JEVIS_HOME: home, JEVIS_JEV: 'off', JEVIS_LANG: 'en', JEVIS_TALKER: 'off', JEVIS_PILOT: 'off', JEVIS_SCREEN: 'off',
  JEVIS_CALLER: 'Test · card', PATH: `${bins}:${process.env.PATH}`
});
delete process.env.JEVIS_TEST_CONFIRM;

let passed = 0;
let total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 6).join('\n            ')}` : ''}`);
}
const script = (name, body) => { const f = path.join(bins, name); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logText = () => { const dir = path.join(home, 'logs'); try { return fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf-8')).join('\n'); } catch { return ''; } };

// ---------------------------------------------------------------------------------------------------------------
// 1. The card's decision

const here = path.dirname(new URL(import.meta.url).pathname);
const cardBin = path.join(root, 'handry-dialog');
let compiled = true;
try { execFileSync('swiftc', ['-O', '-o', cardBin, path.join(here, '..', 'guard', 'dialog', 'main.swift')], { stdio: 'pipe', timeout: 240000 }); } catch (err) { compiled = false; console.log(`swiftc: ${String(err.stderr || err.message).slice(0, 400)}`); }

const decide = rows => execFileSync(cardBin, ['--test-decide'], { input: rows.map(r => JSON.stringify(r)).join('\n') + '\n', encoding: 'utf-8', timeout: 20000 }).trim().split('\n');
const hw = { pid: 0, state: 1, hasEvent: true, sinceShownMs: 900 };

await check('Kart derlenir ve --test-decide pencere açmadan cevap verir', () => {
  if (!compiled) return false;
  const out = decide([{ role: 'no', via: 'mouse', ...hw }]);
  return { ok: out.length === 1 && out[0] === 'answer', note: out.join(' | ') };
});

await check('"Evet" ve "Bu sitede hep": gerçek donanım tıklaması geçer (pid 0; kaynak durumu ne olursa olsun, yanlış çıkarsa kullanıcıyı kilitlemesin)', () => {
  const out = decide([{ role: 'yes', via: 'mouse', ...hw, state: 0 }, { role: 'always', via: 'key', ...hw, state: -1 }, { role: 'yes', via: 'mouse', ...hw }, { role: 'always', via: 'mouse', ...hw }, { role: 'yes', via: 'key', ...hw }, { role: 'always', via: 'key', ...hw }]);
  return { ok: out.every(o => o === 'answer'), note: out.join(' | ') };
});

await check('Başka bir programın gönderdiği olay (pid ≠ 0) "Evet"i onaylamaz', () => {
  const rows = [
    { role: 'yes', via: 'mouse', ...hw, pid: 4242 },
    { role: 'always', via: 'mouse', ...hw, pid: 1 },
    { role: 'yes', via: 'mouse', ...hw, pid: 4242, state: 1 }, // it may claim the HID state
    { role: 'yes', via: 'key', ...hw, pid: 777 },
    { role: 'always', via: 'key', ...hw, pid: 777, state: 0 }
  ];
  const out = decide(rows);
  return { ok: out.every(o => o === 'refuse:synthetic'), note: out.join(' | ') };
});

await check('Erişilebilirlik basışı (olay yok) ve performClick "Evet"i onaylamaz; "Hayır" onaylanır', () => {
  const out = decide([
    { role: 'yes', via: 'accessibility', hasEvent: false, sinceShownMs: 900 },
    { role: 'always', via: 'accessibility', hasEvent: false, sinceShownMs: 900 },
    { role: 'yes', via: 'perform', hasEvent: false, sinceShownMs: 900 },
    { role: 'yes', via: 'mouse', hasEvent: false, sinceShownMs: 900 },   // an NSEvent with no CGEvent behind it
    { role: 'no', via: 'accessibility', hasEvent: false, sinceShownMs: 900 },
    { role: 'no', via: 'perform', hasEvent: false },
    { role: 'no', via: 'mouse', pid: 4242, state: 0, hasEvent: true, sinceShownMs: 900 } // refusing is always safe
  ]);
  return { ok: out.join(',') === 'refuse:accessibility,refuse:accessibility,refuse:accessibility,refuse:no-event,answer,answer,answer', note: out.join(' | ') };
});

await check('İlk 250 ms: "Evet" yok sayılır (gerçek tıklama bile); "Hayır" hemen geçer', () => {
  const out = decide([
    { role: 'yes', via: 'mouse', ...hw, sinceShownMs: 0 },
    { role: 'yes', via: 'mouse', ...hw, sinceShownMs: 249 },
    { role: 'always', via: 'key', ...hw, sinceShownMs: 100 },
    { role: 'yes', via: 'mouse', ...hw, sinceShownMs: 250 },
    { role: 'no', via: 'mouse', ...hw, sinceShownMs: 0 }
  ]);
  return { ok: out.join(',') === 'ignore:early,ignore:early,ignore:early,answer,answer', note: out.join(' | ') };
});

await check('Kart açılırken zaten basılı olan tuş (başka pencereye giden Return) ve otomatik tekrar hiçbir şeye basmaz; Return "Hayır" demeye devam eder', () => {
  const out = decide([
    { role: 'yes', via: 'key', ...hw, keyHeld: true },
    { role: 'always', via: 'key', ...hw, isRepeat: true },
    { role: 'no', via: 'key', ...hw, keyHeld: true },     // a stray Return does not even say "no"
    { role: 'no', via: 'key', ...hw, isRepeat: true },
    { role: 'no', via: 'key', ...hw, sinceShownMs: 100 },
    { role: 'no', via: 'key', ...hw },                    // Return after the card has been up a while: today's behaviour, "no"
    { role: 'yes', via: 'key', ...hw }
  ]);
  return { ok: out.join(',') === 'ignore:held,ignore:repeat,ignore:held,ignore:repeat,ignore:early,answer,answer', note: out.join(' | ') };
});

await check('VoiceOver / Anahtar Denetimi açıkken erişilebilirlik basışı ve sentetik olay kabul edilir (ama ilk 250 ms ve eski tuş yine yok)', () => {
  const out = decide([
    { role: 'yes', via: 'accessibility', hasEvent: false, sinceShownMs: 900, assistive: true },
    { role: 'always', via: 'perform', hasEvent: false, sinceShownMs: 900, assistive: true },
    { role: 'yes', via: 'mouse', ...hw, pid: 5050, assistive: true },
    { role: 'yes', via: 'accessibility', hasEvent: false, sinceShownMs: 100, assistive: true },
    { role: 'yes', via: 'key', ...hw, keyHeld: true, assistive: true },
    { role: 'yes', via: 'accessibility', hasEvent: false, sinceShownMs: 900, assistive: false }
  ]);
  return { ok: out.join(',') === 'answer,answer,answer,ignore:early,ignore:held,refuse:accessibility', note: out.join(' | ') };
});

await check('Kaynakta: düğmelerde target/action yok, her basış Dialog.activate kapısından geçer, olay kaynağı alanları ve VoiceOver / Anahtar Denetimi okunur', () => {
  const src = fs.readFileSync(path.join(here, '..', 'guard', 'dialog', 'main.swift'), 'utf-8').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  return {
    ok: !/\.target\s*=/.test(src) && !/\.action\s*=/.test(src) && !/keyEquivalent\s*=/.test(src)
      && /override func accessibilityPerformPress/.test(src) && /override func performClick/.test(src) && /override func mouseUp/.test(src)
      && /eventSourceUnixProcessID/.test(src) && /eventSourceStateID/.test(src) && /isVoiceOverEnabled/.test(src) && /isSwitchControlEnabled/.test(src)
  };
});

// ---------------------------------------------------------------------------------------------------------------
// 2. guard/confirm.js with stand-in cards

const confirmMod = await import('../guard/confirm.js');
const confirming = path.join(home, 'confirming.json');
const lineFile = path.join(root, 'refused-line.txt');
const marker = path.join(root, 'osascript-called');
script('osascript', `touch "${marker}"\necho Yes`);
const useCard = file => { process.env.JEVIS_DIALOG_BIN = file; };
const ask = () => confirmMod.confirmAction('Test wants to do something.\n\nDo you allow it?', { timeoutSec: 20 });

await check('Kartın cevabı: "Yes" → onay; "No" → ret; hata ve zaman aşımı değil', async () => {
  useCard(script('card-yes', 'echo Yes'));
  const yes = await ask();
  useCard(script('card-no', 'echo No'));
  const no = await ask();
  useCard(script('card-timeout', 'echo timeout'));
  const timeout = await ask();
  return { ok: yes === true && no === false && timeout === false && !fs.existsSync(marker), note: JSON.stringify({ yes, no, timeout }) };
});

await check('Kart süreç numarası confirming.json\'a yazılır ve soru bitince dosya silinir', async () => {
  useCard(script('card-slow', 'sleep 1; echo No'));
  const pending = ask();
  let mark = null;
  for (let i = 0; i < 40 && !mark?.card; i++) { await sleep(50); try { mark = JSON.parse(fs.readFileSync(confirming, 'utf-8')); } catch {} }
  const during = { open: confirmMod.dialogOpen(), pids: confirmMod.cardPids() };
  await pending;
  return { ok: Boolean(mark?.card) && during.open && during.pids.length === 1 && during.pids[0] === mark.card && !fs.existsSync(confirming) && confirmMod.cardPids().length === 0, note: JSON.stringify({ mark, during }) };
});

await check('Çalışan kart öldürülürse (sinyal) cevap "hayır" sayılır ve AppleScript penceresine DÜŞÜLMEZ', async () => {
  fs.rmSync(marker, { force: true });
  useCard(script('card-killed', 'kill -9 $$'));
  const r = await ask();
  await sleep(100);
  return { ok: r === false && !fs.existsSync(marker) && /closed while the question was up/.test(logText()), note: `r=${r}; osascript çağrıldı: ${fs.existsSync(marker)}` };
});

await check('Kart hiç başlayamazsa (kullanım hatası 2 / dosya yok) AppleScript penceresi devreye girer ve kayıtta söylenir', async () => {
  fs.rmSync(marker, { force: true });
  useCard(script('card-usage', 'exit 2'));
  const a = await ask();
  const calledA = fs.existsSync(marker);
  fs.rmSync(marker, { force: true });
  useCard(path.join(root, 'no-such-card'));
  const b = await ask();
  const calledB = fs.existsSync(marker);
  const log = logText();
  return { ok: a === true && b === true && calledA && calledB && /AppleScript/.test(log) && /real click can't be checked/.test(log), note: JSON.stringify({ a, b, calledA, calledB }) };
});

await check('Kart reddedilen basışları stderr\'e yazar; kayıtta "approval_card" satırı olur (olgular, söz yok)', async () => {
  useCard(script('card-refused', 'echo "handry-dialog: refused yes via accessibility: accessibility (pid=0 state=-2 event=false)" >&2\necho No'));
  const r = await ask();
  const log = logText();
  return { ok: r === false && /approval_card/.test(log) && /refused yes via accessibility/.test(log), note: log.trim().split('\n').at(-1) };
});

await check('Kartın ret satırı Handry\'nin dilinde kartın ortamına gider (İngilizce ve Türkçe)', async () => {
  useCard(script('card-env', `printf '%s' "$HANDRY_DIALOG_REFUSED" > "${lineFile}"\necho No`));
  process.env.JEVIS_LANG = 'en';
  await ask();
  const en = fs.readFileSync(lineFile, 'utf-8');
  process.env.JEVIS_LANG = 'tr';
  await sleep(1100); // the language setting is read again after a second
  await ask();
  const tr = fs.readFileSync(lineFile, 'utf-8');
  process.env.JEVIS_LANG = 'en';
  return { ok: /mouse or the keyboard/.test(en) && /fareyle ya da klavyeyle/.test(tr) && /phone|telefon/.test(en + tr), note: `${en} | ${tr}` };
});

// ---------------------------------------------------------------------------------------------------------------
// 3. The hands

const desktop = await import('../hands/desktop.js');
const CARD_PID = 4321;
let front = { app: 'Notes', pid: 11, bundleId: 'com.apple.Notes', window: 'Shopping', windowId: 501, bounds: { X: 0, Y: 0, Width: 800, Height: 600 } };
let calls = [];
let phase = () => 'before'; // 'before' / 'after' the question was asked
let hitName = () => 'Delete';
let tree = { elements: [{ name: 'Delete', role: 'Button', path: '0.1', x: 10, y: 10, w: 80, h: 24 }], texts: [] };
desktop.useFakeHelper(args => {
  calls.push(args);
  const [cmd] = args;
  if (cmd === 'trusted') return { trusted: true, screenRecording: true };
  if (cmd === 'frontmost') return { ...front };
  if (cmd === 'apps') return { apps: [{ name: 'Notes', bundleId: 'com.apple.Notes', pid: 11 }, { name: 'handry-dialog', bundleId: '', pid: CARD_PID }] };
  if (cmd === 'visible') return { front: { app: 'Notes', pid: 11, windows: 1 }, windows: [{ app: 'Notes', pid: 11, title: 'Shopping', x: 0, y: 0, w: 800, h: 600 }, { app: 'handry-dialog', pid: CARD_PID, title: '', x: 300, y: 20, w: 400, h: 140 }], desktop: false };
  if (cmd === 'tree') return { app: front.app, pid: args.includes(String(CARD_PID)) ? CARD_PID : front.pid, bundleId: front.bundleId, window: front.window, elements: tree.elements.map(e => ({ ...e })), texts: [...tree.texts], truncated: false };
  if (cmd === 'windows') return { app: 'Notes', pid: args.includes(String(CARD_PID)) ? CARD_PID : 11, windows: [{ index: 1, title: 'x', focused: true, minimized: false, x: 0, y: 0, w: 800, h: 600 }] };
  if (cmd === 'allwindows') return { windows: [] };
  if (cmd === 'under') return { found: true, app: 'handry-dialog', pid: CARD_PID, title: '' };
  if (cmd === 'cursor') return { x: 400, y: 60 };
  if (cmd === 'hitin') return { found: true, pid: CARD_PID, role: 'Button', name: 'Yes' };
  if (cmd === 'hit') return { found: true, pid: 11, app: 'Notes', role: 'Button', name: hitName() };
  if (cmd === 'near') return { found: true, window: { app: 'handry-dialog', pid: CARD_PID }, top: { app: 'handry-dialog', pid: CARD_PID }, controls: [{ name: 'Yes' }] };
  if (cmd === 'press') return { method: 'AXPress' };
  return { ok: true };
});

const openCard = () => fs.writeFileSync(confirming, JSON.stringify({ pid: process.pid, until: Date.now() + 60000, card: CARD_PID }));
const closeCard = () => fs.rmSync(confirming, { force: true });
const code = async fn => { try { await fn(); return 'ran'; } catch (e) { return e.code || e.message; } };

await check('Onay kartı açıkken eylem yapan her masaüstü işlevi reddeder (WAIT_USER)', async () => {
  openCard();
  const attempts = {
    click: () => desktop.click('Delete'),
    type: () => desktop.type('Delete', 'x'),
    typeFocused: () => desktop.type('', 'x'),
    key: () => desktop.key('cmd+s'),
    scroll: () => desktop.scroll('down'),
    pressPath: () => desktop.pressPath('0.1', { pid: 11 }),
    focusPath: () => desktop.focusPath('0.1', { pid: 11 }),
    pressAt: () => desktop.pressAt({ x: 1, y: 1, pid: 11, name: 'x' }),
    clickAt: () => desktop.clickAt(1, 1),
    drag: () => desktop.drag({ from: { x: 1, y: 1 }, to: { x: 2, y: 2 } }),
    switchSpace: () => desktop.switchSpace({ direction: 'right' }),
    focusWindow: () => desktop.focusWindow('Notes', '1'),
    waitForChange: () => desktop.waitForChange({ seconds: 1 }),
    fillSecret: () => desktop.fillSecret('Password', 'x'),
    arrange: () => desktop.arrange('Notes', 'tam'),
    openApp: () => desktop.openApp('Calculator'),
    quitApp: () => desktop.quitApp('Notes'),
    pressAppleMenu: () => desktop.pressAppleMenu(['Lock Screen']),
    seeText: () => desktop.seeText({})
  };
  const out = {};
  for (const [k, fn] of Object.entries(attempts)) out[k] = await code(fn);
  closeCard();
  const bad = Object.entries(out).filter(([, v]) => v !== 'WAIT_USER');
  return { ok: !bad.length, note: `WAIT_USER vermeyenler: ${JSON.stringify(bad)}` };
});

await check('Kartın uygulaması ve penceresi hiçbir araçta listelenmez, okunmaz, basılmaz (ad ve confirming.json\'daki süreç numarasıyla)', async () => {
  openCard();
  const apps = await desktop.apps();
  const vis = await desktop.visible();
  const byPid = await code(() => desktop.read({ app: CARD_PID }));
  const winsPid = await code(() => desktop.windows(CARD_PID));
  const pointer = await desktop.pointer();
  const under = await desktop.windowAt(400, 60);
  const ctl = await desktop.controlAt(400, 60, CARD_PID);
  const near = await desktop.near(400, 60);
  closeCard();
  // by name alone, with no confirming.json
  const byName = await code(() => desktop.read({ app: 'handry-dialog' }));
  return {
    ok: apps.length === 1 && apps[0].name === 'Notes' && vis.windows.length === 1 && byPid === 'CARD' && winsPid === 'CARD'
      && pointer.window === null && pointer.control === null && under.found === false && ctl.found === false
      && near.found === false && !near.window && !near.top && byName === 'NO_APP',
    note: JSON.stringify({ apps: apps.map(a => a.name), vis: vis.windows.length, byPid, winsPid, pointer, under, ctl, near, byName })
  };
});

process.env.JEVIS_TEST_CONFIRM = 'allow';
process.env.JEVIS_TEST_CONFIRM_LOG = asked;
const questionAsked = () => { try { return fs.statSync(asked).size > 0; } catch { return false; } };
const pressCalls = () => calls.filter(c => c[0] === 'press' || c[0] === 'click' || c[0] === 'pressat');
const reset = () => { fs.rmSync(asked, { force: true }); calls = []; };
const frontA = { app: 'Notes', pid: 11, bundleId: 'com.apple.Notes', window: 'Shopping', windowId: 501, bounds: { X: 0, Y: 0, Width: 800, Height: 600 } };

await check('Onaydan sonra aynı hedef: öndeki uygulama ve pencere değişmediyse basılır', async () => {
  reset(); front = frontA;
  const r = await desktop.click('Delete');
  return { ok: r.approval && pressCalls().length === 1, note: JSON.stringify({ approval: r.approval, calls: calls.map(c => c[0]) }) };
});

await check('Onay beklenirken öndeki uygulama değişirse hiçbir şeye basılmaz; sonuç "yeniden oku, bir kez daha dene" der', async () => {
  reset(); front = frontA;
  // the stand-in answers frontmost differently once the question was asked
  const base = desktop;
  const flip = { app: 'Mail', pid: 12, bundleId: 'com.apple.mail', window: 'Inbox', windowId: 777, bounds: { X: 0, Y: 0, Width: 800, Height: 600 } };
  base.useFakeHelper(args => { calls.push(args); const [cmd] = args; if (cmd === 'frontmost') return { ...(questionAsked() ? flip : frontA) }; if (cmd === 'trusted') return { trusted: true }; if (cmd === 'apps') return { apps: [{ name: 'Notes', bundleId: 'com.apple.Notes', pid: 11 }] }; if (cmd === 'tree') return { app: 'Notes', pid: 11, bundleId: 'com.apple.Notes', window: 'Shopping', elements: tree.elements.map(e => ({ ...e })), texts: [], truncated: false }; if (cmd === 'press') return { method: 'AXPress' }; return { ok: true }; });
  let err = null;
  try { await desktop.click('Delete'); } catch (e) { err = e; }
  return { ok: err?.code === 'CHANGED' && pressCalls().length === 0 && /desktop_read/.test(err.message) && /Don't loop/.test(err.message) && err.reread === true, note: `${err?.code}: ${err?.message?.slice(0, 160)}; basış: ${pressCalls().length}` };
});

await check('Aynı uygulamada başka pencere öne gelirse de basılmaz (windowId)', async () => {
  reset();
  desktop.useFakeHelper(args => { calls.push(args); const [cmd] = args; if (cmd === 'frontmost') return { ...frontA, ...(questionAsked() ? { windowId: 999, window: 'Other' } : {}) }; if (cmd === 'trusted') return { trusted: true }; if (cmd === 'apps') return { apps: [{ name: 'Notes', bundleId: 'com.apple.Notes', pid: 11 }] }; if (cmd === 'tree') return { app: 'Notes', pid: 11, bundleId: 'com.apple.Notes', window: 'Shopping', elements: tree.elements.map(e => ({ ...e })), texts: [], truncated: false }; if (cmd === 'press') return { method: 'AXPress' }; return { ok: true }; });
  let err = null;
  try { await desktop.click('Delete'); } catch (e) { err = e; }
  return { ok: err?.code === 'CHANGED' && pressCalls().length === 0, note: `${err?.code}; basış: ${pressCalls().length}` };
});

await check('Noktaya tıklamada (clickAt) aynı adlı öğe hâlâ orada mı bakılır: ad değiştiyse tıklanmaz; aynıysa tıklanır', async () => {
  const shot = () => desktop.rememberShot({ at: Date.now(), app: 'Notes', pid: 11, windowId: null, area: { x: 0, y: 0, w: 1000, h: 800 }, image: { w: 1000, h: 800 } });
  const make = swap => args => {
    calls.push(args);
    const [cmd] = args;
    if (cmd === 'frontmost') return { ...frontA };
    if (cmd === 'trusted') return { trusted: true };
    if (cmd === 'hit') return { found: true, pid: 11, app: 'Notes', role: 'Button', name: swap && questionAsked() ? 'Keep' : 'Delete' };
    if (cmd === 'click') return { ok: true };
    return { ok: true };
  };
  reset(); shot(); desktop.useFakeHelper(make(true));
  let err = null; try { await desktop.clickAt(100, 100, { description: 'Delete' }); } catch (e) { err = e; }
  const clicked1 = calls.filter(c => c[0] === 'click').length;
  reset(); shot(); desktop.useFakeHelper(make(false));
  let err2 = null; try { await desktop.clickAt(100, 100, { description: 'Delete' }); } catch (e) { err2 = e; }
  const clicked2 = calls.filter(c => c[0] === 'click').length;
  return { ok: err?.code === 'CHANGED' && clicked1 === 0 && !err2 && clicked2 === 1, note: JSON.stringify({ err: err?.code, clicked1, err2: err2?.code, clicked2 }) };
});

await check('Sorulmayan tıklamada (zararsız düğme) ekstra bakış yok: ucuz', async () => {
  reset();
  desktop.useFakeHelper(args => { calls.push(args); const [cmd] = args; if (cmd === 'frontmost') return { ...frontA }; if (cmd === 'trusted') return { trusted: true }; if (cmd === 'apps') return { apps: [{ name: 'Notes', bundleId: 'com.apple.Notes', pid: 11 }] }; if (cmd === 'tree') return { app: 'Notes', pid: 11, bundleId: 'com.apple.Notes', window: 'Shopping', elements: [{ name: 'Ara', role: 'Button', path: '0.2', x: 10, y: 10, w: 80, h: 24 }], texts: [], truncated: false }; if (cmd === 'press') return { method: 'AXPress' }; return { ok: true }; });
  const before = calls.length;
  await desktop.click('Ara');
  const fronts = calls.filter(c => c[0] === 'frontmost').length;
  return { ok: !questionAsked() && fronts <= 3, note: `frontmost çağrısı ${fronts}; soru sorulmadı: ${!questionAsked()} (${calls.length - before} çağrı)` };
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
