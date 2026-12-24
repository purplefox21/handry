// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Desktop hands: any Mac app through its accessibility tree (bin/jevis-ax).
// Same idea as the browser: list the controls, let Jev pick the one the
// instruction means, press it. Terminals and app-quitting keys need consent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ROOT, config, homeDir, loadState, saveState, PACKAGED, HOME } from '../core/config.js';
import { JevisError } from '../core/errors.js';
import { desktopHumanOn } from './human.js';
import * as jev from '../core/jev.js';
import { needsConfirm, confirmAction, dialogOpen, harmlessByKind, cardPids } from '../guard/confirm.js';
import { isStopped } from '../guard/stop.js';
import { APP, APP_NAME } from '../core/brand.js';
import { T } from '../core/i18n.js';
import { rememberMenus, soundKey, soundsLike } from '../core/computer.js';
import * as overlay from './overlay.js';
import { fold, nameScore, isGenericLabel } from '../core/nojev.js';
import { isDirect } from '../guard/direct.js';
import * as userYield from '../core/yield.js';
import { backgroundMode, mayWorkBehind, waysFor, noteWay, noteBehind, forgetBehind, workedBehind, mouseIsTheirs, withLentMouse, mouseLent, lendMouse } from '../core/background.js';

const execFileAsync = promisify(execFile);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pct = p => Math.round((p || 0) * 100);
const clean = s => String(s ?? '').replace(/[‎‏‪-‮]/g, '').replace(/\s+/g, ' ').trim();

const HELPER = path.join(ROOT, 'bin', 'jevis-ax');
const SOURCE = path.join(ROOT, 'hands', 'ax-helper', 'main.swift');
let helperPath = HELPER; // tests run a stand-in program instead (_useHelperPath); never set from outside the process

// Typing here runs shell commands, so the user sees the text first.
const SHELL_APPS = new Set(['com.apple.Terminal', 'com.googlecode.iterm2', 'dev.warp.Warp-Stable', 'com.github.wez.wezterm', 'net.kovidgoyal.kitty', 'co.zeit.hyper', 'io.alacritty', 'com.mitchellh.ghostty']);

// Key combos are compared as sets of parts, not as strings: "shift+cmd+q", "command+q", "⌘q", "Cmd + Backspace" and
// "cmd+option+shift+delete" are the same keys as "cmd+q" and "cmd+delete".
const MOD_NAMES = { cmd: 'cmd', command: 'cmd', meta: 'cmd', super: 'cmd', '⌘': 'cmd', alt: 'option', option: 'option', opt: 'option', '⌥': 'option', ctrl: 'ctrl', control: 'ctrl', '⌃': 'ctrl', shift: 'shift', '⇧': 'shift', fn: 'fn' };
const KEY_NAMES = { backspace: 'delete', del: 'delete', forwarddelete: 'delete', '⌫': 'delete', '⌦': 'delete', esc: 'escape', '⎋': 'escape', enter: 'return', '↩': 'return', '⏎': 'return' };

/** "Shift + Command + Q" → { mods: Set(cmd, shift), key: 'q' }: aliases folded (command/⌘/meta, option/alt/⌥, control/ctrl/⌃, shift/⇧, delete/backspace, escape/esc, return/enter), order-independent. */
export function parseCombo(combo) {
  let s = String(combo ?? '').toLowerCase().replace(/\s+/g, '');
  const mods = new Set();
  while (s && MOD_NAMES[s[0]] && !/[a-z0-9]/.test(s[0])) { mods.add(MOD_NAMES[s[0]]); s = s.slice(1); } // ⌘q, ⌘⇧q
  const keys = [];
  const plus = s.endsWith('+') ? s.slice(0, -1).split('+').concat('+') : s.split('+'); // "cmd++" is cmd and the plus key
  for (const part of plus) {
    if (!part) continue;
    if (MOD_NAMES[part]) mods.add(MOD_NAMES[part]);
    else keys.push(KEY_NAMES[part] || part);
  }
  return { mods, key: keys.join('+') };
}

// What quits an app, logs out, force-quits or deletes: key + the modifiers it needs. Shift or option added on top still counts.
const DANGEROUS_COMBOS = [
  { mods: ['cmd'], key: 'q' },
  { mods: ['cmd', 'option'], key: 'escape' },
  { mods: ['cmd'], key: 'delete' },
  { mods: ['ctrl', 'cmd'], key: 'q' }
];
export const DANGEROUS_KEYS = new Set(['cmd+q', 'cmd+option+escape', 'cmd+delete', 'ctrl+cmd+q']); // the base combos (the check is isDangerousCombo)

/** Quits an app, logs out, force-quits or deletes? Compared as normalised sets; adding shift or option changes nothing. */
export function isDangerousCombo(combo) {
  const { mods, key } = parseCombo(combo);
  return DANGEROUS_COMBOS.some(d => d.key === key && d.mods.every(m => mods.has(m)) && [...mods].every(m => d.mods.includes(m) || m === 'shift' || m === 'option'));
}

// Mail and chat apps (bundle ids): Return or ⌘Return there sends what is typed.
const SEND_APPS = new Set([
  'com.apple.mail', 'com.microsoft.Outlook', 'com.apple.MobileSMS', 'com.tinyspeck.slackmacgap', 'net.whatsapp.WhatsApp', 'desktop.WhatsApp',
  'ru.keepcoder.Telegram', 'org.telegram.desktop', 'com.hnc.Discord', 'com.microsoft.teams', 'com.microsoft.teams2', 'org.whispersystems.signal-desktop'
]);
export const isSendApp = bundleId => SEND_APPS.has(String(bundleId || '')) || /^com\.readdle\./.test(String(bundleId || '')); // Spark: com.readdle.*

/** Compiles the Swift helper on first use (and after the source changes). */
export function ensureHelper() {
  if (PACKAGED || helperPath !== HELPER) return; // the downloaded app brings it, built
  const stale = !fs.existsSync(HELPER) || fs.statSync(HELPER).mtimeMs < fs.statSync(SOURCE).mtimeMs;
  if (!stale) return;
  fs.mkdirSync(path.dirname(HELPER), { recursive: true });
  execFileSync('swiftc', ['-O', '-o', HELPER, SOURCE], { stdio: 'pipe' });
}

async function ax(...args) {
  return axWithin(20000, ...args);
}

// Tests answer for the helper (args → the object it would print), so nothing touches the real mouse.
let fakeHelper = null;
export function useFakeHelper(fn) { fakeHelper = fn; trustedChecked = false; visibleCache = null; }

/**
 * ~/.jevis/mouse.json { at, until, kind, x, y }: Handry is about to move or press the real mouse, so the app shows
 * Handry's own pointer until `until` (app/macos/Cursor.swift). Written just before the helper acts; a failed write
 * never stops the action.
 */
function writeMouseSignal(signal) {
  try {
    fs.mkdirSync(HOME, { recursive: true });
    const file = path.join(HOME, 'mouse.json');
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(signal));
    fs.renameSync(tmp, file);
  } catch {}
}

/** What a helper command does with the mouse: { kind, x, y, ms } (ms: how long it may take), or null (keys, reads). */
export function mouseUse(args, human = false) {
  const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const num = v => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : undefined);
  const reach = human ? 1600 : 150; // the pointer's way to the point (a human-mode glide is at most 1.4 s)
  switch (args[0]) {
    case 'click': return { kind: 'click', x: num(args[1]), y: num(args[2]), ms: reach + (human ? 400 : 100) * (args.includes('--double') ? 2 : 1) };
    case 'glide': return { kind: 'move', x: num(args[1]), y: num(args[2]), ms: reach };
    case 'scroll': {
      const at = String(opt('--at') ?? '').split(',').map(Number);
      return at.length === 2 && at.every(Number.isFinite) ? { kind: 'scroll', x: Math.round(at[0]), y: Math.round(at[1]), ms: reach + 300 } : null;
    }
    case 'drag': {
      const via = String(opt('--via') ?? '').split(';').filter(Boolean).length;
      const move = (num(opt('--ms')) ?? 1500) * (args.includes('--slow') ? 3 : 1);
      return { kind: 'drag', x: num(args[1]), y: num(args[2]), ms: reach + move + (num(opt('--hold')) ?? 300) + (num(opt('--pause')) ?? 300) * (via + 1) + 300 };
    }
    default: return null;
  }
}

/** ax with its own time limit: the helper is killed when it takes longer (a quick look must never hang). */
async function axWithin(timeout, ...args) {
  args = args.map(String);
  const human = desktopHumanOn();
  const use = mouseUse(args, human);
  // Background mode: the user's pointer stays where it is. Every helper command goes through here, so no path can forget it.
  if (use && mouseIsTheirs()) throw needsMouse('', args[0] === 'drag' ? 'drag' : 'no_press');
  if (backgroundMode() === 'on' && MAY_CLICK.has(args[0])) args.push(mouseIsTheirs() ? '--no-pointer' : '--return'); // lent: it goes back
  const inputKind = userYield.inputKind(args[0]);
  if (inputKind) userYield.signalInput(inputKind === 'press' ? 'key' : inputKind, timeout); // the app listens to the user's own mouse and keys meanwhile
  let signal = null;
  if (use) {
    const at = Date.now();
    signal = { at, until: at + use.ms + 1200, kind: use.kind, ...(use.x !== undefined && use.y !== undefined ? { x: use.x, y: use.y } : {}) };
    writeMouseSignal(signal);
  }
  try {
    const out = await axRun(timeout, args, human);
    if (args[0] === 'tree' && out?.elements) noteTree(out); // an action's result compares against the last read
    // press / pressat click with the mouse only when the control has no accessibility press: known afterwards
    if (!use && ['press', 'pressat'].includes(args[0]) && out?.method === 'click') {
      const at = Date.now();
      writeMouseSignal({ at, until: at + 1200, kind: 'click', ...(out.x !== undefined ? { x: out.x, y: out.y } : {}) });
    }
    return out;
  } finally {
    // done sooner than allowed for: the pointer goes 1.2 s after the action
    if (signal) writeMouseSignal({ ...signal, until: Math.min(signal.until, Date.now() + 1200) });
    if (inputKind) userYield.signalInput(inputKind === 'press' ? 'key' : inputKind, 0);
  }
}

/** Helper commands that click with the real mouse, or do when there is no other way. */
const MAY_CLICK = new Set(['press', 'setvalue', 'click', 'scroll', 'drag']);
/** Helper commands that type, drag or glide: the emergency stop ends them mid-way (see watchStop). */
const LONG_INPUT = new Set(['type', 'setvalue', 'drag']);
const STOPPABLE = new Set(['type', 'setvalue', 'drag', 'glide', 'scroll', 'behind']);

/** Was the emergency stop written (the STOP file's time) at or after `since`? The helper asks the same of its own start. */
function stopWrittenSince(since) {
  try { return fs.statSync(path.join(HOME, 'STOP')).mtimeMs >= since - 50; } catch { return false; }
}

/** The error for an answer the helper gave with a code that needs a text in the user's language. */
function helperError(out) {
  switch (out.code) {
    case 'STOPPED': {
      const typed = out.typed !== undefined ? T(` ${out.total} karakterin ${out.typed}'i yazılmıştı.`, ` ${out.typed} of ${out.total} characters had been typed.`) : '';
      if (out.reason === 'user') return userYield.tookOverError(out); // the user touched the mouse or keyboard (core/yield.js)
      return out.reason === 'stop'
        ? new JevisError('STOPPED', T('Kullanıcı acil durdurma yaptı.', 'The user pressed the emergency stop.') + typed)
        : new JevisError('STOPPED', T('İş iptal edildi; yazma ya da sürükleme yarıda kesildi.', 'The job was cancelled; typing or dragging was cut off.') + typed);
    }
    case 'FRONT_CHANGED':
      return new JevisError('FRONT_CHANGED', T(`Yazma durduruldu: öndeki uygulama değişti (${out.front}); ${out.total} karakterin ${out.typed}'i yazıldı, kalanı gönderilmedi.`, `Typing stopped: another app came to the front (${out.front}); ${out.typed} of ${out.total} characters were typed, the rest was not sent.`), { typed: out.typed, total: out.total, front: out.front });
    case 'BAD_KEY':
      if (out.layout) return new JevisError('BAD_KEY', T(`"${out.key}" karakterini ${out.layout} klavye düzeni üretemiyor; ${out.combo} basılmadı.`, `The ${out.layout} keyboard layout can't type "${out.key}"; ${out.combo} was not pressed.`));
      return null;
    // background mode (jevis-ax behind)
    case 'NEEDS_FRONT': return needsFront(out.app, out.why);
    case 'NEEDS_POINTER': return needsMouse(out.app, 'no_press');
    case 'TARGET_IN_USE': return targetInUse(out.app, out);
    case 'WAIT_USER': return waitUser();
    case 'FOCUS_MOVED': return new JevisError('CHANGED', T(`Arkadaki uygulamada odak başka bir alana ya da pencereye geçti; kalan tuşlar gönderilmedi.${typedPart(out)} Pencereyi yeniden oku (desktop_read, app ile).`, `In the app behind, the focus went to another field or window; the remaining keys were not sent.${typedPart(out)} Read the window again (desktop_read with app).`), { reread: true });
    default: return null;
  }
}
const typedPart = out => (out?.typed !== undefined ? T(` ${out.total} karakterin ${out.typed}'i yazılmıştı.`, ` ${out.typed} of ${out.total} characters had been typed.`) : '');

export { helperError as _helperError }; // tests
export { axWithin as _axWithin }; // tests
export function _useHelperPath(p) { helperPath = p || HELPER; } // tests: a stand-in program in a temp folder

async function axRun(timeout, args, human) {
  if (fakeHelper) return fakeHelper(args);
  ensureHelper();
  const startedAt = Date.now();
  let watcher = null;
  let stopped = false;
  let yielded = false;
  // the user's own short command ("aşağı kaydır" with a hand on the mouse) is not cut; typing and dragging are, whoever asked
  // (behind the front window the user's own mouse and keyboard don't meet Handry's: core/background.js)
  const yields = args[0] !== 'behind' && userYield.enabled() && !(isDirect() && !LONG_INPUT.has(args[0]));
  try {
    // human input (gliding pointer, key-by-key typing) only when human_mode says so; JEVIS_HOME: the helper's own files
    // (the STOP file it looks at, the accessibility switches it records) are in the same Handry folder as here
    const env = { ...process.env, JEVIS_HUMAN: human ? '1' : '0', JEVIS_HOME: HOME, JEVIS_YIELD: yields ? 'on' : 'off' };
    const run = execFileAsync(helperPath, args, { timeout, maxBuffer: 20 * 1024 * 1024, env });
    // the helper looks at the STOP file between its own steps; this ends it sooner when it is stuck in one
    if (STOPPABLE.has(args[0])) {
      watcher = setInterval(() => {
        if (!stopped && stopWrittenSince(startedAt)) { stopped = true; try { run.child.kill('SIGTERM'); } catch {} }
        else if (yields && !stopped && !yielded && userYield.touchedSince(startedAt)) { yielded = true; try { run.child.kill('SIGTERM'); } catch {} } // the user's touch: the same, but not the emergency stop
      }, 120);
    }
    const { stdout } = await run;
    return JSON.parse(stdout);
  } catch (err) {
    let out = null;
    try { out = JSON.parse(err.stdout); } catch {}
    if (yielded && !stopped && (!out?.code || out.code === 'STOPPED')) throw userYield.tookOverError(out || {});
    const known = out?.code && helperError(out);
    if (known) throw known;
    if (stopped) throw new JevisError('STOPPED', T('Kullanıcı acil durdurma yaptı.', 'The user pressed the emergency stop.'));
    if (out?.error) throw new JevisError(out.code || 'DESKTOP', out.error);
    throw new JevisError('DESKTOP', T(`Masaüstü yardımcısı hata verdi: ${err.message}`, `The desktop helper failed: ${err.message}`));
  } finally {
    if (watcher) clearInterval(watcher);
  }
}

/**
 * Presses a control (helper `press`). A control without an accessibility press is clicked with the real mouse, which
 * the helper refuses when another app's window covers it (NOT_FRONT): the app is brought forward once and the press
 * tried again, with the same arguments (the expectation about the control's name is checked again).
 */
async function pressControl(...args) {
  try {
    return await ax('press', ...args);
  } catch (err) {
    const i = args.map(String).indexOf('--pid');
    // (background mode) no accessibility press: clicked with the second mouse
    if (err?.code === 'NEEDS_MOUSE' && i >= 0) return ax('behind', 'press', ...args, '--in-front').catch(e => { throw e.code === 'NEEDS_FRONT' ? err : e; });
    if (err?.code !== 'NOT_FRONT' || i < 0) throw err;
    await ax('activate', '--pid', args[i + 1]).catch(() => {});
    await sleep(300);
    return ax('press', ...args);
  }
}

/**
 * The accessibility switches Handry turned on in other apps (Electron / Chromium; the helper keeps ax-switched.json)
 * are turned back off for processes that are still the same ones. The app server calls it when it exits; it is quick
 * (nothing to do when the file is not there) and never throws.
 */
export function restoreAccessSwitches() {
  try {
    if (fakeHelper || !fs.existsSync(path.join(HOME, 'ax-switched.json')) || !fs.existsSync(HELPER)) return null;
    return JSON.parse(execFileSync(HELPER, ['axrestore'], { timeout: 4000, env: { ...process.env, JEVIS_HOME: HOME } }).toString());
  } catch {
    return null;
  }
}

let trustedChecked = false;
async function ensureTrusted() {
  if (trustedChecked) return;
  const { trusted } = await ax('trusted');
  if (!trusted) {
    throw new JevisError('NO_PERMISSION', T(`Erişilebilirlik izni yok. Sistem Ayarları › Gizlilik ve Güvenlik › Erişilebilirlik bölümünde ${APP_NAME} uygulamasını (ya da onu çalıştıran Terminal / VS Code'u) aç. ${APP_NAME} menüsündeki "İzinler…" penceresi doğru sayfayı açar. ${APP.accusative} başka bir uygulamadan (Claude, Cursor, ChatGPT…) kullanıyorsan izni o uygulamaya ver.`, `No Accessibility permission. In System Settings › Privacy & Security › Accessibility, turn on ${APP_NAME} (or the Terminal / VS Code that runs it). The "Permissions…" window in the ${APP_NAME} menu opens the right page. When you use ${APP_NAME} from another app (Claude, Cursor, ChatGPT…), allow that app instead.`));
  }
  trustedChecked = true;
}

// (S20-F) The approval card is the user's own question window: the hands never list, read or press it. Its process is
// told by name and by the pid guard/confirm.js wrote into confirming.json while it is open.
const CARD_NAME = /^handry-dialog$/i;
/** Is this an app / window entry of the approval card? ({ name | app, pid }) */
export const isCard = x => Boolean(x) && (CARD_NAME.test(String(x.name ?? x.app ?? '')) || cardPids().includes(Number(x.pid)));
const noCard = () => new JevisError('CARD', T(`Bu, ${APP_NAME}'nin onay kartı; kullanıcının sorusu. Okunmaz, basılmaz.`, `That is ${APP_NAME}'s approval card, the user's own question. It is not read or pressed.`));

export async function apps() {
  return (await ax('apps')).apps.filter(a => !isCard(a));
}

export async function frontmost() {
  return ax('frontmost');
}

// What is showing on the screen (the helper's `visible`: the window list only, ~20 ms): the front app and how many of
// its windows are on the screen, the normal windows front to back, desktop: true when nothing but the desktop shows
// (Steam in front with its window closed). Cached 500 ms; null when the helper fails.
const VISIBLE_MS = 500;
let visibleCache = null; // { at, result }
let visibleBusy = null;
export async function visible() {
  if (visibleCache && Date.now() - visibleCache.at <= VISIBLE_MS) return visibleCache.result;
  if (visibleBusy) return visibleBusy;
  visibleBusy = (async () => {
    let r = null;
    try { r = await axWithin(3000, 'visible'); } catch { r = null; }
    if (!r || typeof r !== 'object' || !r.front || !Array.isArray(r.windows)) r = null;
    else r.windows = r.windows.filter(w => !isCard(w));
    visibleCache = { at: Date.now(), result: r };
    return r;
  })();
  try { return await visibleBusy; } finally { visibleBusy = null; }
}

/** "--pid N" for the named app (Turkish or English name), or [] for the frontmost one. */
async function appArgs(app) {
  if (!app) return [];
  if (typeof app === 'number') {
    if (cardPids().includes(app)) throw noCard();
    return ['--pid', app];
  }
  const list = await apps();
  const wanted = String(app).toLowerCase();
  let found = list.find(a => a.name.toLowerCase() === wanted || a.bundleId.toLowerCase() === wanted || a.bundleId.toLowerCase().endsWith(`.${wanted}`));
  if (!found) {
    const pick = await jev.pickOption('running application', app, list.map(a => `${a.name} (${a.bundleId})`));
    if (pick.index === null || !jev.isConfident(pick)) throw new JevisError('NO_APP', T(`"${app}" adında açık bir uygulama yok. Açık olanlar: ${list.map(a => a.name).join(', ')}`, `No open app is called "${app}". Open apps: ${list.map(a => a.name).join(', ')}`));
    found = list[pick.index];
  }
  return ['--pid', found.pid];
}

export function labelOf(e) {
  const state = [];
  if (e.value !== undefined && e.value !== '') state.push(`value: "${clean(e.value).slice(0, 40)}"`);
  if (e.disabled) state.push('disabled');
  if (e.focused) state.push('focused');
  if (e.selected) state.push('selected');
  const role = e.role === 'SeenText' ? 'seen text' : e.subrole && !e.name ? `${e.role}/${e.subrole}` : e.role;
  return `[${role}] ${e.name || e.subrole || T('(isimsiz)', '(unnamed)')}${e.ctx ? ` — ${e.ctx}` : ''}${state.length ? ` {${state.join(', ')}}` : ''}`;
}

// Chromium/CEF windows that stayed empty after the helper's full wait (Steam's own window: its page lives in a helper
// process): pid → { started, at }. Every tree read passes them (--no-wait-for pid:started,…); the helper skips the
// wait only when its target's pid AND start time match, so a reused pid waits again. A read of that pid that returns
// window controls clears the mark. Kept in memory and in a tiny file under the Handry home, so the MCP server's
// process and the app's server share it.
const EMPTY_TREES_FILE = path.join(HOME, 'ax-empty.json');
const EMPTY_TREES_MAX = 40;
let emptyTreesMem = new Map();
function emptyTrees() {
  try {
    const raw = JSON.parse(fs.readFileSync(EMPTY_TREES_FILE, 'utf8'));
    emptyTreesMem = new Map(Object.entries(raw).filter(([, v]) => v?.started).map(([pid, v]) => [Number(pid), v]));
  } catch {}
  return emptyTreesMem;
}
function saveEmptyTrees(marks) {
  const kept = [...marks].sort((a, b) => b[1].at - a[1].at).slice(0, EMPTY_TREES_MAX);
  emptyTreesMem = new Map(kept);
  try {
    fs.mkdirSync(HOME, { recursive: true });
    const tmp = `${EMPTY_TREES_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(kept)));
    fs.renameSync(tmp, EMPTY_TREES_FILE);
  } catch {}
}
/** The menu bar's top-level names (no Apple menu, nothing opened): ~50 ms. */
export async function menuBar(app) {
  return (await ax('menubar', ...(await appArgs(app)))).menus || [];
}

/** The marks now (tests): [{ pid, started, at }]. */
export function emptyTreeMarks() { return [...emptyTrees()].map(([pid, v]) => ({ pid, ...v })); }
const noWaitArgs = () => {
  const marks = [...emptyTrees()];
  return marks.length ? ['--no-wait-for', marks.map(([pid, v]) => `${pid}:${v.started}`).join(',')] : [];
};
/** After a window read: mark a tree that stayed empty after the full wait, clear one that has controls now. */
function markEmptyTree(tree) {
  if (!tree?.pid) return;
  const marks = emptyTrees();
  const had = marks.get(tree.pid);
  let changed = false;
  if (had && tree.started && had.started !== tree.started) { marks.delete(tree.pid); changed = true; } // a reused pid
  if (tree.windowElements > 0) { if (marks.delete(tree.pid)) changed = true; }
  else if (tree.waited && tree.windowElements === 0 && tree.started) { marks.set(tree.pid, { started: tree.started, at: Date.now() }); changed = true; }
  if (changed) saveEmptyTrees(marks);
}

/**
 * Controls (#d1, #d2…) and texts of an app's front window; menus optional. onlyMenus with prior (a read of the same
 * app just before): only the menu bar is read (no window, no Chromium wait) and added after prior's controls.
 * Menu items carry their key when they have one (S19-C, the helper's AXMenuItemCmd…): shortcut "cmd+shift+z";
 * `node cli.js profile check` compares them with an app profile.
 */
export async function read({ app, menus = false, remember = true, onlyMenus = false, prior = null, see = remember } = {}) {
  await ensureTrusted();
  const target = await appArgs(onlyMenus && prior?.pid ? prior.pid : app);
  // the menus-only read goes around ax(): the "what changed" note keeps the window read before it, not a menu list
  const tree = onlyMenus
    ? await axRun(20000, ['tree', ...target, '--only-menus'].map(String), false)
    : await ax('tree', ...target, ...(menus ? ['--menus'] : []), ...noWaitArgs());
  if (isCard(tree)) throw noCard();
  if (!onlyMenus) markEmptyTree(tree);
  if (onlyMenus && prior) {
    tree.elements = [...prior.elements, ...tree.elements];
    tree.window = prior.window;
    tree.texts = prior.texts;
    menus = true;
  }
  const elements = tree.elements.map((e, i) => ({ ...e, id: `d${i + 1}`, name: clean(e.name), ctx: clean(e.ctx) }));
  // a window without usable controls (Steam's page, a game): the words in its picture, read on this Mac, as #t1, #t2…
  let seenText = null;
  if (see && !onlyMenus && usableCount(elements) === 0) {
    seenText = await seeText({ app: tree.pid }).catch(() => null);
    if (seenText?.items?.length) elements.push(...seenText.items.map(e => ({ ...e })));
  }
  // the app's menu items were read anyway: what Handry knows about this Mac keeps their names (core/computer.js)
  if (menus) { try { rememberMenus(tree.app, tree.bundleId, elements.filter(e => e.role === 'MenuItem' && e.name).map(e => e.name)); } catch {} }
  // The window's texts are kept too: a later #dN click shows them to the risk check ("Bu belgeyi tutmak istiyor musunuz?").
  const dialog = Boolean(tree.dialog) || looksLikeDialog({ window: tree.window, texts: tree.texts.map(clean), elements });
  if (remember) saveState({ desktop: { pid: tree.pid, app: tree.app, window: tree.window, dialog, texts: tree.texts.map(clean).filter(Boolean).slice(0, 12), ids: Object.fromEntries(elements.map(e => [e.id, { path: e.path, name: e.name, role: e.role, ...(e.ctx ? { ctx: e.ctx } : {}), ...(e.dialog ? { dialog: true } : {}), frame: { x: e.x, y: e.y, w: e.w, h: e.h }, ...(e.role === 'SeenText' ? { seen: true, ...(e.words ? { words: e.words } : {}) } : {}) }])) } });
  return {
    dialog,
    app: tree.app,
    pid: tree.pid,
    bundleId: tree.bundleId,
    window: tree.window,
    elements,
    texts: tree.texts.map(clean).filter(Boolean),
    truncated: tree.truncated,
    ...(seenText?.items?.length ? { seen: { count: seenText.items.length, ms: seenText.ms }, seenNote: seenNote() } : {})
  };
}

const seenNote = () => T(
  '#t öğeleri pencerenin görüntüsünden okunan yazılar (bu pencerede düğme listesi yok); adları biraz yanlış okunmuş olabilir. desktop_click "#t3" ya da yazının kendisiyle ("Mağaza") ortasına tıklar.',
  "#t items are words read from the window's picture (this window has no control list); their names may be slightly off. desktop_click \"#t3\" or the words themselves (\"Store\") click their middle."
);

/** Window controls a hand can use: named or with a value, not the menu bar. */
const usableCount = elements => elements.filter(e => !/^Menu/.test(e.role || '') && e.role !== 'SeenText' && (clean(e.name) || (e.value !== undefined && e.value !== ''))).length;

// ---------------------------------------------------------------------------
// A button in a sheet, dialog or alert is judged with what the dialog says ("Bu raporu silmek istiyor musunuz?" +
// "Tamam"). Only from the tree that was already read (no extra read): a window that looks like an alert (no title or a
// dialog's title, a few controls, a few texts) or a generic "yes" button ("Tamam", "OK", "Devam") in any window; a
// helper that marks a control as inside a sheet (element.dialog) is believed. A button that backs out (Vazgeç, İptal,
// Hayır, Kapat, Geri, Cancel, No, Close, Back…) is not judged by it.
// ---------------------------------------------------------------------------

const BACK_OUT = new Set(['vazgec', 'iptal', 'hayir', 'kapat', 'geri', 'simdi degil', 'cancel', 'no', 'close', 'back', 'dismiss', 'not now', 'later', 'sonra', 'tamam degil']);
const DIALOG_TITLE = /^(?:uyarı|uyari|alert|dialog|diyalog|sheet|onay|confirm\w*|warning|dikkat|soru|question)\b/iu;

/** A back-out button: it only closes the question. */
export function isBackOut(name) {
  const f = fold(name);
  return Boolean(f) && (BACK_OUT.has(f) || BACK_OUT.has(f.split(' ')[0]) || /^(?:no|hayir) /.test(f));
}

/** Does this read window look like an alert or a dialog? { window, texts, elements } (controls named as read). */
export function looksLikeDialog({ window = '', texts = [], elements = [] } = {}) {
  const buttons = usableCount(elements);
  const t = texts.filter(Boolean).length;
  if (!t || buttons > 8 || t > 10) return false;
  return !clean(window) || DIALOG_TITLE.test(clean(window));
}

/**
 * What the dialog around a pressed button says, or ''. win: { window, texts, dialog } from a read; el: { name, role, ctx, dialog }.
 * Only for a button that is not a back-out one, in a window that looks like a dialog (or marked so by the helper), or whose
 * name only says yes.
 */
export function dialogTextFor(win, el) {
  if (!win || !el || isBackOut(el.name)) return '';
  if (el.role && !/^(?:Button|DefaultButton|MenuButton|PopUpButton)$/.test(el.role)) return '';
  if (!(win.dialog || el.dialog || isGenericLabel(el.name))) return '';
  const say = [el.ctx, ...(win.texts || [])].map(clean).filter(Boolean);
  const out = [...new Set(say)].join(' · ');
  return out.slice(0, 600);
}

// ---------------------------------------------------------------------------
// Seen text: the words in a window that has no control list (Steam's page, games, canvases), read from a picture of
// it on this Mac (the helper's `ocr`: ScreenCaptureKit + Vision; ~0.1 s capture, ~0.3 s recognition). No model.
// Never while a confirmation dialog is open; one capture per window (id + title) a second; at most two a second.
// ---------------------------------------------------------------------------

const SEEN_CACHE_MS = 1000;
const SEEN_GAP_MS = 500;
let seenCache = null; // { key, at, result }
let seenBusy = null; // { key, promise }
let seenLastAt = -Infinity;
const seenByWindow = new Map(); // window key → { hash, result }: the same picture again is not recognized again

/** The words in the front window of app (or the front app): { app, pid, window, windowId, bounds, items: [#t…], ms }. */
export async function seeText({ app, maxAgeMs = SEEN_CACHE_MS } = {}) {
  if (dialogOpen()) throw new JevisError('WAIT_USER', T('Onay penceresi açıkken ekrandaki yazılar okunmuyor.', "The words on the screen aren't read while a confirmation dialog is open."));
  const f = await ax('frontmost', ...(await appArgs(app)));
  if (!f?.windowId) return { app: f?.app, pid: f?.pid, window: f?.window || '', items: [], ms: null };
  const key = `${f.pid}|${f.windowId}|${clean(f.window)}`;
  if (maxAgeMs > 0 && seenCache?.key === key && Date.now() - seenCache.at <= maxAgeMs) return seenCache.result;
  if (seenBusy?.key === key) return seenBusy.promise;
  const promise = (async () => {
    const wait = seenLastAt + SEEN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    seenLastAt = Date.now();
    const prev = seenByWindow.get(key);
    const r = await ax('ocr', '--pid', f.pid, '--window', f.windowId, ...(prev?.hash ? ['--unless-hash', prev.hash] : []));
    if (r.unchanged && prev) {
      const result = { ...prev.result, ms: r.ms, unchanged: true, at: Date.now() };
      seenCache = { key, at: Date.now(), result };
      return result;
    }
    const items = (r.items || [])
      .filter(it => clean(it.text) && !(clean(it.text).length <= 2 && (it.confidence ?? 1) < 0.4)) // a stray "1", "V"
      .map((it, i) => {
        // the words of a line with several, each with its own box: "KÜTÜPHANE" in "MAĞAZA KÜTÜPHANE TOPLULUK" is clicked by itself
        const words = Array.isArray(it.words) ? it.words.filter(w => clean(w.text) && w.w > 0 && w.h > 0).map(w => ({ text: clean(w.text), x: w.x, y: w.y, w: w.w, h: w.h })) : [];
        return { id: `t${i + 1}`, role: 'SeenText', name: clean(it.text), x: it.x, y: it.y, w: it.w, h: it.h, confidence: it.confidence, ...(words.length > 1 ? { words } : {}) };
      });
    const result = { app: f.app, pid: f.pid, bundleId: f.bundleId, window: f.window || '', windowId: f.windowId, bounds: f.bounds, items, ms: r.ms, at: Date.now() };
    seenCache = { key, at: Date.now(), result };
    if (r.hash) {
      seenByWindow.delete(key);
      seenByWindow.set(key, { hash: r.hash, result });
      if (seenByWindow.size > 20) seenByWindow.delete(seenByWindow.keys().next().value);
    }
    return result;
  })();
  seenBusy = { key, promise };
  try { return await promise; } finally { if (seenBusy?.promise === promise) seenBusy = null; }
}

/**
 * How well a seen text fits a spoken target: core/nojev.js nameScore (1 the same words, 0.95 with a case or plural
 * ending: "Kütüphanelere" → KÜTÜPHANE, "Topluluğa" → TOPLULUK; 0.9 a plural name said in the singular; less for a
 * part; 0 for another word with a short or -me/-ma tail: "Kaydet" ≠ "Kaydetme", "Sil" ≠ "Silgi").
 */
export function seenScore(target, text) {
  return nameScore(target, text);
}

/**
 * Runs of one to four consecutive words inside a seen text of several words (not the whole of it), each with the box
 * around its words: [{ text, x, y, w, h, from, to }] (word numbers from 1).
 */
export function wordRuns(item, maxLen = 4) {
  const words = Array.isArray(item?.words) ? item.words : [];
  const out = [];
  if (words.length < 2) return out;
  for (let i = 0; i < words.length; i++) {
    for (let j = i; j < Math.min(words.length, i + maxLen); j++) {
      if (i === 0 && j === words.length - 1) continue; // the whole item: scored as the item itself
      const run = words.slice(i, j + 1);
      const x0 = Math.min(...run.map(w => w.x)), x1 = Math.max(...run.map(w => w.x + w.w));
      const y0 = Math.min(...run.map(w => w.y)), y1 = Math.max(...run.map(w => w.y + w.h));
      out.push({ text: run.map(w => w.text).join(' '), x: x0, y: y0, w: x1 - x0, h: y1 - y0, from: i + 1, to: j + 1 });
    }
  }
  return out;
}

/** A run of words inside a seen text, as a seen text of its own (#t3.2, #t3.2-3): what a click aims at and names. */
function partItem(item, run) {
  return { id: `${item.id}.${run.from}${run.to > run.from ? `-${run.to}` : ''}`, role: 'SeenText', name: run.text, x: run.x, y: run.y, w: run.w, h: run.h, confidence: item.confidence, ctx: item.name };
}

/**
 * The seen texts that fit a target, best first: [{ item, score, whole? }]. A target that is one word or a few
 * consecutive words of a longer line ("KÜTÜPHANE" in "MAĞAZA KÜTÜPHANE TOPLULUK") comes as that part (item: its own
 * box and words, whole: the line), a little below the same words standing alone; in a long line (prose, more than six
 * words) well below, so it is never clicked without a choice.
 */
export function rankSeen(target, items) {
  const out = [];
  for (const item of items) {
    const score = seenScore(target, item.name);
    let best = score > 0 ? { item, score } : null;
    if (score < 1) {
      const k = item.words?.length > 6 ? 0.75 : 0.98;
      for (const run of wordRuns(item)) {
        const s = seenScore(target, run.text);
        if (s >= 0.7 && s * k > (best?.score ?? 0)) best = { item: partItem(item, run), score: Math.round(s * k * 1000) / 1000, whole: item };
      }
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// A name the recognizer wrote down by its sound ("Bim IT tracker" for "Beam Eye Tracker Demo"): tried only when
// nothing on the screen fits by name (tree, menus, seen text). Two keys: core/computer.js soundKey (spelling by
// sound: "ea" → "i", "ck" → "k") and its consonants alone ("bmtrkr"), since vowels are what speech recognition
// gets wrong most. A name compared with the target is the whole name or one to four consecutive words of it from
// the start or inside (a list row's title plus "Demo"). Never for a word that is the start of the other ("Kaydet" /
// "Kaydetme", "Sil" / "Silgi", "Oyna" / "Oynat": endings are nameScore's business, and a different word there is a
// different control) and never for a target shorter than four letters.
// ---------------------------------------------------------------------------

export const ALIKE_MIN = 0.85; // a winner: this or more…
export const ALIKE_GAP = 0.08; // …and this much above any other name
const skeleton = s => soundKey(s).replace(/[aeiouy]/g, '').replace(/(.)\1+/g, '$1');

/** 0…1: how alike a spoken target and a name sound (0 when one is the start of the other). */
export function alikeScore(target, name) {
  const a = fold(target), b = fold(name);
  const ta = a.replace(/\s+/g, ''), tb = b.replace(/\s+/g, '');
  if (ta.length < 4 || !tb) return 0;
  if (ta === tb) return 1;
  if (tb.startsWith(ta) || ta.startsWith(tb)) return 0;
  const bySpelling = soundsLike(a, b);
  const x = skeleton(a), y = skeleton(b);
  let byConsonants = 0;
  if (x.length >= 4 && x === y) byConsonants = 0.92;
  else if (x.length >= 6 && y.length >= 6) byConsonants = 0.92 * (1 - editDistance(x, y) / Math.max(x.length, y.length));
  return Math.round(Math.max(bySpelling, byConsonants) * 1000) / 1000;
}

/** Names that sound like target, best first: [{ item, score }] (an item's best whole name or run of its words). */
export function rankAlike(target, items) {
  const out = [];
  for (const item of items) {
    const name = clean(item.name);
    if (!name) continue;
    const ws = name.split(' ');
    let best = alikeScore(target, name);
    for (let i = 0; i < ws.length; i++) {
      for (let j = i; j < Math.min(ws.length, i + 4); j++) {
        if (i === 0 && j === ws.length - 1) continue;
        best = Math.max(best, Math.round(alikeScore(target, ws.slice(i, j + 1).join(' ')) * 0.98 * 1000) / 1000); // a part a little below the whole
      }
    }
    if (best > 0) out.push({ item, score: best });
  }
  return out.sort((p, q) => q.score - p.score);
}

/** The single clear sound-alike among items: { hit } / { close: [two or more near the top] } / null. */
export function pickAlike(target, items) {
  const ranked = rankAlike(target, items).filter(c => c.score >= 0.6);
  const top = ranked[0];
  if (!top || top.score < ALIKE_MIN) return ranked.length ? { close: ranked.filter(c => c.score >= ALIKE_MIN - 0.15).slice(0, 6) } : null;
  const rivals = ranked.filter(c => c !== top && top.score - c.score < ALIKE_GAP && fold(c.item.name) !== fold(top.item.name));
  return rivals.length ? { close: [top, ...rivals].slice(0, 6) } : { hit: top };
}

function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** A seen text as a target to click: its middle in global points. */
function seenTarget(item, seen, pick) {
  return {
    seen: true, name: item.name, role: 'SeenText', expect: item.name, pid: seen.pid, app: seen.app, bundleId: seen.bundleId,
    frame: { x: item.x, y: item.y, w: item.w, h: item.h }, point: { x: Math.round(item.x + item.w / 2), y: Math.round(item.y + item.h / 2) },
    context: seen.items.slice(0, 12).map(e => e.name), pick
  };
}

/** A target among the seen texts: { hit } when one fits plainly, else { close } (the candidates for Jev). */
// (S17) a candidate's place, for its number on the screen (core/candidates.js): global top-left points, or none
const candFrame = e => (e && Number(e.w) > 0 && Number(e.h) > 0 ? { x: e.x, y: e.y, w: e.w, h: e.h } : null);
/** The seen texts' #t ids into the #d table again (the menus read after them saved a table without them). */
function keepSeenIds(seen) {
  const saved = loadState().desktop;
  if (!seen?.items?.length || !saved || String(saved.pid) !== String(seen.pid)) return;
  if (seen.items.every(e => saved.ids?.[e.id])) return;
  saveState({ desktop: { ...saved, ids: { ...Object.fromEntries(Object.entries(saved.ids || {}).filter(([k]) => !k.startsWith('t'))), ...Object.fromEntries(seen.items.map(e => [e.id, { name: e.name, frame: { x: e.x, y: e.y, w: e.w, h: e.h }, seen: true, ...(e.words ? { words: e.words } : {}) }])) } } });
}

async function trySeen(target, pid) {
  const seen = await seeText({ app: pid }).catch(() => null);
  if (!seen?.items?.length) return null;
  // the #d table of the read just before gets the seen texts too, so a candidate's #t id can be clicked next
  const saved = loadState().desktop;
  if (saved && String(saved.pid) === String(seen.pid)) {
    saveState({ desktop: { ...saved, ids: { ...Object.fromEntries(Object.entries(saved.ids || {}).filter(([k]) => !k.startsWith('t'))), ...Object.fromEntries(seen.items.map(e => [e.id, { name: e.name, frame: { x: e.x, y: e.y, w: e.w, h: e.h }, seen: true, ...(e.words ? { words: e.words } : {}) }])) } } });
  }
  const ranked = rankSeen(target, seen.items);
  const top = ranked[0];
  // the same words twice ("Mağaza" in the tab bar and in a page title) still fit: the first, top-left, is taken
  const rival = ranked.find(c => c !== top && c.score >= (top?.score ?? 1) && fold(c.item.name) !== fold(top.item.name));
  if (top && top.score >= 0.9 && !rival) return { hit: seenTarget(top.item, seen, { confidence: top.score, risk: null, ms: 0 }), seen };
  return { close: ranked.filter(c => c.score >= 0.6).slice(0, 8), seen };
}

const PURPOSE = {
  click: t => `Click or press: ${t}`,
  type: t => `Type text into: ${t}`
};

/** Target description or #dN → { path, name, pid, bundleId, pick }. Menus are tried when the window has no match. */
async function resolve(target, purpose, { app, withRisk = false } = {}) {
  // #t3.2 / #t3.2-3: word 2 (words 2 to 3) of the seen text #t3, as rankSeen offers them
  const id = String(target).trim().match(/^#([dt]\d+)(?:\.(\d+)(?:-(\d+))?)?$/);
  if (id) {
    const saved = loadState().desktop;
    let entry = saved?.ids?.[id[1]];
    if (entry && id[2]) {
      const from = Number(id[2]), to = Number(id[3] || id[2]);
      const run = entry.seen ? wordRuns(entry, Infinity).find(r => r.from === from && r.to === to) : null;
      entry = run ? { name: run.text, frame: { x: run.x, y: run.y, w: run.w, h: run.h }, seen: true } : null;
      id[1] = `${id[1]}.${id[2]}${id[3] ? `-${id[3]}` : ''}`;
    }
    if (!entry) throw new JevisError('STALE', T(`#${id[1]} bilinmiyor. Önce pencereyi oku (desktop_read).`, `#${id[1]} is unknown. Read the window first (desktop_read).`));
    const front = await frontmost();
    const risk = withRisk ? (await jev.isRisky(PURPOSE[purpose](entry.name), { app: saved.app, window: saved.window })).p : null;
    if (entry.seen) {
      if (purpose !== 'click') throw new JevisError('BAD_ARGS', T(`#${id[1]} ekrandaki bir yazı; ona sadece tıklanır.`, `#${id[1]} is a word on the screen; it can only be clicked.`));
      return seenTarget({ ...entry.frame, name: entry.name }, { pid: saved.pid, app: saved.app, bundleId: front.bundleId, items: [] }, { confidence: 1, risk, ms: 0 });
    }
    return { path: entry.path, name: entry.name, expect: entry.name, role: '', pid: saved.pid, bundleId: front.bundleId, context: saved.texts || [], dialogText: dialogTextFor(saved, entry), frame: entry.frame, pick: { confidence: 1, risk, ms: 0 } };
  }

  // The window first; its menus too when the window has no confident match
  // ("Dosya > Yeni", "Biçim > Düz Metin Yap"). One helper call for the window; the menus are one more that reads
  // only the menu bar (no second window read, no second Chromium wait).
  // A window with no (or hardly any) usable controls (Steam's page): the words in its picture come before the menus
  // (they are what the user points at), unless a menu is asked for; Jev chooses among them only when several fit.
  let best = null;
  let first = null;
  let seen = null;
  const wantsMenu = /(?:^|\s)(?:men[üu]\p{L}*|menu)(?:\s|$)/iu.test(String(target));
  const risky = async el => (withRisk ? (await jev.isRisky(PURPOSE.click(el.name), { app: el.app })).p : null);
  for (const menus of [false, true]) {
    const r = menus ? await read({ app, onlyMenus: true, prior: first }) : (first = await read({ app, see: false }));
    if (!menus && purpose === 'click' && !wantsMenu && usableCount(r.elements) < 3) {
      seen = await trySeen(target, r.pid);
      if (seen?.hit) { seen.hit.pick.risk = await risky(seen.hit); return seen.hit; }
    }
    if (!r.elements.length || (menus && r.elements.length === first.elements.length)) continue; // no menu bar: nothing new to pick from
    const labels = r.elements.map(labelOf);
    // The window's texts (a dialog's question, a form's headings) tell Jev what the buttons are about.
    const pick = await jev.pickElement(PURPOSE[purpose](target), labels, { app: r.app, window: r.window, texts: r.texts.slice(0, 12) }, { withRisk });
    const alternatives = pick.alternatives.filter(a => a.index !== null).map(a => ({ id: r.elements[a.index].id, label: labels[a.index], p: pct(a.p), name: r.elements[a.index].name, frame: candFrame(r.elements[a.index]) }));
    if (pick.index !== null && jev.isConfident(pick)) {
      const el = r.elements[pick.index];
      return { path: el.path, name: el.name || el.subrole || el.role, expect: el.name, role: el.role, pid: r.pid, bundleId: r.bundleId, context: r.texts.slice(0, 12), dialogText: dialogTextFor(r, el), frame: { x: el.x, y: el.y, w: el.w, h: el.h }, pick };
    }
    if (!best || (alternatives[0]?.p || 0) > (best.alternatives[0]?.p || 0)) best = { app: r.app, pid: r.pid, pick, alternatives };
  }
  // several seen texts fit about as well ("Mağaza" and "Mağaza Ana Sayfası"): Jev picks, on their words alone
  if (seen?.close?.length) {
    const items = seen.close.map(c => c.item);
    const labels = items.map(labelOf);
    const pick = items.length === 1 && seen.close[0].score >= 0.7
      ? { index: 0, confidence: seen.close[0].score, alternatives: [], ms: 0 }
      : await jev.pickElement(PURPOSE[purpose](target), labels, { app: seen.seen.app, window: seen.seen.window, texts: [] }, {});
    if (pick.index !== null && (pick.alternatives.length === 0 || jev.isConfident(pick))) {
      const hit = seenTarget(items[pick.index], seen.seen, { confidence: pick.confidence, risk: null, ms: pick.ms || 0 });
      hit.pick.risk = await risky(hit);
      return hit;
    }
    const alternatives = items.map((e, i) => ({ id: e.id, label: labels[i], p: pct(seen.close[i].score), name: e.name, frame: candFrame(e) }));
    if (!best || (alternatives[0]?.p || 0) > (best.alternatives[0]?.p || 0)) best = { app: seen.seen.app, pid: seen.seen.pid, pick: { ...pick, confidence: pick.confidence ?? 0 }, alternatives };
  }
  // nothing fits by name: a name on the screen that sounds like it ("Bim IT tracker" → "Beam Eye Tracker Demo"),
  // only a single clear one; several near the top are listed, never guessed
  if (purpose === 'click' && first) {
    const onScreen = [
      ...first.elements.filter(e => !/^Menu/.test(e.role || '') && e.role !== 'SeenText' && clean(e.name)),
      ...(seen?.seen?.items || [])
    ];
    const alike = pickAlike(target, onScreen);
    if (alike?.hit) {
      const el = alike.hit.item;
      const pick = { index: null, confidence: alike.hit.score, alternatives: [], ms: 0, alike: true };
      const hit = el.role === 'SeenText'
        ? seenTarget(el, seen.seen, pick)
        : { path: el.path, name: el.name, expect: el.name, role: el.role, pid: first.pid, bundleId: first.bundleId, context: first.texts.slice(0, 12), dialogText: dialogTextFor(first, el), frame: { x: el.x, y: el.y, w: el.w, h: el.h }, pick };
      hit.pick.risk = await risky({ ...hit, app: first.app });
      return hit;
    }
    if (alike?.close?.length > 1) {
      const alternatives = alike.close.map(c => ({ id: c.item.id, label: labelOf(c.item), p: pct(c.score), name: c.item.name, frame: candFrame(c.item) }));
      keepSeenIds(seen?.seen);
      throw new JevisError('LOW_CONFIDENCE', T(`"${target}" ekranda tam yok; sesçe benzeyen birden çok ad var. Birini #id ile seç.`, `"${target}" isn't on the screen as such; several names sound like it. Pick one by #id.`), { alternatives, app: first.app, pid: first.pid });
    }
  }
  if (best && best.pick.index !== null) {
    keepSeenIds(seen?.seen);
    throw new JevisError('LOW_CONFIDENCE', T(`Jev "${target}" için emin değil (%${pct(best.pick.confidence)}). Adaylardan birini #id ile seçin.`, `Jev isn't sure about "${target}" (${pct(best.pick.confidence)}%). Pick one of the candidates by #id.`), { alternatives: best.alternatives, app: best.app, pid: best.pid });
  }
  if (!best && seen?.seen?.items?.length) {
    const names = seen.seen.items.slice(0, 25).map(e => `#${e.id} ${e.name}`).join(', ');
    throw new JevisError('NOT_FOUND', T(`"${target}" ${seen.seen.app} penceresinde bulunamadı (düğme listesi yok; görüntüsünde okunan yazılar: ${names}).`, `"${target}" wasn't found in ${seen.seen.app}'s window (no control list; words read from its picture: ${names}).`));
  }
  if (best) throw new JevisError('NOT_FOUND', T(`"${target}" ${best.app} içinde bulunamadı (pencere ve menüler).`, `"${target}" wasn't found in ${best.app} (window and menus).`), { alternatives: best.alternatives });
  throw new JevisError('NOT_FOUND', T('Pencerede kullanılabilir öğe yok.', 'The window has no controls to use.'));
}

/**
 * (S20-F) An approval can take minutes (the phone). What the user said yes to must still be what gets pressed: the same
 * front app and window, and, for a point, the same named control under it. A press by path already checks the control's
 * name in the helper (--expect). Changed → nothing is pressed; the model is told to read again and, if still wanted, try
 * once more (that asks again). Nothing here asks by itself: no loop.
 */
async function stillTheSame(before, { pid, point, name } = {}) {
  if (!before) return;
  if (before.behind) return stillBehind(before, { point, name });
  const now = await frontmost().catch(() => null);
  let why = '';
  if (!now) why = T('öndeki pencere okunamadı', "the front window couldn't be read");
  else if (String(now.pid) !== String(before.pid)) why = T(`öndeki uygulama ${before.app || '?'} iken ${now.app || '?'} oldu`, `the front app went from ${before.app || '?'} to ${now.app || '?'}`);
  else if (before.windowId && now.windowId !== before.windowId) why = T('öndeki pencere değişti', 'the front window changed');
  else if (point && name) {
    const hit = await ax('hit', point.x, point.y).catch(() => null);
    if (hit?.found && hit.name && fold(hit.name) !== fold(name)) why = T(`o noktadaki öğe "${name}" iken "${hit.name}" oldu`, `the control at that point went from "${name}" to "${hit.name}"`);
  }
  if (!why) return;
  throw new JevisError('CHANGED', T(`Onay beklenirken ekran değişti (${why}); hiçbir şeye basılmadı. Pencereyi yeniden oku (desktop_read); hâlâ gerekiyorsa bir kez daha dene (kullanıcıya yeniden sorulur). Döngüye girme.`,
    `The screen changed while the user was asked (${why}); nothing was pressed. Read the window again (desktop_read) and, if it is still wanted, try once more (the user is asked again). Don't loop.`), { reread: true });
}

async function guard(el, riskP, actionText, app, target = null) {
  // A button in a dialog is judged with what the dialog says: Jev is asked about the button together with it, and the word
  // test reads it too (confirm.js › needsConfirm dialogText). The tree was read already; nothing is read again.
  const dialogText = el.dialogText || '';
  if (dialogText) {
    const again = await jev.isRisky(`Click or press: ${el.name} (the dialog around it says: ${dialogText})`, { app }).catch(() => null);
    if (again?.p !== null && again?.p !== undefined) riskP = Math.max(riskP ?? 0, again.p);
  }
  const verdict = needsConfirm({ name: el.name, role: el.role, dialogText }, riskP, app || '');
  if (!verdict.ask) return null;
  // What the window says decides what a button does: "Sil" under "Bu belgeyi tutmak istiyor musunuz?" throws a
  // document away. Without it Jev took that "Sil" for something harmless and the user was never asked.
  const said = el.context?.length ? T(`; pencerede: ${el.context.join(' · ').slice(0, 600)}`, `; the window says: ${el.context.join(' · ').slice(0, 600)}`) : '';
  if (await harmlessByKind(verdict, T(`${actionText} (uygulama: ${app}${said})`, `${actionText} (app: ${app}${said})`))) return null;
  // while the question is open, the control it is about is circled on the screen (drawn alongside: the question never waits for it)
  // (not for a window behind: the circle would be drawn over the user's own window)
  const mark = el.frame?.w && !target?.behind && config().overlay?.confirmHighlight !== false
    ? overlay.draw({ shape: 'circle', rect: el.frame, note: T('Buna basmak istiyorum', 'I want to press this'), seconds: 900 }).catch(() => null)
    : null;
  const before = target ? target.behind || await frontmost().catch(() => null) : null;
  const ok = await confirmAction(T(`${APP_NAME} şunu yapmak istiyor:\n\n${actionText}\n\nUygulama: ${app}\nNeden soruluyor: ${verdict.reason}\n\nİzin veriyor musun?`, `${APP_NAME} wants to do this:\n\n${actionText}\n\nApp: ${app}\nWhy you're asked: ${verdict.reason}\n\nDo you allow it?`), { keep: verdict.keep });
  const drawn = await mark;
  if (drawn) overlay.clear(drawn);
  if (!ok) throw new JevisError('DENIED', T(`Kullanıcı izin vermedi: ${actionText}`, `The user didn't allow it: ${actionText}`));
  if (target) await stillTheSame(before, target);
  return { reason: verdict.reason };
}

// Commands that destroy, take over or are hard to undo. In "sormadan yap" mode (guard/no-ask.js) a terminal question is
// skipped like any other, except for these: they are still asked (keep: true). Other terminal text stays as it was.
const SHELL_BAD = [
  /(?:^|[\s;&|`(])rm\s+(?:[^;&|\n]*\s)?(?:-[a-z]*[rf][a-z]*|--recursive|--force|--no-preserve-root)\b/i,
  /(?:^|[\s;&|`(])(?:sudo|doas)\b/i,
  /\bmkfs(?:\.\w+)?\b/i,
  /\bdd\s+[^;\n]*\bof=/i,
  /\bdiskutil\s+(?:erase\w*|zero\w*|secure\w*|partitiondisk|repartition\w*|reformat|apfs\s+(?:delete\w*|erase\w*))/i,
  /\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z|da|k|c|tc|fi)?sh\b/i,
  /(?:\$\(|<\()\s*(?:curl|wget)\b/i,
  /\bgit\s+push\b[^;\n|&]*(?:--force\b|--force-with-lease\b|\s-f\b|\s\+\S)/i,
  /\bgit\s+reset\s+[^;\n|&]*--hard\b/i,
  /\bgit\s+clean\s+[^;\n|&]*-\w*f/i,
  />{1,2}\s*\/dev\/(?!null\b|stdout\b|stderr\b|tty\b|fd\/)\S/i,
  /\bchmod\s+[^;\n|&]*(?:-\w*R|--recursive)\b/i,
  /\bchown\s+[^;\n|&]*(?:-\w*R|--recursive)\b/i,
  /\b(?:killall|pkill)\b/i,
  /\bkill\s+-(?:9|KILL)\s+(?:-1|1)\b/i,
  /(?:^|[\s;&|`(])(?:shutdown|reboot|halt|poweroff)\b/i,
  /\b(?:shred|srm)\b/i,
  /\bfind\b[^;\n|&]*\s-delete\b/i,
  /:\(\)\s*\{/
];
/** Does this terminal text look destructive (rm -rf, sudo, mkfs, dd of=, diskutil erase, curl | sh, git push --force, git reset --hard, > /dev/…, chmod -R, killall, shutdown…)? */
export const looksDestructiveShell = text => SHELL_BAD.some(re => re.test(String(text ?? '')));

async function shellGuard(bundleId, what, text = '') {
  if (!SHELL_APPS.has(bundleId)) return;
  const ok = await confirmAction(T(`${APP_NAME} bir terminale şunu yapmak istiyor:\n\n${what}\n\nTerminale yazılanlar komut olarak çalışabilir. İzin veriyor musun?`, `${APP_NAME} wants to do this in a terminal:\n\n${what}\n\nWhat is typed into a terminal can run as a command. Do you allow it?`), { keep: looksDestructiveShell(text) });
  if (!ok) throw new JevisError('DENIED', T(`Kullanıcı terminal işlemine izin vermedi: ${what}`, `The user didn't allow the terminal action: ${what}`));
}

async function after(pid) {
  await sleep(150);
  const f = await frontmost().catch(() => ({}));
  const base = { app: f.app, window: f.window, changedApp: f.pid !== pid };
  if (!lookingNow()) return base;
  const look = await lookNow(f);
  // (the front app being another one is itself a change)
  return { ...base, ...look, ...(base.changedApp && look.changed === false ? { changed: true } : {}) };
}

// ---------------------------------------------------------------------------
// What an action changed. Every tree read is kept (the last one per app), so an action's result can say what changed
// in the front window against the read just before it: new / gone / changed controls and texts, or that nothing
// changed. A window with no readable controls (a game, a canvas, a CEF app like Steam) gets a small picture instead,
// recorded as the last screenshot so desktop_click_at takes its pixels. Only inside withLook() (the worker's action
// tools, core/tools.js) and only in a process that asked for it (lookAfterActions: the MCP server): the fast path and
// the other callers keep their speed.
// ---------------------------------------------------------------------------

const lookScope = new AsyncLocalStorage();
let lookAllowed = process.env.JEVIS_LOOK_AFTER === '1';
const LOOK_READ_MS = 2000; // the after-read's budget (a slow Chromium tree is cut off, never waited for)
const LOOK_LINES = 25;
const seen = new Map(); // pid → { at, window, elements, texts }

/** Turns the "what changed" block on for this process (the MCP server does). */
export function lookAfterActions(on = true) { lookAllowed = Boolean(on); }
/** Runs fn with the "what changed" block (unless the process didn't ask for it, or a withoutLook is around). */
export function withLook(fn) { return !lookAllowed || lookScope.getStore() === 'off' ? fn() : lookScope.run('on', fn); }
/** Runs fn without it (handry_do's fast path, the Claude tab tools: their own steps need no look). */
export function withoutLook(fn) { return lookScope.run('off', fn); }
const lookingNow = () => lookAllowed && lookScope.getStore() === 'on';

function noteTree(tree) {
  // ids as read() gives them (d1… over the whole list), menus left out (a read with menus isn't the window)
  const elements = (tree.elements || []).map((e, i) => ({ ...e, id: `d${i + 1}`, name: clean(e.name), ctx: clean(e.ctx) })).filter(e => !/^Menu/.test(e.role || ''));
  seen.set(String(tree.pid), { at: Date.now(), window: clean(tree.window), elements, texts: (tree.texts || []).map(clean).filter(Boolean) });
}

const elKey = e => `${e.role}|${e.name || e.subrole || ''}`;
const elState = e => JSON.stringify([e.value ?? '', Boolean(e.disabled), Boolean(e.selected), Boolean(e.focused)]);
const CHROME = /Close|Minimize|Zoom|FullScreen/i; // the window's own buttons

/** before / after snapshots → { added, gone, changed, newTexts, goneTexts } (multisets: two "Sil" buttons are two). */
export function treeDiff(before, now) {
  const pool = new Map();
  for (const e of before.elements) { const k = elKey(e); pool.set(k, [...(pool.get(k) || []), e]); }
  const added = [], changed = [];
  for (const e of now.elements) {
    const list = pool.get(elKey(e));
    if (!list?.length) { added.push(e); continue; }
    const same = list.findIndex(b => elState(b) === elState(e));
    const was = list.splice(same >= 0 ? same : 0, 1)[0];
    if (same < 0) changed.push({ e, was });
  }
  const gone = [...pool.values()].flat();
  const count = list => list.reduce((m, t) => m.set(t, (m.get(t) || 0) + 1), new Map());
  const left = count(before.texts);
  const newTexts = now.texts.filter(t => { const n = left.get(t) || 0; if (n) { left.set(t, n - 1); return false; } return true; });
  const goneTexts = [...left.entries()].flatMap(([t, n]) => Array(n).fill(t));
  return { added, gone, changed, newTexts, goneTexts };
}

const short = (s, n = 100) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Did anything change between two reads of a window? (S20-C, the brake: a boolean for the code, not words to match) */
export function treeChanged(before, now) {
  const d = treeDiff(before, now);
  return Boolean(d.added.length || d.gone.length || d.changed.length || d.newTexts.length || d.goneTexts.length);
}

/** The "now" block's lines: what changed (or the window's first controls when there is nothing to compare with). */
export function changeLines(before, now, { validId = () => false, max = LOOK_LINES } = {}) {
  const id = e => (validId(e) ? `#${e.id} ` : '');
  let lines;
  let fresh = false;
  if (!before) {
    fresh = true;
    lines = [...now.elements.filter(e => !CHROME.test(e.subrole || '')).map(e => `${id(e)}${labelOf(e)}`), ...now.texts.map(t => `"${short(t)}"`)];
  } else {
    const d = treeDiff(before, now);
    lines = [
      ...d.added.map(e => `+ ${id(e)}${labelOf(e)}`),
      ...d.changed.map(({ e }) => `~ ${id(e)}${labelOf(e)}`),
      ...d.newTexts.map(t => `+ "${short(t)}"`),
      ...d.gone.map(e => `− ${labelOf(e)}`),
      ...d.goneTexts.map(t => `− "${short(t)}"`)
    ];
  }
  const more = lines.length - max;
  const head = fresh
    ? T(`Pencerede şimdi (${now.elements.length} öğe${more > 0 ? `, ilk ${max} satır` : ''}):`, `In the window now (${now.elements.length} controls${more > 0 ? `, first ${max} lines` : ''}):`)
    : lines.length
      ? T(`Değişenler (+ yeni, − giden, ~ değişen${more > 0 ? `; ilk ${max} satır` : ''}):`, `What changed (+ new, − gone, ~ changed${more > 0 ? `; first ${max} lines` : ''}):`)
      : T('Pencerede hiçbir şey değişmedi (aynı öğeler ve metinler).', 'Nothing changed in the window (same controls and texts).');
  return [head, ...lines.slice(0, max), ...(more > 0 ? [T(`… ve ${more} satır daha (hepsi: desktop_read)`, `… and ${more} more lines (all of them: desktop_read)`)] : [])];
}

async function readWithin(pid, ms) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); });
  // remember: false: the #dN ids the worker already has stay as they were (an id is shown below only when it is still that control)
  return Promise.race([read({ app: Number(pid) || pid, remember: false }).catch(() => null), late]).finally(() => clearTimeout(timer));
}

// (S18 follow-up) A window the session reads with desktop_look (core/eye.js) gets no picture in action results: the
// eye keeps the pictures out of the deciding model's context, and an attached picture after every move would put them
// back. Per window (pid + window id, or pid + title), for LOOK_QUIET_MS after the last look, in this process (= one
// session). desktop_screenshot and desktop_wait change still give pictures. Setting eye.quietActions (default true).
export const LOOK_QUIET_MS = 120_000;
const lookedAt = new Map(); // "pid:id:<windowId>" / "pid:t:<title>" → when desktop_look last read it
/** desktop_look read this window ({ pid, windowId, window }). */
export function noteLooked(f, at = Date.now()) {
  if (!f?.pid) return;
  if (f.windowId) lookedAt.set(`${f.pid}:id:${f.windowId}`, at);
  if (f.window) lookedAt.set(`${f.pid}:t:${f.window}`, at);
}
/** Was this window read with desktop_look within LOOK_QUIET_MS (and is the setting on)? */
export function lookedRecently(f, now = Date.now()) {
  if (!f?.pid || config().eye?.quietActions === false) return false;
  const at = Math.max(f.windowId ? lookedAt.get(`${f.pid}:id:${f.windowId}`) || 0 : 0, f.window ? lookedAt.get(`${f.pid}:t:${f.window}`) || 0 : 0);
  return at > 0 && now - at < LOOK_QUIET_MS;
}

/** The front window after an action: { now: text lines, shot?: { base64, mimeType, width, height, path } }. quiet: false
 * (desktop_wait change) always gives the picture. */
async function lookNow(f, { quiet = true, behind = false } = {}) {
  if (!f?.pid) return {};
  const started = Date.now();
  const kept = seen.get(String(f.pid));
  const before = kept && Date.now() - kept.at < 120_000 ? kept : null; // an old read says nothing about this action
  let r = await readWithin(f.pid, LOOK_READ_MS);
  let now = r ? seen.get(String(f.pid)) : null;
  // the UI may still be on its way (a sheet sliding in): one more short look when nothing changed yet and the read was quick
  if (now && before && Date.now() - started < 400 && !changeLines(before, now).slice(1).length) {
    await sleep(150);
    r = (await readWithin(f.pid, LOOK_READ_MS)) || r;
    now = seen.get(String(f.pid)) || now;
  }
  if (!r || !now) return { now: T('(Pencerenin öğeleri zamanında okunamadı; gerekirse desktop_read.)', "(The window's controls weren't read in time; use desktop_read if needed.)") };
  const saved = loadState().desktop;
  const validId = e => String(saved?.pid) === String(f.pid) && saved.ids?.[e.id]?.path === e.path && saved.ids[e.id].name === e.name;
  const readable = now.elements.filter(e => (e.name || e.value) && !CHROME.test(e.subrole || ''));
  if (readable.length < 3 && now.texts.length < 2 && f.windowId) {
    // nothing to read in this window: a small picture of it instead (none when the session reads it with desktop_look)
    if (quiet && lookedRecently(f)) return { now: T('Görüntü eklenmedi (bu pencereyi desktop_look ile okuyorsun); görmen gerekirse desktop_screenshot al.', 'No picture attached (you are reading this window with desktop_look); take desktop_screenshot if you need to see it.') };
    const s = await screenshot({ max: 900, ...(behind ? { window: f } : {}) }).catch(() => null);
    if (s) return { now: T(`Bu pencerenin okunabilir öğesi yok; küçük bir görüntüsü ekte (${s.width}×${s.height} piksel; desktop_click_at bu piksellerle tıklar).`, `This window has no readable controls; a small picture of it is attached (${s.width}×${s.height} pixels; desktop_click_at clicks in these pixels).`), shot: s };
  }
  // changed: true / false when there was an earlier read to compare with; absent otherwise (unknown: never counted by the brake)
  return { now: changeLines(before, now, { validId }).join('\n'), ...(before ? { changed: treeChanged(before, now) } : {}) };
}

const waitUser = () => new JevisError('WAIT_USER', T('Ekranda kullanıcıya soru soran bir onay penceresi açık. Cevabını bekle; o sırada ekrana dokunmuyorum.', "A confirmation dialog is open on the screen, asking the user something. Wait for the answer; I don't touch the screen meanwhile."));
/** No touching the screen while a confirmation dialog waits for the user (a click could answer it). */
function notDuringDialog() {
  if (dialogOpen()) throw waitUser();
}

// ---------------------------------------------------------------------------------------------------------------
// Behind the front window (background mode, core/background.js): a model's step in an app that isn't in front is done
// there. The app is never activated, the user's pointer never moves, nothing is posted to the global event stream; the
// helper's `behind` command tries accessibility first, then events sent to that process only, and answers NEEDS_FRONT
// when neither can do it. It never goes on to the front by itself: the model asks the user, or passes front: true.

const WHY_FRONT = {
  window: () => T('penceresi bu masaüstünde görünmüyor: küçültülmüş, gizli ya da başka bir masaüstünde', "its window doesn't show on this desktop: minimized, hidden or on another desktop"),
  other_window: () => T('tuşlar uygulamanın başka bir penceresine giderdi', 'the keys would go to another window of the app'),
  focus_unknown: () => T('uygulamada hangi alanın odakta olduğu bilinmiyor', "which field has the app's focus isn't known"),
  focus_field: () => T('o alan arkadayken odağa alınamadı', "that field couldn't be given the focus while the app is behind"),
  menu: () => T('açılan menü ekranın önünde açılır ve kullanıcının tıklamasını kapardı', "a menu would open over the user's window and take their next click"),
  outside: () => T('öğe pencerenin görünen yerinde değil', "the control isn't in the visible part of the window"),
  no_field: () => T('yazılacak bir alan bulunamadı', 'no field to type into was found'),
  no_press: () => T('bu öğeye arkadayken basılamıyor', "this control can't be pressed while the app is behind"),
  no_effect: () => T('bu uygulama arkadayken gönderileni işlemiyor (daha önce denendi)', "this app doesn't act on what it is sent while behind (tried before)"),
  raise: () => T('bu, pencereyi öne getirmek demek', 'this means bringing the window to the front')
};
const needsFront = (app, why) => new JevisError('NEEDS_FRONT', T(
  `Bu adım için ${app || 'uygulama'} önde olmalı (${(WHY_FRONT[why] || WHY_FRONT.no_press)()}); hiçbir şey yapmadım. Kullanıcıya tek kısa cümleyle sor; evet derse aynı çağrıyı front: true ile yap.`,
  `For this step ${app || 'the app'} has to be in front (${(WHY_FRONT[why] || WHY_FRONT.no_press)()}); I did nothing. Ask the user in one short sentence; if they say yes, make the same call with front: true.`), { why });
const targetInUse = (app, out = null) => new JevisError('USER_BUSY', T(
  `${app || 'Arkada çalıştığın uygulama'} şimdi önde: kullanıcı ona geçti ya da onu kullanıyor.${typedPart(out)} Durdum. Kullanıcıya kısaca söyle; kendiliğinden yeniden deneme. Kullanıcı "sen devam et" derse front: true ile, başka uygulamaya geçerse arkada sürdür.`,
  `${app || 'The app you were working in'} is in front now: the user went to it or is using it.${typedPart(out)} I stopped. Tell the user briefly; don't retry on your own. If they say "go on", use front: true; if they move to another app, carry on behind.`), { reason: 'user' });

/**
 * The window to work on behind the front one, or null: do it the usual way (mode off, the user's own command, no app
 * named, front: true, or the app is in front). target: "#d12" belongs to the app it was read from; shot: the last
 * screenshot, for its pixels. { behind: true, app, pid, helperPid?, bundleId, version, window, windowId, bounds }
 */
async function behindTarget({ app, target, shot, front = false } = {}) {
  if (!mayWorkBehind()) return null;
  if (front) { forgetBehind(); return null; }
  const saved = /^#[dt]\d+/.test(String(target ?? '').trim()) ? loadState().desktop : null;
  const pid = saved?.pid ?? (app ? (await appArgs(app))[1] : shot?.pid);
  if (!pid) return null;
  const now = await frontmost();
  if (String(now.pid) === String(pid)) {
    if (workedBehind(pid)) throw targetInUse(now.app);
    return null;
  }
  const f = await ax('frontmost', '--pid', pid, '--behind');
  if (isCard(f)) throw noCard();
  if (!f.windowId || !f.bounds) throw needsFront(f.app, 'window');
  return { ...f, behind: true };
}

// ---- in front, without the user's mouse

const WHY_MOUSE = {
  drag: () => T('sürükleme gerçek fareyle yapılır', 'dragging needs the real mouse'),
  right: () => T('o öğenin menüsü fare olmadan açılmıyor', "its menu doesn't open without the mouse"),
  space: () => T('öbür ekranın masaüstünü değiştirmek için imlecin orada olması gerekiyor', 'the pointer has to be on the other display to switch its desktop'),
  asked: () => T('ikinci fare burada bir şey yapmadı', 'the second mouse did nothing here'),
  no_effect: () => T('bu uygulama ikinci fareyi kabul etmiyor (daha önce denendi)', "this app doesn't accept the second mouse (tried before)"),
  no_press: () => T('bu öğeye ikinci fareyle basılamıyor', "this control can't be pressed with the second mouse")
};
const whyMouse = why => (WHY_MOUSE[why] || WHY_MOUSE.no_press)();
const needsMouse = (app, why) => new JevisError('NEEDS_MOUSE', T(
  `Bunun için kullanıcının kendi faresi gerekirdi (${whyMouse(why)}); hiçbir şey yapmadım, fare onun. Başka bir öğe ya da klavye yolu varsa onu dene; yoksa kısaca söyle.`,
  `This would need the user's own mouse (${whyMouse(why)}); I did nothing, the mouse is theirs. Try another control or a keyboard way if there is one; else say so briefly.`), { why });

/** (background mode) An app to work in with the second mouse while it is in front, or null: the real mouse as always (mode off, or lent). */
async function frontTarget(pid) {
  if (!mouseIsTheirs() || !pid) return null;
  const f = await ax('frontmost', '--pid', pid, '--behind');
  if (isCard(f)) throw noCard();
  return { ...f, inFront: true };
}

/**
 * A step in the front app: with the second mouse; when that can't do it (or `lend`: the model says it did nothing), the
 * user is asked for their own on a card, once per app for ten minutes, and `real` runs with it. target: what
 * stillTheSame compares after the question.
 */
async function withSecondMouse(b, kind, args, place, { what, target = null, lend = false, counts = true, real }) {
  let why = lend ? 'asked' : null;
  if (!why) {
    try {
      const out = await doBehind(b, kind, args, place);
      return { method: out.method, ...(await afterBehind(b, kind, out, { counts })) };
    } catch (err) {
      if (err.code !== 'NEEDS_MOUSE') throw err;
      why = err.why;
    }
  }
  return borrowMouse(b, why, what, real, target);
}

async function borrowMouse(b, why, what, real, target = null) {
  const id = b.bundleId || b.app;
  if (!mouseLent(id)) {
    const before = target ? await frontmost().catch(() => null) : null;
    // keep: asked in "sormadan yap" mode too. The mode promises the mouse stays theirs; only they can lend it.
    const ok = await confirmAction(T(
      `${APP_NAME} şunun için senin fareni kullanmak istiyor:\n\n${what}\n\nUygulama: ${b.app}\nNeden: ${whyMouse(why)}\n\nİşi bitince faren eski yerine döner. Evet dersen ${b.app} için 10 dakika yeniden sorulmaz.\n\nFareni kullansın mı?`,
      `${APP_NAME} wants to use your mouse for this:\n\n${what}\n\nApp: ${b.app}\nWhy: ${whyMouse(why)}\n\nYour pointer goes back to where it was. If you say yes, you aren't asked again for ${b.app} for 10 minutes.\n\nMay it use your mouse?`), { keep: true });
    if (!ok) throw new JevisError('DENIED', T('Kullanıcı faresini vermedi; hiçbir şey yapılmadı. Başka yol arama, kısaca söyle.', "The user kept their mouse; nothing was done. Don't look for another way; say so briefly."));
    if (target) await stillTheSame(before, target);
    lendMouse(id);
  }
  return withLentMouse(real);
}

/** Would this call work behind the front window? (core/yield.js: the user's mouse and keyboard don't hold such a call back) */
export async function actsBehind(name, args = {}) {
  if (!mayWorkBehind() || args.front) return false;
  if (name === 'desktop_open_app') return true;
  const byShot = name === 'desktop_click_at' || (name === 'desktop_scroll' && args.x !== undefined);
  try { return Boolean(await behindTarget({ app: args.app, target: args.target, shot: byShot ? loadState().shot : null })); } catch { return true; } // its own error says why
}

/** Where the second pointer goes: written to mouse.json with the window it belongs to (app/macos/Cursor.swift › SecondPointer). */
const SECOND_STAYS_MS = 4000;
let lastSecond = { window: null, p: null };
function signalBehind(b, kind, p, ms = 0, done = true) { // done: the click was made (its ring)
  if (!b.windowId) return;
  if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) {
    // a key, a menu item, text into the focused field: no place of its own. The pointer still shows which window Handry
    // works in: where it was last there, else the window's middle; no ring, nothing was clicked at that point
    const w = b.bounds;
    p = lastSecond.window === b.windowId ? lastSecond.p : w ? { x: w.X + w.Width / 2, y: w.Y + w.Height / 2 } : null;
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return;
    done = false;
  }
  lastSecond = { window: b.windowId, p: { x: p.x, y: p.y } };
  const at = Date.now();
  writeMouseSignal({ at, until: at + ms + SECOND_STAYS_MS, kind, x: Math.round(p.x), y: Math.round(p.y), second: true, windowId: b.windowId, ...(done ? { done } : {}) });
}
const middle = r => (r?.w ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : r);

/** One helper step behind the front window, by the ways that are worth trying in this app. place: a frame or a point. */
async function doBehind(b, kind, args, place = null) {
  const ways = waysFor(b.bundleId, b.version, b.inFront ? `${kind}Front` : kind);
  if (!ways.ax && !ways.event) throw b.inFront ? needsMouse(b.app, 'no_effect') : needsFront(b.app, 'no_effect');
  notDuringDialog();
  // "changed" needs a read from before the action
  if (lookingNow() && !(Date.now() - (seen.get(String(b.pid))?.at || 0) < 120_000)) await readWithin(b.pid, LOOK_READ_MS);
  const mark = kind === 'keys' ? 'type' : kind;
  if (!b.inFront) noteBehind(b.pid);
  signalBehind(b, mark, middle(place), 2000, false);
  try {
    const out = await ax('behind', ...args, '--pid', b.pid, ...(b.inFront ? ['--in-front'] : ['--window', b.windowId]), ...(ways.ax ? [] : ['--no-ax']), ...(ways.event ? [] : ['--no-events']));
    signalBehind(out.window ? { ...b, windowId: out.window } : b, mark, out.x !== undefined ? out : middle(place));
    return out;
  } catch (err) {
    // the helper doesn't know the app's name
    if (err.code === 'NEEDS_FRONT' && err.why) throw b.inFront ? needsMouse(b.app, err.why) : needsFront(b.app, err.why);
    throw err;
  }
}

/** The target window after a step behind (never the front one), and what the step taught about this app. */
async function afterBehind(b, kind, out, { counts = true } = {}) {
  if (b.inFront) {
    const res = await after(b.pid);
    const changed = res.changed === undefined ? undefined : res.changed || out.moved === true;
    // an accessibility press that was taken is trusted, as always in front (a "Copy" button shows nothing); an event an app
    // doesn't take leaves no error, only a window where nothing happened
    if (out.way === 'event' && (changed === true || (changed === false && counts))) noteWay(b.bundleId, b.version, `${kind}Front`, 'event', changed);
    const unsure = out.way === 'event' && lookingNow() && changed !== true;
    return { ...res, way: out.way, ...(changed === undefined ? {} : { changed }), ...(unsure ? { note: T('İkinci fareyle yapıldı. Ekranda bir şey olmadıysa bu uygulama onu kabul etmiyor olabilir: aynı çağrıyı own_mouse: true ile yap, kullanıcıya faresi sorulur.', "Done with the second mouse. If nothing happened on the screen, this app may not accept it: make the same call with own_mouse: true, and the user is asked for their mouse.") } : {}) };
  }
  await sleep(150);
  const f = await ax('frontmost', '--pid', b.pid, '--behind').catch(() => null);
  const now = await frontmost().catch(() => null);
  const came = String(now?.pid) === String(b.pid);
  const base = { app: f?.app ?? b.app, window: f?.window ?? b.window, behind: !came, changedApp: false, way: out.way };
  // accessibility writing is checked by the helper itself: the text is in the field
  if (out.way === 'ax' && kind === 'keys') noteWay(b.bundleId, b.version, kind, 'ax', true);
  if (came) base.note = T(`${base.app} kendisi öne geldi (ya da kullanıcı ona geçti).`, `${base.app} came to the front on its own (or the user went to it).`);
  if (!lookingNow()) return base;
  const look = await lookNow({ ...b, ...(f || {}) }, { behind: true });
  const changed = look.changed === undefined ? undefined : look.changed || out.moved === true || (f && f.windowId !== b.windowId);
  if (out.way && !(out.way === 'ax' && kind === 'keys') && (changed === true || (changed === false && counts))) noteWay(b.bundleId, b.version, kind, out.way, changed);
  return { ...base, ...look, ...(changed === undefined ? {} : { changed }) };
}

/** The focused control of the app behind: what a key would go to. */
async function focusBehind(b) {
  const f = await ax('focused', '--pid', b.pid).catch(() => null);
  return f?.found ? { role: f.role || '', name: f.name || '' } : { role: '', name: '' };
}

/** (stillTheSame for background mode) After a question: the TARGET window must be the same one, and still behind. */
async function stillBehind(b, { point, name, focus } = {}) {
  const front = await frontmost().catch(() => null);
  if (String(front?.pid) === String(b.pid)) throw targetInUse(b.app);
  const now = await ax('frontmost', '--pid', b.pid, '--behind').catch(() => null);
  let why = '';
  if (!now?.windowId) why = T(`${b.app} penceresi okunamadı`, `${b.app}'s window couldn't be read`);
  else if (now.windowId !== b.windowId || clean(now.window) !== clean(b.window)) why = T(`${b.app} içinde başka bir pencere var`, `${b.app} shows another window`);
  else if (point && name) {
    const hit = await ax('hitin', point.x, point.y, '--pid', b.helperPid || b.pid).catch(() => null);
    if (hit?.found && hit.name && fold(hit.name) !== fold(name)) why = T(`o noktadaki öğe "${name}" iken "${hit.name}" oldu`, `the control at that point went from "${name}" to "${hit.name}"`);
  } else if (focus) {
    const f = await focusBehind(b);
    if (f.role !== focus.role || f.name !== focus.name) why = T('odak başka bir alana geçti', 'the focus went to another field');
  }
  if (!why) return;
  throw new JevisError('CHANGED', T(`Arkadaki pencere değişti (${why}); hiçbir şeye basılmadı. Yeniden oku (desktop_read, app ile); hâlâ gerekiyorsa bir kez daha dene. Döngüye girme.`,
    `The window behind changed (${why}); nothing was pressed. Read it again (desktop_read with app) and, if it is still wanted, try once more. Don't loop.`), { reread: true });
}

/** type() behind the front window: the same questions, asked about the target app. */
async function typeBehind(b, target, text, submit) {
  const el = target ? await resolve(target, 'type', { app: b.pid }) : null;
  const focus = el ? null : await focusBehind(b);
  await shellGuard(b.bundleId, T(`"${text}" yazmak${submit ? ' ve Enter\'a basmak' : ''}`, `type "${text}"${submit ? ' and press Enter' : ''}`), text);
  await typeSendGuard(b, text, submit);
  await stillBehind(b, { focus });
  let res = await doBehind(b, 'keys', ['text', el ? el.path : '-', text], el?.frame);
  let approval = null;
  if (submit) {
    if (el) {
      const risk = await jev.isRisky(`Press Enter after typing into "${el.name}"`, { app: b.bundleId });
      approval = await guard(el, risk.p, T(`"${el.name}" alanında Enter'a basmak`, `press Enter in "${el.name}"`), b.bundleId, { pid: el.pid, behind: b });
    }
    res = await doBehind(b, 'keys', ['key', 'return', ...(el ? ['--focus', el.path] : [])], el?.frame);
  }
  return { ...(el ? { element: { name: el.name, role: el.role }, jev: { confidence: pct(el.pick.confidence), ms: el.pick.ms } } : {}), typed: text.length, method: res.method, approval, ...(await afterBehind(b, 'keys', res)) };
}

/** After `open -g`: waits until the app runs and shows a window (some never do), without bringing it forward. */
async function openedBehind(isIt, opened) {
  let last = null;
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    const app = (await apps().catch(() => [])).find(a => isIt({ app: a.name, bundleId: a.bundleId }));
    if (!app) continue;
    last = await ax('frontmost', '--pid', app.pid, '--behind').catch(() => null);
    if (last?.windowId) break;
  }
  if (!last) throw new JevisError('NO_APP', T(`${opened} açılıyor ama henüz çalışır görünmüyor; biraz sonra desktop_read (app ile) ile bak.`, `${opened} is opening but isn't running yet; look a little later with desktop_read (with app).`));
  const now = await frontmost().catch(() => null);
  const behind = String(now?.pid) !== String(last.pid);
  if (behind) noteBehind(last.pid);
  return {
    ...last, behind,
    ...(last.windowId ? {} : { note: T('Uygulama çalışıyor ama bu masaüstünde açık penceresi yok.', "The app is running but has no window on this desktop.") }),
    ...(lookingNow() && last.windowId ? await lookNow(last, { behind: true }) : {})
  };
}

export async function click(target, { app, front = false, ownMouse = false } = {}) {
  notDuringDialog();
  await ensureTrusted();
  const b = await behindTarget({ app, target, front: front || ownMouse });
  const el = await resolve(target, 'click', { app: b ? b.pid : app, withRisk: true });
  const alike = el.pick?.alike ? { note: T(`"${target}" ekranda yoktu; sesçe en yakın ad "${el.name}" (%${pct(el.pick.confidence)}).`, `"${target}" wasn't on the screen; the name that sounds closest is "${el.name}" (${pct(el.pick.confidence)}%).`) } : {};
  if (el.seen) {
    // a word read from the window's picture: a click at its middle, the same way as desktop_click_at
    const res = await clickPoint(el.point, { pid: el.pid, app: el.app, name: el.name, frame: el.frame, riskP: el.pick.risk, windowed: true, behind: b, ownMouse, description: T(`"${el.name}" yazısı`, `the words "${el.name}"`) });
    return { element: { name: el.name, role: 'seen text' }, jev: { confidence: pct(el.pick.confidence), ms: el.pick.ms }, method: 'click', ...alike, ...res };
  }
  if (b) {
    const approval = await guard(el, el.pick.risk, T(`"${el.name}" öğesine basmak`, `press "${el.name}"`), b.app, { pid: el.pid, behind: b });
    const res = await doBehind(b, 'click', ['press', el.path, '--expect', el.expect || ''], el.frame);
    // a menu item often shows nothing in the window: that says nothing about the way
    return { element: { name: el.name, role: el.role }, jev: { confidence: pct(el.pick.confidence), ms: el.pick.ms }, method: res.method, approval, ...alike, ...(await afterBehind(b, 'click', res, { counts: !String(el.path).startsWith('m') })) };
  }
  const approval = await guard(el, el.pick.risk, T(`"${el.name}" öğesine basmak`, `press "${el.name}"`), (await frontmost()).app, { pid: el.pid });
  const element = { element: { name: el.name, role: el.role }, jev: { confidence: pct(el.pick.confidence), ms: el.pick.ms }, approval, ...alike };
  const press = async () => { const res = await pressControl(el.path, '--pid', el.pid, '--expect', el.expect || ''); return { method: res.method, ...(await after(el.pid)) }; };
  const own = await frontTarget(el.pid);
  if (!own) return { ...element, ...(await press()) };
  return { ...element, ...(await withSecondMouse(own, 'click', ['press', el.path, '--expect', el.expect || ''], el.frame, {
    what: T(`"${el.name}" öğesine tıklamak`, `click "${el.name}"`), target: { pid: el.pid }, lend: ownMouse, counts: !String(el.path).startsWith('m'),
    // lent because an accessibility press did nothing: a real click in its middle
    real: async () => {
      if (!ownMouse || !el.frame?.w) return press();
      const p = middle(el.frame);
      await ensureFront(el.pid);
      await ax('click', Math.round(p.x), Math.round(p.y), '--pid', el.pid);
      return { method: 'click', ...(await after(el.pid)) };
    }
  })) };
}

/**
 * Text with a line break (or with Enter pressed after it) typed into a mail or chat app by a model: the line break
 * sends the message there, so it is asked like the Send button. The user's own typing (guard/direct.js) is not.
 */
async function typeSendGuard(front, text, submit) {
  if (isDirect() || !isSendApp(front.bundleId)) return;
  const breaks = /[\r\n]/.test(String(text));
  if (!breaks && !submit) return;
  const what = breaks ? T('satır sonu olan bir metin yazmak', 'type text with a line break') : T('yazıp Enter\'a basmak', 'type and press Enter');
  const ok = await confirmAction(T(`${APP_NAME} "${front.app || front.bundleId}" içinde ${what} istiyor (satır sonu mesajı ya da e-postayı gönderebilir).\n\nİzin veriyor musun?`, `${APP_NAME} wants to ${what} in "${front.app || front.bundleId}" (a line break can send the message or e-mail).\n\nDo you allow it?`));
  if (!ok) throw new JevisError('DENIED', T('Kullanıcı izin vermedi: yazıp gönderme', "The user didn't allow it: typing that sends"));
}

/** With a target: fills that field. Without: types into whatever has focus. */
export async function type(target, text, { app, submit = false, front: inFront = false } = {}) {
  notDuringDialog();
  await ensureTrusted();
  const b = await behindTarget({ app, target, front: inFront });
  if (b) return typeBehind(b, target, text, submit);
  if (!target) {
    const front = await ensureFront(app);
    await shellGuard(front.bundleId, T(`"${text}" yazmak${submit ? ' ve Enter\'a basmak' : ''}`, `type "${text}"${submit ? ' and press Enter' : ''}`), text);
    await typeSendGuard(front, text, submit);
    await ax('type', text);
    if (submit) await ax('key', 'return');
    return { typed: text.length, ...(await after(front.pid)) };
  }
  const el = await resolve(target, 'type', { app });
  await shellGuard(el.bundleId, T(`"${text}" yazmak`, `type "${text}"`), text);
  await typeSendGuard({ bundleId: el.bundleId, app: el.app || app }, text, submit);
  const res = await setValue(el, text);
  let approval = null;
  if (submit) {
    const risk = await jev.isRisky(`Press Enter after typing into "${el.name}"`, { app: el.bundleId });
    approval = await guard(el, risk.p, T(`"${el.name}" alanında Enter'a basmak`, `press Enter in "${el.name}"`), el.bundleId, { pid: el.pid });
    await ax('key', 'return');
  }
  return { element: { name: el.name, role: el.role }, jev: { confidence: pct(el.pick.confidence), ms: el.pick.ms }, typed: text.length, method: res.method, approval, ...(await after(el.pid)) };
}

/** Writes into a field: through accessibility, else with the keyboard, which needs the focus in it (a click). */
async function setValue(el, text) {
  const write = () => ax('setvalue', el.path, text, '--pid', el.pid);
  try { return await write(); } catch (err) {
    if (err.code !== 'NEEDS_MOUSE') throw err;
    const b = await frontTarget(el.pid);
    return borrowMouse(b || { app: el.app || '', bundleId: el.bundleId }, 'no_press', T(`"${el.name}" alanına tıklayıp yazmak`, `click into "${el.name}" and type`), write, { pid: el.pid });
  }
}

/** Presses a control by the accessibility path a read gave (expect: its name; a window that changed is not pressed). */
export async function pressPath(elPath, { pid, expect = '' } = {}) {
  notDuringDialog();
  await ensureTrusted();
  return pressControl(elPath, '--pid', pid, '--expect', expect);
}

/** Gives the keyboard focus to a control by the accessibility path a read gave. */
export async function focusPath(elPath, { pid } = {}) {
  notDuringDialog();
  await ensureTrusted();
  return ax('focus', elPath, '--pid', pid);
}

/**
 * Keys and keyboard typing go to whatever app is in front. When the caller
 * names an app, it must really be in front first; otherwise nothing is sent.
 */
async function ensureFront(app) {
  if (!app) return frontmost();
  const target = await appArgs(app);
  let front = await frontmost();
  for (let i = 0; i < 10 && String(front.pid) !== String(target[1]); i++) {
    if (i === 0) await ax('activate', ...target).catch(() => {});
    await sleep(150);
    front = await frontmost();
  }
  if (String(front.pid) !== String(target[1])) {
    const name = typeof app === 'number' ? (await apps()).find(a => a.pid === app)?.name || T('Uygulama', 'The app') : app;
    throw new JevisError('NOT_FRONT', T(`${name} öne getirilemedi (önde: ${front.app}); hiçbir şey gönderilmedi. Ekranda cevap bekleyen bir sistem sorusu olabilir.`, `Couldn't bring ${name} to the front (in front: ${front.app}); nothing was sent. A system question may be waiting for an answer on the screen.`));
  }
  return front;
}

/** Does this key send a message or an e-mail in a mail or chat app? ⌘Return (and ⌘⇧Return, ⌘⇧D in Mail), and Return where a message is typed. */
async function sendsByKey(front, parsed) { // front: the app the key goes to (behind: true, in background mode)
  if (parsed.key === 'return' && parsed.mods.has('cmd')) return true;
  if (front.bundleId === 'com.apple.mail' && parsed.key === 'd' && parsed.mods.has('cmd') && parsed.mods.has('shift')) return true; // Mail's Send
  if (parsed.key !== 'return' || parsed.mods.size > 0) return false;
  // plain Return: sends in a message field, only breaks the line in a search box: the focused element says which
  const focus = await ax('focused', ...(front.behind ? ['--pid', front.pid] : [])).catch(() => null);
  if (!focus || focus.found === false) return true; // can't tell in a chat app: ask
  return focus.role === 'TextArea'; // a multi-line text area is the composer; a single-line field (search) isn't
}

async function sendKeyGuard(front, combo, parsed) {
  if (!(await sendsByKey(front, parsed))) return;
  const ok = await confirmAction(T(`${APP_NAME} "${front.app}" içinde ${combo} tuşuna basmak istiyor (yazılan mesaj ya da e-posta gönderilebilir).\n\nİzin veriyor musun?`, `${APP_NAME} wants to press ${combo} in "${front.app}" (the message or e-mail you typed may be sent).\n\nDo you allow it?`));
  if (!ok) throw new JevisError('DENIED', T(`Kullanıcı izin vermedi: ${combo} (gönderme)`, `The user didn't allow it: ${combo} (sending)`));
}

export async function key(combo, { app, front: inFront = false } = {}) {
  notDuringDialog();
  await ensureTrusted();
  const parsed = parseCombo(combo);
  const b = await behindTarget({ app, front: inFront });
  const focus = b ? await focusBehind(b) : null;
  const front = b || await ensureFront(app);
  if (isDangerousCombo(combo)) {
    const ok = await confirmAction(T(`${APP_NAME} "${front.app}" içinde ${combo} kısayoluna basmak istiyor (uygulama kapanabilir ya da veri silinebilir).\n\nİzin veriyor musun?`, `${APP_NAME} wants to press ${combo} in "${front.app}" (the app may quit or data may be deleted).\n\nDo you allow it?`));
    if (!ok) throw new JevisError('DENIED', T(`Kullanıcı izin vermedi: ${combo}`, `The user didn't allow it: ${combo}`));
  }
  const plainReturn = parsed.key === 'return' && parsed.mods.size === 0;
  if (plainReturn) await shellGuard(front.bundleId, T('Enter\'a basmak (yazılı komut çalışır)', 'press Enter (the typed command runs)'));
  // sending by keyboard is asked like the Send button (unless the user asked for this key themselves: guard/direct.js)
  if (!isDirect() && isSendApp(front.bundleId)) await sendKeyGuard(front, combo, parsed);
  if (b) {
    if (focus) await stillBehind(b, { focus });
    const res = await doBehind(b, 'keys', ['key', combo]);
    // a shortcut that copies or saves shows nothing: it says nothing about the way
    return { key: combo, method: res.method, ...(await afterBehind(b, 'keys', res, { counts: !parsed.mods.has('cmd') && !parsed.mods.has('ctrl') })) };
  }
  await ax('key', combo);
  return { key: combo, ...(await after(front.pid)) };
}

/**
 * Scrolls an app's front window: over its middle, or over a point (x, y) of the last desktop_screenshot
 * (a side panel, a list). The pointer moves there first, so the scroll goes to that window and not to what was under the mouse.
 */
/** Where the wheel goes in a window: its middle, or with side 'left' / 'right' at 20% / 80% of its width (middle height). */
export function scrollPoint(b, side) {
  if (!b) return undefined;
  const fx = side === 'left' ? 0.2 : side === 'right' ? 0.8 : 0.5;
  return { x: Math.round(b.X + b.Width * fx), y: Math.round(b.Y + b.Height / 2) };
}

export async function scroll(direction = 'down', amount = 400, { app, x, y, side, front: inFront = false, ownMouse = false } = {}) {
  notDuringDialog();
  inFront ||= ownMouse;
  await ensureTrusted();
  const px = Math.max(50, Math.min(5000, Math.round(Number(amount) || 400)));
  const dy = direction === 'up' ? px : direction === 'down' ? -px : 0;
  const dx = direction === 'left' ? px : direction === 'right' ? -px : 0;
  let front, point, b = null;
  if (x !== undefined && y !== undefined) {
    const shot = loadState().shot;
    if (!shot || Date.now() - shot.at > SHOT_MAX_AGE_MS) throw new JevisError('NO_SHOT', T('Bir noktada kaydırmak için önce desktop_screenshot al (ya da x, y vermeden pencerenin ortasında kaydır).', 'To scroll at a point, take a desktop_screenshot first (or scroll in the middle of the window by leaving out x, y).'));
    b = shot.windowId ? await behindTarget({ shot, front: inFront }) : null;
    front = b || await ensureFront(shot.pid);
    let area = shot.area;
    if (shot.windowId) {
      if (front.windowId !== shot.windowId) throw new JevisError('STALE', otherWindow(shot.app));
      area = { ...area, x: front.bounds.X, y: front.bounds.Y };
    }
    point = { x: Math.round(area.x + (Number(x) * area.w) / shot.image.w), y: Math.round(area.y + (Number(y) * area.h) / shot.image.h) };
  } else {
    b = await behindTarget({ app, front: inFront });
    front = b || await ensureFront(app);
    point = scrollPoint(front.bounds, side);
  }
  if (b) {
    const res = await doBehind(b, 'scroll', ['scroll', dy, dx, '--at', `${point.x},${point.y}`], point);
    // moved false: already at that end, nothing to learn from
    return { scrolled: direction, pixels: px, point, method: res.method, ...(await afterBehind(b, 'scroll', res, { counts: res.moved !== false })) };
  }
  const done = { scrolled: direction, pixels: px, point };
  const at = point ? ['--at', `${point.x},${point.y}`] : [];
  const wheel = async (...where) => { await ax('scroll', dy, dx, ...where); await sleep(200); return after(front.pid); };
  const own = point ? await frontTarget(front.pid) : null;
  if (!own) return { ...done, ...(await wheel(...at)) };
  // the user's own "aşağı kaydır" with their pointer over that window: the wheel turns right there, the pointer stays
  if (isDirect() && x === undefined && !side && !ownMouse) {
    const c = await cursorAt(), w = front.bounds;
    if (c && c.x >= w.X && c.x < w.X + w.Width && c.y >= w.Y && c.y < w.Y + w.Height) return { ...done, ...(await wheel()) };
  }
  return { ...done, ...(await withSecondMouse(own, 'scroll', ['scroll', dy, dx, ...at], point, {
    what: T(`${front.app} penceresini kaydırmak`, `scroll ${front.app}'s window`), target: { pid: front.pid }, lend: ownMouse, real: () => wheel(...at)
  })) };
}

export async function activate(app) {
  await ax('activate', ...(await appArgs(app)));
  await sleep(250);
  return frontmost();
}

/** Names of the apps installed on this Mac ("Calculator", "Spotify", "Visual Studio Code"…). */
export function installedApps() {
  const dirs = ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', path.join(os.homedir(), 'Applications')];
  const names = dirs.flatMap(d => { try { return fs.readdirSync(d).filter(f => f.endsWith('.app')).map(f => f.slice(0, -4)); } catch { return []; } });
  return [...new Set(names)].sort();
}

let fakeOpen = null;
export function useFakeOpen(fn) { fakeOpen = fn; } // tests answer for `open`: nothing is opened
const openRun = args => (fakeOpen ? Promise.resolve(fakeOpen(args)) : execFileAsync('open', args));

/**
 * Opens an app by name, English or Turkish ("Hesap Makinesi" → Calculator),
 * optionally with a file or folder ("Visual Studio Code" + ~/Desktop/jev).
 */
export async function openApp(name, target, { front = false } = {}) {
  notDuringDialog();
  // (background mode) the app opens behind the user's window: `open -g` starts it, or wakes it, without activating it
  const quietly = mayWorkBehind() && !front;
  if (front) forgetBehind();
  const how = quietly ? ['-g', '-a'] : ['-a'];
  const extra = target ? [target.startsWith('~/') ? path.join(os.homedir(), target.slice(2)) : target] : [];
  let opened = name;
  try {
    await openRun([...how, name, ...extra]);
  } catch {
    const installed = installedApps();
    const pick = await jev.pickOption('application to open', name, installed);
    if (pick.index === null || !jev.isConfident(pick)) throw new JevisError('NO_APP', T(`"${name}" adında bir uygulama bulunamadı.`, `No app called "${name}" was found.`));
    opened = installed[pick.index];
    await openRun([...how, opened, ...extra]);
  }
  // Wait until that app is really in front ("Hesap Makinesi" is com.apple.calculator).
  const wanted = [name, opened].map(n => n.toLowerCase().replace(/\.app$/, ''));
  const isIt = f => wanted.some(w => f.app?.toLowerCase() === w || f.bundleId?.toLowerCase().endsWith(`.${w.replace(/\s+/g, '')}`));
  if (quietly) return openedBehind(isIt, opened);
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    const f = await frontmost().catch(() => null);
    if (f && isIt(f)) return lookingNow() ? { ...f, ...(await lookNow(f)) } : f;
    if (i === 10) await ax('activate', '--app', opened).catch(() => {});
  }
  const f = await frontmost();
  return lookingNow() ? { ...f, ...(await lookNow(f)) } : f;
}

/**
 * Asks the app to quit without waiting for it: an app with unsaved work shows
 * a "save changes?" dialog, which the caller then handles like any window.
 */
export async function quitApp(name) {
  notDuringDialog();
  const [, pid] = await appArgs(name);
  const target = (await apps()).find(a => a.pid === pid);
  await execFileAsync('osascript', ['-e', 'on run argv', '-e', 'ignoring application responses', '-e', 'tell application id (item 1 of argv) to quit', '-e', 'end ignoring', '-e', 'end run', target.bundleId], { timeout: 10000 });
  for (let i = 0; i < 15; i++) {
    await sleep(200);
    if (!(await apps()).some(a => a.pid === pid)) return { quit: target.name };
  }
  return { quit: null, stillOpen: target.name, note: T(`${target.name} kapanmadı; muhtemelen "kaydedilsin mi?" sorusu açık. desktop_read ile bakıp cevapla.`, `${target.name} didn't quit; a "save changes?" question is probably open. Look with desktop_read and answer it.`) };
}

/**
 * JPEG of the front window (or the whole screen), resized for an LLM. Where
 * the picture lies on screen is saved, so clickAt() can take its pixels.
 */
// Tests answer for screencapture and sips (cmd, args → { stdout }), so no picture of the real screen is taken.
let fakeCapture = null;
export function useFakeCapture(fn) { fakeCapture = fn; }
const captureRun = (cmd, args) => (fakeCapture ? Promise.resolve(fakeCapture(cmd, args)) : execFileAsync(cmd, args));

// remember: false (the pilot's first-turn picture, core/screen.js › createSight): the picture's place is not saved
// as the last screenshot; it comes back as `mapping` and is saved (rememberShot) only if the picture is really used.
// window (background mode): the picture of this window ({ app, pid, windowId, window, bounds }), whatever is in front of it.
export async function screenshot({ app, fullScreen = false, max = 1400, remember = true, window: behind = null } = {}) {
  if (!behind && app && !fullScreen) behind = await behindTarget({ app });
  if (app && !behind) await activate(app);
  const f = behind || await frontmost();
  const whole = fullScreen || !f.windowId;
  const file = path.join(homeDir('shots'), `desktop-${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`);
  try {
    await captureRun('screencapture', ['-x', '-o', '-t', 'jpg', ...(whole ? [] : ['-l', String(f.windowId)]), file]);
  } catch (err) {
    const { screenRecording } = await ax('trusted').catch(() => ({}));
    if (screenRecording === false) {
      throw new JevisError('NO_PERMISSION', T(`Ekran Kaydı izni yok. Sistem Ayarları › Gizlilik ve Güvenlik › Ekran ve Sistem Sesi Kaydı bölümünde ${APP_NAME} uygulamasını (ya da onu çalıştıran Terminal / VS Code'u) aç, sonra kapatıp yeniden aç.`, `No Screen Recording permission. In System Settings › Privacy & Security › Screen & System Audio Recording, turn on ${APP_NAME} (or the Terminal / VS Code that runs it), then quit it and open it again.`));
    }
    throw err;
  }
  await captureRun('sips', ['-Z', String(Math.round(max) || 1400), file]).catch(() => {});
  const { stdout } = await captureRun('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
  const image = { w: Number(stdout.match(/pixelWidth: (\d+)/)?.[1]), h: Number(stdout.match(/pixelHeight: (\d+)/)?.[1]) };
  const area = whole ? await ax('screen') : { x: f.bounds.X, y: f.bounds.Y, w: f.bounds.Width, h: f.bounds.Height };
  const mapping = { at: Date.now(), app: f.app, pid: f.pid, windowId: whole ? null : f.windowId, area, image };
  if (remember) saveState({ shot: mapping });
  return { path: file, base64: fs.readFileSync(file).toString('base64'), mimeType: 'image/jpeg', app: f.app, window: f.window, width: image.w, height: image.h, ...(remember ? {} : { mapping }) };
}

/** A picture taken with remember: false is used after all: its pixels become the last screenshot's (desktop_click_at). */
export function rememberShot(mapping) {
  if (mapping?.image?.w && mapping.area) saveState({ shot: mapping });
}

const SHOT_MAX_AGE_MS = 5 * 60 * 1000;
const noShot = () => T('Önce desktop_screenshot al; x ve y o görüntünün piksel koordinatları olmalı.', 'Take a desktop_screenshot first; x and y must be pixels of that image.');
const otherWindow = app => T(`${app} içinde önde başka bir pencere var; yeni bir desktop_screenshot al.`, `Another window of ${app} is in front; take a new desktop_screenshot.`);

/** A point of the last desktop_screenshot (its pixels) → global screen points. */
export function shotToScreen(x, y) {
  const shot = loadState().shot;
  if (!shot || Date.now() - shot.at > SHOT_MAX_AGE_MS) throw new JevisError('NO_SHOT', noShot());
  if (!(x >= 0 && y >= 0 && x <= shot.image.w && y <= shot.image.h)) throw new JevisError('BAD_ARGS', T(`Nokta görüntünün dışında (görüntü ${shot.image.w}×${shot.image.h}).`, `The point is outside the image (image ${shot.image.w}×${shot.image.h}).`));
  const area = shot.area;
  return { x: Math.round(area.x + (x * area.w) / shot.image.w), y: Math.round(area.y + (y * area.h) / shot.image.h) };
}

/** The window under a screen point (global points), skipping Handry's own layers (the pen, the drawings, the bar). */
export async function windowAt(x, y) {
  const r = await ax('under', Math.round(x), Math.round(y), '--skip', APP_NAME);
  return isCard(r) ? { found: false } : r;
}

/**
 * Where the mouse pointer is and what is under it, read only (the helper's cursor, under, hitin; nothing moves):
 * { x, y, window: { app, title, pid } | null, control: { role, name, value } | null }. Each question waits at most
 * stepMs; Handry's own layers are skipped.
 */
export async function pointer({ stepMs = 150 } = {}) {
  const c = await axWithin(stepMs, 'cursor');
  if (!Number.isFinite(c?.x) || !Number.isFinite(c?.y)) return null;
  const x = Math.round(c.x), y = Math.round(c.y);
  const win = await axWithin(stepMs, 'under', x, y, '--skip', APP_NAME).catch(() => null);
  if (!win?.found || isCard(win)) return { x, y, window: null, control: null };
  const ctl = win.pid ? await axWithin(stepMs, 'hitin', x, y, '--pid', win.pid).catch(() => null) : null;
  return {
    x, y,
    window: { app: win.app || '', title: win.title || '', pid: win.pid || null },
    control: ctl?.found ? { role: ctl.role || '', subrole: ctl.subrole || '', name: ctl.name || '', value: ctl.value || '' } : null
  };
}

/** Only where the mouse pointer is: { x, y }, null when the helper doesn't say within stepMs. */
export async function cursorAt({ stepMs = 150 } = {}) {
  const c = await axWithin(stepMs, 'cursor').catch(() => null);
  return Number.isFinite(c?.x) && Number.isFinite(c?.y) ? { x: Math.round(c.x), y: Math.round(c.y) } : null;
}

/** The control of app `pid` at a screen point, asked of that app only (a layer on top doesn't get in the way). */
export async function controlAt(x, y, pid) {
  await ensureTrusted();
  if (cardPids().includes(Number(pid))) return { found: false };
  return ax('hitin', Math.round(x), Math.round(y), '--pid', pid);
}

/**
 * What is around a screen point, for the eyes: the window under it (Handry's own layers skipped), the topmost window
 * there, what is exactly at the point and the clickable controls within `radius` points (hit-tested around the
 * point, never the whole tree; each question to the app waits at most 0.2 s). Killed after timeoutMs. pid: ask that
 * app whatever window is on top there (tests, with the app in the background).
 */
export async function near(x, y, { radius = 120, budget = 0.35, timeoutMs = 1500, pid } = {}) {
  const r = await axWithin(timeoutMs, 'near', Math.round(x), Math.round(y), '--radius', Math.round(radius), '--budget', budget, '--skip', APP_NAME, ...(pid ? ['--pid', pid] : []));
  const out = r?.top && isCard(r.top) ? { ...r, top: undefined } : r;
  return isCard(out?.window) ? { ...out, window: undefined, controls: [], found: false } : out;
}

/**
 * Presses the control of app `pid` at a screen point (what the eyes picked): the same risk check and confirmation
 * as any desktop click, then its accessibility press (a click at its middle if it has none, unless pressOnly).
 */
export async function pressAt({ x, y, pid, app = '', name = '', role = '', frame } = {}, { pressOnly = process.env.JEVIS_TEST_PRESS_ONLY === '1' } = {}) {
  notDuringDialog();
  await ensureTrusted();
  if (!pid) throw new JevisError('BAD_ARGS', T('Hangi uygulamanın düğmesi olduğu bilinmiyor.', "Which app's control it is isn't known."));
  const what = `${role}${name ? ` "${name}"` : ''}`.trim() || T(`(${x}, ${y}) noktası`, `the point (${x}, ${y})`);
  const risk = await jev.isRisky(`Click on: ${what}`, { app });
  const approval = await guard({ name, role, frame }, risk.p, T(`${app} içinde şuna basmak: ${what}`, `press in ${app}: ${what}`), app, { pid });
  const expect = String(name).replace(/…$/, '').slice(0, 40);
  const r = await ax('pressat', Math.round(x), Math.round(y), '--pid', pid, ...(expect ? ['--expect', expect] : []), ...(pressOnly || mouseIsTheirs() ? ['--press-only'] : []));
  return { ...r, approval, ...(await after(pid)) };
}

/** A PNG of a rect of the screen (global points) at the display's pixels; without: an app left out (by name). */
export async function capture(rect, file, { without } = {}) {
  try {
    return await ax('capture', rect.x, rect.y, rect.w, rect.h, '--out', file, ...(without ? ['--without', without] : []));
  } catch (err) {
    if (err.code === 'CAPTURE') {
      const { screenRecording } = await ax('trusted').catch(() => ({}));
      if (screenRecording === false) throw new JevisError('NO_PERMISSION', T(`Ekran Kaydı izni yok. Sistem Ayarları › Gizlilik ve Güvenlik › Ekran ve Sistem Sesi Kaydı bölümünde ${APP_NAME} uygulamasını (ya da onu çalıştıran Terminal / VS Code'u) aç.`, `No Screen Recording permission. In System Settings › Privacy & Security › Screen & System Audio Recording, turn on ${APP_NAME} (or the Terminal / VS Code that runs it).`));
    }
    throw err;
  }
}

/** Where a control of an app's window is on the screen (for screen_draw); the app comes to the front first. */
export async function frameOf(target, { app } = {}) {
  await ensureTrusted();
  if (app) await activate(app);
  const el = await resolve(target, 'click', { app });
  if (!el.frame?.w) throw new JevisError('NO_FRAME', T(`"${el.name}" öğesinin ekrandaki yeri bilinmiyor (kapalı bir menüdeki öğe olabilir).`, `Where "${el.name}" is on the screen isn't known (it may be an item of a closed menu).`));
  return { rect: el.frame, name: el.name, app: (await frontmost().catch(() => ({}))).app };
}

function lastShot() {
  const shot = loadState().shot;
  if (!shot || Date.now() - shot.at > SHOT_MAX_AGE_MS) throw new JevisError('NO_SHOT', noShot());
  return shot;
}

function inImage(shot, x, y) {
  if (!(x >= 0 && y >= 0 && x <= shot.image.w && y <= shot.image.h)) throw new JevisError('BAD_ARGS', T(`Nokta görüntünün dışında (görüntü ${shot.image.w}×${shot.image.h} piksel).`, `The point is outside the image (image ${shot.image.w}×${shot.image.h} pixels).`));
}

/** Where the last screenshot's pixels lie on the screen now. A window's pixels: that window must be in front, the same size. */
async function shotArea(shot, behind = null) {
  if (!shot.windowId) return shot.area;
  const front = behind || await ensureFront(shot.pid);
  if (front.windowId !== shot.windowId) throw new JevisError('STALE', otherWindow(shot.app));
  const b = front.bounds;
  if (Math.abs(b.Width - shot.area.w) > 2 || Math.abs(b.Height - shot.area.h) > 2) throw new JevisError('STALE', T('Pencerenin boyutu değişti; yeni bir desktop_screenshot al.', 'The window changed size; take a new desktop_screenshot.'));
  return { ...shot.area, x: b.X, y: b.Y };
}

const shotPoint = (shot, area, x, y) => ({ x: Math.round(area.x + (x * area.w) / shot.image.w), y: Math.round(area.y + (y * area.h) / shot.image.h) });

/**
 * Clicks a point of the last screenshot (x, y in its pixels), for things the
 * accessibility tree doesn't show (canvas, games, custom-drawn apps).
 * `description` says what is there; it goes through the same risk check as
 * any click, together with what the Mac reports under that point.
 */
export async function clickAt(x, y, { description = '', double = false, right = false, front = false, ownMouse = false } = {}) {
  notDuringDialog();
  await ensureTrusted();
  const shot = lastShot();
  inImage(shot, x, y);
  const b = shot.windowId ? await behindTarget({ shot, front: front || ownMouse }) : null;
  if (b && right) throw needsFront(b.app, 'menu');
  const area = await shotArea(shot, b);
  const point = shotPoint(shot, area, x, y);
  return clickPoint(point, { pid: shot.pid, app: shot.app, description, double, right, windowed: Boolean(shot.windowId), behind: b, ownMouse });
}

/**
 * Clicks a screen point (global points) of app pid's window: what the Mac reports under it and the description go
 * through the risk check and the confirmation; windowed: the app comes to the front and the helper checks right
 * before clicking that the window under the point is still its own. desktop_click_at and seen texts both come here.
 */
async function clickPoint(point, { pid, app, description = '', name = '', frame, riskP, double = false, right = false, windowed = true, behind: b = null, ownMouse = false } = {}) {
  // (behind: asked of that app only; what lies over the point is the user's own window)
  const hit = await ax(...(b ? ['hitin', point.x, point.y, '--pid', b.helperPid || b.pid] : ['hit', point.x, point.y])).catch(() => ({ found: false }));
  const what = [description, hit.found && hit.name ? `${hit.role} "${hit.name}"` : ''].filter(Boolean).join(' — ') || T(`(${point.x}, ${point.y}) noktası`, `the point (${point.x}, ${point.y})`);
  const risk = riskP ?? (await jev.isRisky(`${right ? 'Right-click' : double ? 'Double-click' : 'Click'} on: ${what}`, { app })).p;
  const approval = await guard({ name: name || `${description} ${hit.name || ''}`, role: hit.role || '', ...(frame ? { frame } : {}) }, risk, T(`${app} içinde şuraya tıklamak: ${what}`, `click in ${app} on: ${what}`), app, { pid, point, name: hit.found ? hit.name : '', behind: b });
  const under = hit.found ? { role: hit.role, name: hit.name } : null;
  if (b) {
    const res = await doBehind(b, 'click', ['click', point.x, point.y, ...(double ? ['--double'] : [])], point);
    return { point, hit: under, approval, method: res.method, ...(await afterBehind(b, 'click', res)) };
  }
  // The helper checks again right before clicking that the window is still the one under the point.
  if (windowed) await ensureFront(pid);
  const how = [...(double ? ['--double'] : []), ...(right ? ['--right'] : [])];
  const real = async () => {
    if (windowed) await ensureFront(pid);
    await ax('click', point.x, point.y, ...(windowed ? ['--pid', pid] : []), ...how);
    return after(pid);
  };
  // a point of a whole-screen picture belongs to whatever is there (the Dock, another window)
  const own = await frontTarget(windowed || !hit.pid ? pid : hit.pid);
  if (!own) return { point, hit: under, approval, ...(await real()) };
  return { point, hit: under, approval, ...(await withSecondMouse(own, 'click', ['click', point.x, point.y, ...how], point, {
    what: right ? T(`sağ tıklamak: ${what}`, `right-click: ${what}`) : T(`şuraya tıklamak: ${what}`, `click: ${what}`), target: { pid, point, name: hit.found ? hit.name : '' }, lend: ownMouse, real
  })) };
}

const DRAG_MODS = { alt: 'alt', option: 'alt', opt: 'alt', '⌥': 'alt', cmd: 'cmd', command: 'cmd', '⌘': 'cmd', shift: 'shift', '⇧': 'shift', ctrl: 'ctrl', control: 'ctrl', '⌃': 'ctrl' };
const TRASH = /trash|çöp|cop sepeti/i;

/**
 * Drags with the left button and drops. from / to: { x, y } in pixels of the last desktop_screenshot (mapped like
 * clickAt), or { target } / { id: '#d12' }: a control of the app's window (the centre of its frame). via: screenshot
 * pixels to pass on the way (at most 8). The app comes to the front first. Asks first when the drop goes onto the
 * Trash (the target's name, or what the Mac reports under the end point) or into another app than the one the
 * drag starts in (known only when an end is named; with pixels alone nothing is guessed).
 * human_mode only changes how the pointer reaches the start; the drag itself always takes the plain eased path.
 */
export async function drag(opts = {}) {
  notDuringDialog();
  await ensureTrusted();
  const { from, to, app } = opts;
  const pixels = end => end && Number.isFinite(Number(end.x)) && Number.isFinite(Number(end.y));
  // background mode: a drag session follows the real pointer, so the user is asked for theirs before anything comes forward
  // (a call that can't work anyway fails below, without a question)
  if (mouseIsTheirs() && [from, to].every(end => end && (end.target || end.id || pixels(end)))) {
    const shot = [from, to].some(end => !end.target && !end.id) ? lastShot() : null;
    const named = [from, to].map(end => String(end.target || end.id || '')).find(Boolean);
    const saved = /^#[dt]\d+/.test(named || '') ? loadState().desktop : null;
    const pid = saved?.pid ?? (app ? (await appArgs(app))[1] : shot?.pid ?? (await frontmost()).pid);
    const label = end => (end.target || end.id ? `"${end.target || end.id}"` : T('ekranda bir nokta', 'a point on the screen'));
    return borrowMouse(await frontTarget(pid), 'drag', T(`${label(from)} → ${label(to)} sürükleyip bırakmak`, `drag ${label(from)} → ${label(to)} and drop it`), () => { forgetBehind(); return dragNow(opts); });
  }
  return dragNow(opts);
}

async function dragNow({ from, to, app, via = [], holdMs, pauseMs, modifiers = [], slow = false } = {}) {
  const mods = [...new Set((modifiers || []).map(m => {
    const k = DRAG_MODS[String(m).toLowerCase().trim()];
    if (!k) throw new JevisError('BAD_ARGS', T(`Bilinmeyen tuş: ${m} (alt, cmd, shift, ctrl).`, `Unknown key: ${m} (alt, cmd, shift, ctrl).`));
    return k;
  }))];
  const waypoints = (via || []).map(p => (Array.isArray(p) ? { x: Number(p[0]), y: Number(p[1]) } : { x: Number(p?.x), y: Number(p?.y) }));
  if (waypoints.length > 8) throw new JevisError('BAD_ARGS', T(`En çok 8 ara nokta verilebilir (${waypoints.length} verildi).`, `At most 8 waypoints (${waypoints.length} given).`));

  const named = end => end && (end.target || end.id) ? String(end.target || end.id).trim() : '';
  const pixels = end => end && Number.isFinite(Number(end.x)) && Number.isFinite(Number(end.y));
  for (const [end, label] of [[from, 'from'], [to, 'to']]) {
    if (!named(end) && !pixels(end)) throw new JevisError('BAD_ARGS', T(`"${label}" eksik: bir ad (ya da #dN) ya da son ekran görüntüsünün x, y pikselleri ver.`, `"${label}" is missing: give a name (or #dN) or x, y pixels of the last screenshot.`));
  }

  // The screenshot (when pixels are used): its window comes to the front and must still be the same.
  let shot = null, area = null;
  if (!named(from) || !named(to) || waypoints.length) {
    shot = lastShot();
    for (const p of [from, to, ...waypoints]) if (!named(p)) inImage(shot, Number(p.x), Number(p.y));
    area = await shotArea(shot);
  }
  const ends = {};
  for (const [key, end] of [['from', from], ['to', to]]) {
    const name = named(end);
    if (name) {
      const el = await resolve(name, 'click', { app });
      if (!el.frame?.w) throw new JevisError('NO_FRAME', T(`"${el.name}" öğesinin ekrandaki yeri bilinmiyor; desktop_screenshot alıp pikselle sürükle.`, `Where "${el.name}" is on the screen isn't known; take a desktop_screenshot and drag by pixels.`));
      ends[key] = { point: { x: Math.round(el.frame.x + el.frame.w / 2), y: Math.round(el.frame.y + el.frame.h / 2) }, name: el.name, pid: el.pid, named: true };
    } else {
      ends[key] = { point: shotPoint(shot, area, Number(end.x), Number(end.y)), name: '', pid: shot.windowId ? shot.pid : null, named: false };
    }
  }
  const viaPoints = waypoints.map(p => shotPoint(shot, area, p.x, p.y));

  // What is under each end (one quick look each): the Dock's Trash, another app.
  for (const end of [ends.from, ends.to]) {
    const hit = await ax('hit', end.point.x, end.point.y).catch(() => ({ found: false }));
    if (hit.found) { end.hit = hit; if (!end.name) end.name = hit.name || ''; }
  }
  const pidOf = end => (end.hit?.found ? end.hit.pid : end.pid);
  const appOf = end => end.hit?.app || '';
  const describe = end => end.name ? `"${end.name}"` : T(`(${end.point.x}, ${end.point.y}) noktası`, `the point (${end.point.x}, ${end.point.y})`);
  const action = T(`${describe(ends.from)} öğesini ${describe(ends.to)} üstüne sürükleyip bırakmak`, `drag ${describe(ends.from)} and drop it on ${describe(ends.to)}`);
  const reasons = [];
  if (TRASH.test(`${ends.to.named ? ends.to.name : ''} ${ends.to.hit?.name || ''}`)) reasons.push(T('Çöp Sepeti\'ne bırakılan silinir', 'what is dropped on the Trash is deleted'));
  const a = pidOf(ends.from), b = pidOf(ends.to);
  if ((ends.from.named || ends.to.named) && a && b && String(a) !== String(b)) {
    reasons.push(T(`başka bir uygulamaya (${appOf(ends.to) || '?'}) bırakılıyor; posta ya da sohbet uygulamasına bırakılan gönderilebilir`, `it is dropped into another app (${appOf(ends.to) || '?'}); what is dropped into a mail or chat app can be sent`));
  }
  let approval = null;
  if (reasons.length) {
    const why = reasons.join('; ');
    const ok = await confirmAction(T(`${APP_NAME} şunu yapmak istiyor:\n\n${action}\n\nNeden soruluyor: ${why}\n\nİzin veriyor musun?`, `${APP_NAME} wants to do this:\n\n${action}\n\nWhy you're asked: ${why}\n\nDo you allow it?`));
    if (!ok) throw new JevisError('DENIED', T(`Kullanıcı izin vermedi: ${action}`, `The user didn't allow it: ${action}`));
    approval = { reason: why };
  }

  // The app the drag starts in comes to the front; the helper checks again right before that it owns the start point.
  const startPid = ends.from.named ? ends.from.pid : shot?.windowId ? shot.pid : null;
  if (startPid) await ensureFront(Number(startPid) || startPid);
  const r = await axWithin(30000, 'drag', ends.from.point.x, ends.from.point.y, ends.to.point.x, ends.to.point.y,
    ...(viaPoints.length ? ['--via', viaPoints.map(p => `${p.x},${p.y}`).join(';')] : []),
    ...(holdMs !== undefined ? ['--hold', Math.round(holdMs)] : []),
    ...(pauseMs !== undefined ? ['--pause', Math.round(pauseMs)] : []),
    ...(mods.length ? ['--mods', mods.join(',')] : []),
    ...(slow ? ['--slow'] : []),
    ...(startPid ? ['--pid', startPid] : []));
  return {
    dragged: { from: { ...ends.from.point, name: ends.from.name }, to: { ...ends.to.point, name: ends.to.name }, via: viaPoints, modifiers: mods, steps: r.steps, ms: r.totalMs },
    approval,
    ...(await after(startPid || pidOf(ends.from)))
  };
}

/** An app's windows: [{ index, title, focused, minimized, x, y, w, h }] (tiny helper windows left out). */
export async function windows(app) {
  await ensureTrusted();
  const r = await ax('windows', ...(await appArgs(app)));
  if (isCard(r)) throw noCard();
  const shown = r.windows.filter(w => w.w >= 120 && w.h >= 80);
  // the accessibility tree only has the desktops on screen; the app's windows on the others come from allwindows
  const all = await ax('allwindows', '--pid', r.pid).then(x => x.windows, () => []);
  const elsewhere = [...new Set(all.filter(w => !w.onScreen && w.title && !shown.some(s => s.title === w.title)).map(w => w.title))];
  return { app: r.app, pid: r.pid, windows: shown, elsewhere };
}

// ---------------------------------------------------------------------------
// Desktops (Spaces: what a three-finger swipe moves between). macOS has no public
// way to jump to a desktop, so Handry does what a hand would: puts the pointer on
// the display and presses Mission Control's ^← / ^→ (on by default; they move the
// desktops of the display under the pointer). com.apple.spaces lists each
// display's desktops; which one is shown comes from the desktop picture the Dock
// shows ("Wallpaper-<uuid of that desktop>"), which also tells two empty desktops
// apart. The accessibility tree only shows the shown desktop; allwindows shows all.
// ---------------------------------------------------------------------------

const spaceLog = (...a) => { if (process.env.JEVIS_DEBUG_SPACES) console.error('[spaces]', ...a); };

function readSpacesConfig() {
  const xml = execFileSync('defaults', ['export', 'com.apple.spaces', '-']);
  return JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], { input: xml }).toString());
}

/**
 * Each active display (main first) with its desktops and the one shown:
 * [{ display, main, bounds, spaces: [{ uuid, fullscreen }], current }] (current counts from 1; null while a
 * full-screen app is shown and it can't be told which).
 */
export async function spaces() {
  const [{ displays }, { wallpapers }] = await Promise.all([ax('displays'), ax('wallpapers')]);
  const monitors = readSpacesConfig().SpacesDisplayConfiguration?.['Management Data']?.Monitors || [];
  const inside = (p, d) => p.x >= d.x && p.x < d.x + d.w && p.y >= d.y && p.y < d.y + d.h;
  return displays.map((d, i) => {
    // one shared set of desktops for all displays shows up as "Main"
    // a display's entry can be left empty after displays change: take the one that lists desktops
    const has = x => x?.Spaces?.length;
    const mine = monitors.find(x => x['Display Identifier'] === d.uuid);
    const main = d.main ? monitors.find(x => x['Display Identifier'] === 'Main') : null;
    const m = [mine, main].find(has) || mine || main;
    const list = (m?.Spaces || []).map(sp => ({ uuid: sp.uuid, fullscreen: sp.type === 4 }));
    const shown = wallpapers.find(w => inside(w, d) && list.some(sp => sp.uuid === w.uuid));
    let current = shown ? list.findIndex(sp => sp.uuid === shown.uuid) + 1 : null;
    // no desktop picture: a full-screen app is shown; with only one of those, it is that one
    const full = list.map((sp, n) => (sp.fullscreen ? n + 1 : null)).filter(Boolean);
    if (!current && full.length === 1) current = full[0];
    return { display: i + 1, main: d.main, bounds: { x: d.x, y: d.y, w: d.w, h: d.h }, spaces: list, current };
  }).filter(d => d.spaces.length);
}

/** Which desktop a display shows now (uuid, or '' while a full-screen app is shown). */
async function shownOn(display) {
  const { wallpapers } = await ax('wallpapers');
  const b = display.bounds;
  return wallpapers.find(w => w.x >= b.x && w.x < b.x + b.w && w.y >= b.y && w.y < b.y + b.h)?.uuid || '';
}

/**
 * One ^← / ^→ on the display under the pointer. Waits for the desktop picture to change, then for the slide to
 * end: a key pressed while it still slides is ignored by macOS. A press that didn't take is tried once more.
 */
async function stepSpace(direction, display) {
  const t0 = Date.now();
  const before = await shownOn(display);
  for (let attempt = 0; attempt < 2; attempt++) {
    await ax('key', direction === 'left' ? 'ctrl+left' : 'ctrl+right');
    const pressed = Date.now();
    while (Date.now() - pressed < 2000) {
      await sleep(150);
      if ((await shownOn(display)) !== before) {
        await sleep(650);
        spaceLog(direction, 'moved', Date.now() - t0, 'ms', attempt ? '(second press)' : '');
        return true;
      }
    }
  }
  spaceLog(direction, 'no move', Date.now() - t0, 'ms');
  return false;
}

const center = d => [Math.round(d.bounds.x + d.bounds.w / 2), Math.round(d.bounds.y + d.bounds.h / 2)];

/**
 * Moves a display's desktops (default: the main display): direction 'left' | 'right' (steps), or to: a desktop
 * number. The pointer goes to that display for the keys and comes back after.
 */
export async function switchSpace({ direction = 'right', steps = 1, to, display } = {}) {
  notDuringDialog();
  await ensureTrusted();
  const layout = await spaces();
  const d = (display && layout.find(x => x.display === Number(display))) || layout.find(x => x.main) || layout[0];
  if (!d) throw new JevisError('NO_SPACES', T('Masaüstü bilgisi okunamadı.', "Couldn't read the desktops (Spaces)."));
  const from = d.current;
  let plan;
  if (to) {
    const target = Math.min(Math.max(1, Math.round(Number(to))), d.spaces.length);
    if (!from) throw new JevisError('NO_SPACES', T('Şu an hangi masaüstünün gösterildiği anlaşılamadı (tam ekran uygulama açık olabilir); sağ/sol ile geç.', "Couldn't tell which desktop is shown now (a full-screen app may be open); move right/left instead."));
    plan = { dir: target > from ? 'right' : 'left', n: Math.abs(target - from) };
  } else plan = { dir: direction, n: Math.min(Math.max(1, Number(steps) || 1), 16) };
  const was = await ax('cursor');
  let moved = 0;
  try {
    await pointerTo(d);
    await sleep(250); // the display under the pointer becomes the one the keys move
    for (let i = 0; i < plan.n; i++) {
      if (!(await stepSpace(plan.dir, d))) break;
      moved++;
    }
  } finally {
    await pointerBack(was);
  }
  await sleep(250); // focus follows the slide a little later
  const now = (await spaces()).find(x => x.display === d.display);
  return { display: d.display, main: d.main, count: d.spaces.length, from, to: now?.current ?? null, moved, fullscreen: Boolean(now?.current && now.spaces[now.current - 1]?.fullscreen), front: await frontmost().catch(() => null) };
}

/** The pointer goes to display d, whose desktops the keys then move. In background mode only when it isn't there, and lent. */
async function pointerTo(d) {
  if (!mouseIsTheirs()) return ax('glide', ...center(d));
  const c = await cursorAt(), b = d.bounds;
  if (c && c.x >= b.x && c.x < b.x + b.w && c.y >= b.y && c.y < b.y + b.h) return null;
  const go = () => ax('glide', ...center(d));
  return isDirect() ? withLentMouse(go) : borrowMouse({ app: T('Masaüstleri', 'Desktops'), bundleId: 'spaces' }, 'space', T(`${d.display}. ekranın masaüstünü değiştirmek`, `switch the desktop of display ${d.display}`), go);
}
export { pointerTo as _pointerTo, pointerBack as _pointerBack }; // tests
/** … and back to where it was, if it moved. */
async function pointerBack(was) {
  if (was?.x === undefined) return;
  if (backgroundMode() === 'on') { const c = await cursorAt(); if (c && Math.abs(c.x - was.x) < 2 && Math.abs(c.y - was.y) < 2) return; }
  await withLentMouse(() => ax('glide', Math.round(was.x), Math.round(was.y))).catch(() => {});
}

/** Windows of the app (pid) on other desktops whose title has `wanted`. */
async function windowsElsewhere(pid, wanted) {
  const { windows: all } = await ax('allwindows', '--pid', pid);
  return all.filter(w => !w.onScreen && w.title.toLocaleLowerCase('tr').includes(wanted));
}

/**
 * Visits each display's other desktops until the window shows up there. If it isn't found anywhere, each
 * display goes back to the desktop it showed. The pointer goes back too.
 */
async function walkToWindow(pid, wanted, away = []) {
  // the accessibility tree catches up with the shown desktop a moment after the picture: look for a while
  const here = async () => {
    for (let i = 0; i < 6; i++) {
      const win = (await ax('windows', '--pid', pid)).windows.find(w => w.title.toLocaleLowerCase('tr').includes(wanted));
      if (win) return win;
      await sleep(250);
    }
    return null;
  };
  const was = await ax('cursor');
  try {
    // the display a hidden window sits on is known from where it is: that one first, the others after
    const layout = (await spaces()).filter(x => x.spaces.length > 1);
    const holds = d => away.some(w => w.x + w.w / 2 >= d.bounds.x && w.x + w.w / 2 < d.bounds.x + d.bounds.w && w.y + 20 >= d.bounds.y && w.y + 20 < d.bounds.y + d.bounds.h);
    for (const d of [...layout.filter(holds), ...layout.filter(x => !holds(x))]) {
      const home = d.current;
      await pointerTo(d);
      await sleep(250);
      // from where it is: everything to the left, then everything to the right
      let at = home || 1;
      const order = [...Array(d.spaces.length).keys()].map(i => i + 1).filter(n => n !== home);
      for (const n of [...order.filter(n => n < at).reverse(), ...order.filter(n => n > at)]) {
        while (at !== n) {
          const dir = n > at ? 'right' : 'left';
          if (!(await stepSpace(dir, d))) break;
          at += dir === 'right' ? 1 : -1;
        }
        if (at !== n) continue;
        const win = await here();
        spaceLog('display', d.display, 'desktop', n, 'window here:', Boolean(win));
        if (win) return win;
      }
      // not on this display: back to the desktop it showed
      while (home && at !== home) {
        const dir = home > at ? 'right' : 'left';
        if (!(await stepSpace(dir, d))) break;
        at += dir === 'right' ? 1 : -1;
      }
    }
    return null;
  } finally {
    await pointerBack(was);
  }
}

/** Brings one window of an app to the front: its number from windows(), or words from its title. A window on another desktop is gone to. */
export async function focusWindow(app, which, { front = false } = {}) {
  notDuringDialog();
  const b = await behindTarget({ app, front });
  if (b) throw needsFront(b.app, 'raise');
  const { app: name, pid, windows: list } = await windows(app);
  const wanted = clean(which).toLocaleLowerCase('tr');
  let win = /^\d+$/.test(wanted) ? list.find(w => w.index === Number(wanted)) : null;
  if (!win) {
    const matches = list.filter(w => w.title.toLocaleLowerCase('tr').includes(wanted));
    if (matches.length === 1) win = matches[0];
  }
  // Not on this desktop, but open on another one (what a three-finger swipe would find): go there.
  const away = !win && wanted && !/^\d+$/.test(wanted) ? await windowsElsewhere(pid, wanted) : [];
  if (away.length) {
    win = await walkToWindow(pid, wanted, away);
    if (!win) throw new JevisError('NOT_FOUND', T(`"${which}" penceresi ekranda değil ve masaüstlerinin hiçbirinde bulunamadı: gizlenmiş ya da kapatılmış olabilir (masaüstleri gezildi, geri dönüldü).`, `The "${which}" window isn't on the screen and wasn't found on any desktop: it may be hidden or closed (went through the desktops and came back).`));
  }
  if (!list.length && !win) throw new JevisError('NOT_FOUND', T(`${name} uygulamasının açık penceresi yok.`, `${name} has no open window.`));
  if (!win) {
    const untitled = T('(başlıksız)', '(untitled)');
    const pick = await jev.pickOption(`window of ${name}`, which, list.map(w => w.title || untitled));
    if (pick.index === null || !jev.isConfident(pick)) {
      const shown = list.map(w => `${w.index}. ${w.title || untitled}`).join(' | ');
      throw new JevisError('NOT_FOUND', T(`"${which}" diye bir ${name} penceresi bulunamadı. Pencereler: ${shown}`, `No ${name} window called "${which}" was found. Windows: ${shown}`));
    }
    win = list[pick.index];
  }
  await ax('raise', win.index, '--pid', pid);
  for (let i = 0; i < 10; i++) {
    await sleep(150);
    const f = await frontmost().catch(() => ({}));
    if (f.pid === pid && f.window === win.title) break;
  }
  return { raised: win.title || T(`${win.index}. pencere`, `window ${win.index}`), ...(await after(pid)) };
}

/**
 * Waits until words show up in an app's front window (a control, a text or
 * the title), or with gone: true until they are no longer there.
 */
export async function waitFor(words, { app, seconds = 10, gone = false } = {}) {
  await ensureTrusted();
  const wanted = clean(words).toLocaleLowerCase('tr');
  const limit = Math.min(Math.max(Number(seconds) || 10, 1), 120) * 1000;
  const started = Date.now();
  let r = null;
  for (;;) {
    r = await read({ app });
    const seen = [r.window, ...r.texts, ...r.elements.flatMap(e => [e.name, e.value, e.ctx])]
      .find(t => t !== undefined && t !== null && String(t).toLocaleLowerCase('tr').includes(wanted));
    if (gone ? !seen : seen) return { waited: Date.now() - started, found: gone ? null : clean(seen).slice(0, 120), gone, app: r.app, window: r.window };
    if (Date.now() - started > limit) break;
    if (isStopped()) throw new JevisError('STOPPED', T('Kullanıcı acil durdurma yaptı.', 'The user pressed the emergency stop.'));
    await sleep(500);
  }
  const where = `${r.app}${r.window ? ` — ${r.window}` : ''}`;
  throw new JevisError('TIMEOUT', T(`${Math.round(limit / 1000)} sn beklendi; "${words}" ${gone ? 'hâlâ duruyor' : 'görünmedi'} (${where}).`, `Waited ${Math.round(limit / 1000)} s; "${words}" ${gone ? 'is still there' : "didn't show up"} (${where}).`));
}

// ---------------------------------------------------------------------------
// Waiting for the picture to change (desktop_wait change: true): the other player's move, a page that finishes, a
// render that ends. The helper's `sig` keeps one process open and gives a small grey picture of the window (or of a
// region of it) every POLL_MS (~40 ms each, in memory, nothing written); here they are compared with the picture
// from the start. Without it the model waited for a text that never comes ("zzzz", 33 times, 112 s in one game).
// ---------------------------------------------------------------------------

const CHANGE_POLL_MS = 150;
const CELL_DIFF = 10; // grey levels (of 255) a cell must move by: a blinking caret moves its cell by ~3
const START_SETTLE_MAX_MS = 1500;

/** Cells that differ between two signatures: [index…], or null when they can't be compared (another size). */
export function sigDiff(a, b) {
  if (!a || !b || a.gw !== b.gw || a.gh !== b.gh || a.cells?.length !== b.cells?.length) return null;
  const out = [];
  for (let i = 0; i < a.cells.length; i += 2) {
    if (Math.abs(parseInt(a.cells.slice(i, i + 2), 16) - parseInt(b.cells.slice(i, i + 2), 16)) >= CELL_DIFF) out.push(i / 2);
  }
  return out;
}

/** The box around changed cells, as fractions of the signature's area: { x, y, w, h }. */
function cellBox(sig, cells) {
  if (!cells?.length) return null;
  const xs = cells.map(i => i % sig.gw), ys = cells.map(i => Math.floor(i / sig.gw));
  const x0 = Math.min(...xs), x1 = Math.max(...xs) + 1, y0 = Math.min(...ys), y1 = Math.max(...ys) + 1;
  return { x: x0 / sig.gw, y: y0 / sig.gh, w: (x1 - x0) / sig.gw, h: (y1 - y0) / sig.gh };
}

/**
 * A source of signatures of one window: { next(): Promise<sig>, close() }. The real helper streams one JSON line a
 * picture (sig --every); a test's fake helper is asked once a poll.
 */
function sigSource({ windowId, rect, every, forMs }) {
  // --pause-file: the helper itself takes no picture while Handry's confirmation dialog is open ({ paused: true })
  const args = ['sig', '--window', String(windowId), ...(rect ? ['--rect', rect.map(v => v.toFixed(4)).join(',')] : []), '--every', String(every), '--for', String(Math.round(forMs)), '--pause-file', path.join(HOME, 'confirming.json')];
  if (fakeHelper) {
    let first = true;
    return {
      async next() { if (!first) await sleep(every); first = false; return fakeHelper(args); },
      close() {}
    };
  }
  ensureHelper();
  const child = execFile(HELPER, args, { maxBuffer: 64 * 1024 * 1024 });
  const lines = [];
  const waiting = [];
  let buf = '';
  let ended = false;
  const give = item => { const w = waiting.shift(); if (w) w(item); else lines.push(item); };
  child.stdout.on('data', chunk => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try { give(JSON.parse(line)); } catch {}
    }
  });
  const end = () => { if (ended) return; ended = true; while (waiting.length) waiting.shift()({ error: T('Görüntü akışı bitti.', 'The picture stream ended.'), code: 'ENDED' }); };
  child.on('exit', end);
  child.on('error', end);
  return {
    next() {
      if (lines.length) return Promise.resolve(lines.shift());
      if (ended) return Promise.resolve({ error: T('Görüntü akışı bitti.', 'The picture stream ended.'), code: 'ENDED' });
      return new Promise(resolve => waiting.push(resolve));
    },
    close() { try { child.kill(); } catch {} }
  };
}

/** region (pixels of the last desktop_screenshot: { x, y, w, h }) → fractions of window f, or throws. */
function regionFractions(region, f) {
  const shot = lastShot();
  const r = { x: Number(region.x), y: Number(region.y), w: Number(region.w ?? region.width), h: Number(region.h ?? region.height) };
  if (![r.x, r.y, r.w, r.h].every(Number.isFinite) || r.w <= 0 || r.h <= 0) throw new JevisError('BAD_ARGS', T('region: son desktop_screenshot\'un pikselleriyle { x, y, w, h } ver.', 'region: give { x, y, w, h } in pixels of the last desktop_screenshot.'));
  inImage(shot, r.x, r.y);
  inImage(shot, Math.min(r.x + r.w, shot.image.w), Math.min(r.y + r.h, shot.image.h));
  const b = f.bounds;
  // the screenshot's pixels → global points → fractions of the window now
  const gx = shot.area.x + (r.x * shot.area.w) / shot.image.w, gy = shot.area.y + (r.y * shot.area.h) / shot.image.h;
  const gw = (r.w * shot.area.w) / shot.image.w, gh = (r.h * shot.area.h) / shot.image.h;
  if (shot.windowId) {
    if (shot.windowId !== f.windowId) throw new JevisError('STALE', otherWindow(shot.app));
    if (Math.abs(b.Width - shot.area.w) > 2 || Math.abs(b.Height - shot.area.h) > 2) throw new JevisError('STALE', T('Pencerenin boyutu değişti; yeni bir desktop_screenshot al.', 'The window changed size; take a new desktop_screenshot.'));
    return [r.x / shot.image.w, r.y / shot.image.h, Math.min(r.w / shot.image.w, 1), Math.min(r.h / shot.image.h, 1)];
  }
  const fx = (gx - b.X) / b.Width, fy = (gy - b.Y) / b.Height;
  const x0 = Math.max(0, fx), y0 = Math.max(0, fy), x1 = Math.min(1, fx + gw / b.Width), y1 = Math.min(1, fy + gh / b.Height);
  if (x1 <= x0 || y1 <= y0) throw new JevisError('BAD_ARGS', T('region pencerenin dışında kalıyor.', 'region is outside the window.'));
  return [x0, y0, x1 - x0, y1 - y0];
}

/**
 * Waits until the picture of an app's front window (or of region in it) changes, then until it stops moving for
 * settleMs. Nothing changing in `seconds` is an answer too, not an error: { changed: false }. While a confirmation
 * dialog is open nothing is captured (the time still runs).
 * → { changed, waited, settled?, moving?, gone?, box?, app, window, now?, shot? }
 */
// rect (S16-C, the watcher): the region already as fractions of the window [x, y, w, h] (regionOf), so a watcher
// running for many minutes doesn't depend on the last screenshot staying young.
// target: this window ({ app, window, windowId, bounds }, heldWindow) instead of the app's front one; stopped: what ends the
// wait at once (the watcher checks the stop flag itself: an old one must not cut its waits short)
export async function waitForChange({ app, seconds = 5, region, rect: givenRect, settleMs = 250, pollMs = CHANGE_POLL_MS, target = null, stopped = isStopped } = {}) {
  notDuringDialog();
  const limit = Math.min(Math.max(Number(seconds) || 5, 0.5), 60) * 1000;
  const settle = Math.min(Math.max(Number.isFinite(Number(settleMs)) ? Number(settleMs) : 250, 0), 3000);
  const f = target?.windowId && target.bounds ? target : await ax('frontmost', ...(await appArgs(app)));
  if (!f?.windowId || !f.bounds) throw new JevisError('NO_WINDOW', T(`${f?.app || 'Uygulama'} için önde beklenecek bir pencere yok.`, `${f?.app || 'The app'} has no window in front to wait on.`));
  const rect = Array.isArray(givenRect) && givenRect.length === 4 ? givenRect : region ? regionFractions(region, f) : null;
  const started = Date.now();
  const forMs = limit + settle + START_SETTLE_MAX_MS + 3000;
  const source = sigSource({ windowId: f.windowId, rect, every: pollMs, forMs });
  const result = extra => ({ change: true, app: f.app, window: f.window, region: Boolean(rect), settleMs: settle, waited: Date.now() - started, ...extra });
  const next = async () => {
    if (stopped()) throw new JevisError('STOPPED', T('Kullanıcı acil durdurma yaptı.', 'The user pressed the emergency stop.'));
    const s = await source.next();
    // while the user is being asked the helper takes no picture; a picture from just before the dialog is not used
    if (s?.paused || dialogOpen()) return { paused: true };
    if (s?.error && s.code === 'CAPTURE') {
      const { screenRecording } = await ax('trusted').catch(() => ({}));
      if (screenRecording === false) throw new JevisError('NO_PERMISSION', T(`Ekran Kaydı izni yok. Sistem Ayarları › Gizlilik ve Güvenlik › Ekran ve Sistem Sesi Kaydı bölümünde ${APP_NAME} uygulamasını (ya da onu çalıştıran Terminal / VS Code'u) aç.`, `No Screen Recording permission. In System Settings › Privacy & Security › Screen & System Audio Recording, turn on ${APP_NAME} (or the Terminal / VS Code that runs it).`));
    }
    return s;
  };
  try {
    let base = await next();
    if (base?.error) {
      if (base.code === 'NO_WINDOW') return result({ changed: true, windowGone: true });
      throw new JevisError(base.code || 'CAPTURE', base.error);
    }
    // still moving from what was done just before (one's own piece sliding): the start is when it rests
    let moving = 0;
    for (let prev = base; Date.now() - started < START_SETTLE_MAX_MS;) {
      const s = await next();
      if (s?.paused || s?.error) break;
      const d = sigDiff(prev, s);
      if (d && !d.length) { base = s; break; }
      moving = Date.now() - started;
      prev = base = s;
    }
    for (;;) {
      if (Date.now() - started > limit) return result({ changed: false, ...(moving ? { moving } : {}) });
      const s = await next();
      if (s?.paused) continue;
      if (s?.error) {
        if (s.code === 'NO_WINDOW') return result({ changed: true, windowGone: true });
        throw new JevisError(s.code || 'CAPTURE', s.error);
      }
      const d = sigDiff(base, s);
      if (d && !d.length) continue;
      // changed: now until it rests for settle ms (at most 3 s more)
      const changedAt = Date.now() - started;
      let last = s, restSince = Date.now(), settled = true;
      const settleEnd = Date.now() + settle + 3000;
      while (settle > 0 && Date.now() - restSince < settle) {
        if (Date.now() > settleEnd) { settled = false; break; }
        const n = await next();
        if (n?.paused) continue;
        if (n?.error) break;
        const dd = sigDiff(last, n);
        if (!dd || dd.length) restSince = Date.now();
        last = n;
      }
      const cells = sigDiff(base, last);
      const frac = cells ? cellBox(last, cells) : null;
      let box = null;
      if (frac) {
        const [rx, ry, rw, rh] = rect || [0, 0, 1, 1];
        const b = last.bounds || f.bounds;
        box = { x: Math.round(b.X + (rx + frac.x * rw) * b.Width), y: Math.round(b.Y + (ry + frac.y * rh) * b.Height), w: Math.round(frac.w * rw * b.Width), h: Math.round(frac.h * rh * b.Height) };
        // the same box in pixels of the last screenshot of this window (what desktop_click_at takes)
        const shot = loadState().shot;
        if (shot?.windowId && shot.windowId === f.windowId && Date.now() - shot.at <= SHOT_MAX_AGE_MS && shot.area?.w && shot.image?.w) {
          const kx = shot.image.w / shot.area.w, ky = shot.image.h / shot.area.h;
          box.shot = { x: Math.round((box.x - b.X) * kx), y: Math.round((box.y - b.Y) * ky), w: Math.round(box.w * kx), h: Math.round(box.h * ky) };
        }
      }
      return result({ changed: true, changedAt, settled, ...(moving ? { moving } : {}), ...(box ? { box, cells: cells.length } : {}) });
    }
  } finally {
    source.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The watcher's read-only helpers (S16-C, core/watcher.js): an app's front window, a region as fractions of it, and
// one picture of that window (in the background too; nothing is brought to the front, nothing is kept on disk).

/** The front window of an app (name, bundle id or pid; none: the front app): { app, pid, windowId, window, bounds }. */
export async function appWindow(app) {
  return ax('frontmost', ...(await appArgs(app)));
}

/**
 * One window by its id, wherever it is: { app, windowId, window, bounds, onScreen } or null when it is closed.
 * onScreen false: minimized, hidden, or on another desktop. pid: the window's owner (appWindow's helperPid || pid).
 */
export async function heldWindow(pid, windowId) {
  const { windows: all } = await ax('allwindows', '--pid', pid);
  const w = (all || []).find(x => x.id === windowId);
  return w ? { app: w.app, windowId, window: w.title || '', bounds: { X: w.x, Y: w.y, Width: w.w, Height: w.h }, onScreen: Boolean(w.onScreen) } : null;
}

/** region (pixels of the last desktop_screenshot) → fractions [x, y, w, h] of window f (appWindow), or throws. */
export function regionOf(region, f) {
  return regionFractions(region, f);
}

/**
 * One picture of a window by its id (screencapture -l: also when other windows cover it), for the watcher's eye:
 * { base64, mimeType, width, height, full: { buffer, width, height } }: the eye's copy has its long side ≤ max
 * (only rect of the window when given: fractions [x, y, w, h]); full is the whole window at its own size (a PHOTO of
 * that moment; full: false leaves it out, S18 desktop_look). The files live in a fresh temp folder that is removed
 * before this returns.
 */
export async function windowFrame({ windowId, rect = null, max = 768, full: keepFull = true } = {}) {
  if (!windowId) throw new JevisError('NO_WINDOW', T('Bakılacak pencere yok.', 'There is no window to look at.'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-eye-'));
  try {
    const full = path.join(dir, 'full.jpg');
    try {
      await captureRun('screencapture', ['-x', '-o', '-t', 'jpg', '-l', String(windowId), full]);
    } catch (err) {
      const { screenRecording } = await ax('trusted').catch(() => ({}));
      if (screenRecording === false) throw new JevisError('NO_PERMISSION', T('Ekran Kaydı izni yok.', 'No Screen Recording permission.'));
      throw err;
    }
    const size = async file => {
      const { stdout } = await captureRun('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
      return { w: Number(stdout.match(/pixelWidth: (\d+)/)?.[1]) || 0, h: Number(stdout.match(/pixelHeight: (\d+)/)?.[1]) || 0 };
    };
    const whole = await size(full);
    let src = full;
    if (Array.isArray(rect) && rect.length === 4 && whole.w && whole.h) {
      const [fx, fy, fw, fh] = rect;
      const ox = Math.min(whole.w - 9, Math.max(0, Math.round(fx * whole.w))), oy = Math.min(whole.h - 9, Math.max(0, Math.round(fy * whole.h)));
      // (sips leaves the picture uncropped when the crop reaches the bottom edge exactly: one pixel short of it)
      const cw = Math.max(8, Math.min(Math.round(fw * whole.w), whole.w - ox - 1)), ch = Math.max(8, Math.min(Math.round(fh * whole.h), whole.h - oy - 1));
      src = path.join(dir, 'part.jpg');
      await captureRun('sips', ['-c', String(ch), String(cw), '--cropOffset', String(oy), String(ox), full, '--out', src]);
    }
    const small = path.join(dir, 'eye.jpg');
    await captureRun('sips', ['-Z', String(Math.round(max) || 768), src, '--out', small]);
    const seen = await size(small);
    // (full: false, desktop_look: only the eye's copy; the whole window isn't read at all)
    const buffer = keepFull ? fs.readFileSync(full) : null;
    return { base64: fs.readFileSync(small).toString('base64'), mimeType: 'image/jpeg', width: seen.w, height: seen.h, ...(keepFull ? { full: { buffer, width: whole.w, height: whole.h } } : {}) };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

/**
 * A stream of small pictures of one window, in memory (the watcher's fast mode; helper `frames`): onFrame({ n, at, gw,
 * gh, cells, w, h, bigW, bigH, base64 }) each time the picture differs, onAlive(at) once a second while it doesn't,
 * onPaused() while a confirmation dialog is open, onEnd({ code, error }) once. rect: only that part of the window
 * (fractions). picture(n, { max, rect (of the whole window) }): one of the last 15 s in a larger size →
 * { base64, w, h } or null. synthetic (tests): drawn pictures instead of a window. → { picture, close, pid }
 */
export function openFrames({ windowId, rect = null, max = 512, photoMax = 1600, everyMs = 160, forMs = 600000, synthetic = '', onFrame = () => {}, onAlive = () => {}, onPaused = () => {}, onEnd = () => {} } = {}) {
  let ended = false;
  const asked = new Map();
  const end = info => {
    if (ended) return;
    ended = true;
    for (const a of asked.values()) a(null);
    asked.clear();
    onEnd(info);
  };
  if (fakeHelper) { queueMicrotask(() => end({ code: 'ENDED', error: '' })); return { pid: 0, picture: async () => null, close() {} }; }
  ensureHelper();
  const args = ['frames', ...(synthetic ? ['--synthetic', synthetic] : ['--window', String(windowId)]), ...(rect ? ['--rect', rect.map(v => v.toFixed(4)).join(',')] : []),
    '--max', String(max), '--photo-max', String(photoMax), '--every', String(everyMs), '--for', String(Math.round(forMs)), '--pause-file', path.join(HOME, 'confirming.json'), '--commands'];
  const child = spawn(helperPath, args, { stdio: ['pipe', 'pipe', 'ignore'] });
  let parts = [];
  let last = null;
  const line = text => {
    let o;
    try { o = JSON.parse(text); } catch { return; }
    if (o.picture) { const a = asked.get(o.picture); asked.delete(o.picture); a?.(o.jpeg ? { base64: o.jpeg, w: o.w, h: o.h } : null); return; }
    if (ended) return;
    if (o.error) { last = { code: o.code || 'CAPTURE', error: o.error }; return; }
    if (o.paused) return onPaused();
    if (o.same) return onAlive(o.at);
    if (o.n) { const { jpeg, ...f } = o; onFrame({ ...f, base64: jpeg }); }
  };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    let from = 0, nl;
    while ((nl = chunk.indexOf('\n', from)) >= 0) {
      parts.push(chunk.slice(from, nl));
      from = nl + 1;
      const text = parts.join('');
      parts = [];
      if (text) line(text);
    }
    if (from < chunk.length) parts.push(chunk.slice(from));
  });
  child.stdin.on('error', () => {});
  child.on('error', err => end({ code: 'CAPTURE', error: err.message }));
  child.on('close', () => end(last || { code: 'ENDED', error: T('Görüntü akışı bitti.', 'The picture stream ended.') }));
  let seq = 0;
  return {
    pid: child.pid,
    picture(n, { max: size = photoMax, rect: part = null, timeoutMs = 1500 } = {}) {
      if (ended) return Promise.resolve(null);
      const id = ++seq;
      return new Promise(resolve => {
        const t = setTimeout(() => { asked.delete(id); resolve(null); }, timeoutMs);
        asked.set(id, r => { clearTimeout(t); resolve(r); });
        child.stdin.write(`picture ${id} ${n} ${Math.round(size)}${part ? ` ${part.map(v => v.toFixed(4)).join(',')}` : ''}\n`);
      });
    },
    close() { try { child.stdin.end(); } catch {} try { child.kill(); } catch {} }
  };
}

/** desktop_wait change: true with the "what changed" block (and a picture when the window's controls didn't change). */
export async function waitChange(opts = {}) {
  const r = await waitForChange(opts);
  if (!r.changed || !lookingNow()) return r;
  const b = opts.app ? await behindTarget({ app: opts.app }).catch(() => null) : null; // background mode: that window, not the front one
  const f = b || await frontmost().catch(() => ({}));
  const look = await lookNow(f, { quiet: false, behind: Boolean(b) });
  // the change was in the picture (a board, a canvas, a video) and the controls say nothing: a small picture of it
  if (!look.shot && f.windowId && /Nothing changed|hiçbir şey değişmedi/.test(look.now || '')) {
    const s = await screenshot({ max: 900, ...(b ? { window: b } : {}) }).catch(() => null);
    if (s) return { ...r, app: f.app, window: f.window, ...(b ? { behind: true } : {}), now: T(`Değişen görüntüde; küçük bir görüntü ekte (${s.width}×${s.height} piksel; desktop_click_at bu piksellerle tıklar).`, `The change is in the picture; a small picture is attached (${s.width}×${s.height} pixels; desktop_click_at clicks in these pixels).`), shot: s };
  }
  // (changed: the picture's answer, not the controls' diff)
  return { ...r, app: f.app, window: f.window, ...(b ? { behind: true } : {}), ...look, changed: r.changed };
}

/** May Handry send Apple Events to that app? granted | denied | ask | not_running (never asks). */
/**
 * The Apple menu's items, read from Finder's menu bar (Finder always runs).
 * Pressing one works in the background, like clicking it; only Accessibility is needed.
 */
export async function appleMenu() {
  await ensureTrusted();
  const finder = (await apps()).find(a => a.bundleId === 'com.apple.finder');
  if (!finder) throw new JevisError('NO_APP', T('Finder çalışmıyor; Apple menüsüne ulaşılamadı.', "Finder isn't running; couldn't reach the Apple menu."));
  const tree = await ax('tree', '--pid', finder.pid, '--menus', '--max', '2000');
  return { pid: finder.pid, items: tree.elements.filter(e => e.path.startsWith('m.0.0.')).map(e => ({ name: clean(e.name), path: e.path })) };
}

/** Presses the Apple menu item with one of these names ("Ekranı Kilitle" / "Lock Screen"). */
export async function pressAppleMenu(names) {
  notDuringDialog();
  const { pid, items } = await appleMenu();
  const item = items.find(i => names.includes(i.name));
  if (!item) throw new JevisError('NOT_FOUND', T(`Apple menüsünde "${names[0]}" yok.`, `The Apple menu has no "${names.join('" or "')}".`));
  await pressControl('--pid', pid, item.path, '--expect', item.name);
  return item.name;
}

export async function automationState(bundleId) {
  return ax('automation', bundleId);
}

/** Records the microphone to a 16 kHz WAV (for whisper.cpp). */
export async function record(seconds, file) {
  return ax('record', seconds, file);
}

export function formatRead(r, { maxElements = 250 } = {}) {
  const lines = T(
    [`Uygulama: ${r.app}`, `Pencere: ${r.window || '(yok)'}`, '', `Öğeler (${r.elements.length}${r.truncated ? ', liste kısaltıldı' : ''}):`],
    [`App: ${r.app}`, `Window: ${r.window || '(none)'}`, '', `Controls (${r.elements.length}${r.truncated ? ', list shortened' : ''}):`]
  );
  for (const e of r.elements.slice(0, maxElements)) lines.push(`#${e.id} ${labelOf(e)}`);
  if (r.seenNote) lines.push('', r.seenNote);
  if (r.texts.length) lines.push('', T('Metinler:', 'Texts:'), ...r.texts.slice(0, 80));
  return lines.join('\n');
}

/** What desktop_wait change: true saw, in one or two sentences. */
function changeText(res) {
  const sec = ms => (ms / 1000).toFixed(1);
  const what = res.region ? T('Bölgenin görüntüsü', 'The picture of the region') : T('Pencerenin görüntüsü', "The window's picture");
  const lines = [];
  if (res.moving) lines.push(T(`Bekleme başladığında görüntü hâlâ değişiyordu (${sec(res.moving)} sn); durduğu andan sonrası beklendi.`, `The picture was still changing when the wait began (${sec(res.moving)} s); the wait counted from when it stopped.`));
  if (res.windowGone) lines.push(T(`Pencere kapandı ya da ekrandan gitti (${sec(res.waited)} sn).`, `The window closed or left the screen (${sec(res.waited)} s).`));
  else if (res.changed) {
    const rest = res.settled === false ? T(', hâlâ hareket ediyor', ', still moving') : res.settleMs ? T(`, ${res.settleMs} ms durulunca`, `, after it rested ${res.settleMs} ms`) : '';
    const where = res.box ? (res.box.shot
      ? T(`; değişen yer son ekran görüntüsünde x ${res.box.shot.x}, y ${res.box.shot.y}, ${res.box.shot.w}×${res.box.shot.h} piksel`, `; what changed is at x ${res.box.shot.x}, y ${res.box.shot.y}, ${res.box.shot.w}×${res.box.shot.h} pixels of the last screenshot`)
      : T(`; değişen yer ekranda x ${res.box.x}, y ${res.box.y}, ${res.box.w}×${res.box.h} nokta`, `; what changed is at x ${res.box.x}, y ${res.box.y}, ${res.box.w}×${res.box.h} points on the screen`)) : '';
    lines.push(T(`${what} değişti (${sec(res.changedAt ?? res.waited)} sn sonra${rest}; toplam ${sec(res.waited)} sn)${where}.`, `${what} changed (after ${sec(res.changedAt ?? res.waited)} s${rest}; ${sec(res.waited)} s in all)${where}.`));
  } else lines.push(T(`${sec(res.waited)} sn beklendi; ${what.toLocaleLowerCase('tr')} değişmedi. Bu bir hata değil: henüz bir şey olmadı; gerekirse yeniden bekle.`, `Waited ${sec(res.waited)} s; ${what.charAt(0).toLowerCase()}${what.slice(1)} didn't change. Not an error: nothing has happened yet; wait again if needed.`));
  return lines.join('\n');
}

export function formatOutcome(res, { fence = null } = {}) {
  const parts = [];
  const secs = () => (res.waited / 1000).toFixed(1);
  if (res.element) parts.push(T(`Öğe: "${res.element.name}"${res.jev ? ` (Jev %${res.jev.confidence}, ${res.jev.ms} ms)` : ''}`, `Control: "${res.element.name}"${res.jev ? ` (Jev ${res.jev.confidence}%, ${res.jev.ms} ms)` : ''}`));
  if (res.typed !== undefined) parts.push(T(`${res.typed} karakter yazıldı`, `${res.typed} ${res.typed === 1 ? 'character' : 'characters'} typed`));
  if (res.key) parts.push(T(`Tuş: ${res.key}`, `Key: ${res.key}`));
  if (res.approval) parts.push(T(`Kullanıcı onayladı (${res.approval.reason})`, `The user allowed it (${res.approval.reason})`));
  if (res.quit) parts.push(T(`Kapatıldı: ${res.quit}`, `Quit: ${res.quit}`));
  if (res.point) parts.push(T(`Tıklandı: (${res.point.x}, ${res.point.y})${res.hit ? ` — altında [${res.hit.role}] ${res.hit.name || '(isimsiz)'}` : ''}`, `Clicked: (${res.point.x}, ${res.point.y})${res.hit ? ` — under it [${res.hit.role}] ${res.hit.name || '(unnamed)'}` : ''}`));
  if (res.raised) parts.push(T(`Pencere öne getirildi: ${res.raised}`, `Window brought to the front: ${res.raised}`));
  if (res.found) parts.push(T(`Göründü: "${res.found}" (${secs()} sn)`, `Showed up: "${res.found}" (${secs()} s)`));
  if (res.change) parts.push(changeText(res));
  if (res.gone) parts.push(T(`Kayboldu (${secs()} sn)`, `Gone (${secs()} s)`));
  if (res.note) parts.push(res.note);
  // the window's title and what changed in it are the screen's words: one block for the caller to mark as data (guard/untrusted.js)
  const seen = [];
  if (res.app !== undefined) seen.push(res.behind
    ? T(`Arkada: ${res.app}${res.window ? ` — ${res.window}` : ''}`, `Behind: ${res.app}${res.window ? ` — ${res.window}` : ''}`)
    : T(`Önde: ${res.app}${res.window ? ` — ${res.window}` : ''}`, `In front: ${res.app}${res.window ? ` — ${res.window}` : ''}`));
  if (res.now) seen.push(res.now);
  if (seen.length) parts.push(fence ? fence(seen.join('\n')) : seen.join('\n'));
  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// Şifre alanı ve pencere yerleştirme 
// ---------------------------------------------------------------------------

/**
 * Bir uygulamanın alanına kasadaki şifreyi yazar. Değer hiçbir mesaja, onaya ya da kayda girmez.
 * Terminallere hiç yazılmaz. Şifre sadece izin listesinde "app:<uygulama adı ya da paket kimliği>" olan uygulamalarda.
 */
export async function fillSecret(target, secretName, { app, front = false } = {}) {
  notDuringDialog();
  await ensureTrusted();
  const { listSecrets, readSecret } = await import('../guard/vault.js');
  const kayit = listSecrets().find(s => s.name === secretName);
  if (!kayit) throw new JevisError('NOT_ALLOWED', T(`"${secretName}" adında kayıtlı bir şifre yok.`, `No saved password is called "${secretName}".`));
  const b = await behindTarget({ app, target, front });
  const el = await resolve(target, 'type', { app: b ? b.pid : app });
  if (b) el.bundleId = b.bundleId;
  if (SHELL_APPS.has(el.bundleId)) throw new JevisError('NOT_ALLOWED', T('Terminale şifre yazılmaz.', 'Passwords are never typed into a terminal.'));
  const uygulama = (await apps()).find(a => String(a.pid) === String(el.pid));
  const adlar = [uygulama?.name, el.bundleId].filter(Boolean).map(x => `app:${String(x).toLowerCase()}`);
  if (!kayit.sites.some(s => adlar.includes(String(s).toLowerCase()))) {
    throw new JevisError('NOT_ALLOWED', T(`"${secretName}" bu uygulamada kullanılamaz. İzinli olanlar: ${kayit.sites.join(', ') || '(hiçbiri)'}. Bu uygulama: ${adlar.join(' / ')}`, `"${secretName}" can't be used in this app. Allowed: ${kayit.sites.join(', ') || '(none)'}. This app: ${adlar.join(' / ')}`));
  }
  const deger = await readSecret(secretName);
  const res = b ? await doBehind(b, 'keys', ['text', el.path, deger], el.frame) : await setValue(el, deger);
  return { element: { name: el.name, role: el.role }, jev: { confidence: pct(el.pick.confidence), ms: el.pick.ms }, typed: deger.length, method: res.method, note: T('Şifre yazıldı (değer gösterilmez).', 'Password typed (the value is not shown).'), ...(b ? await afterBehind(b, 'keys', res) : await after(el.pid)) };
}

/** Ekranların kullanılabilir alanları (menü çubuğu ve Dock hariç), sol üst köşe başlangıçlı. */
async function ekranlar() {
  const { stdout } = await execFileAsync('osascript', ['-l', 'JavaScript', '-e',
    "ObjC.import('AppKit'); const s = $.NSScreen.screens.js; const anaY = s[0].frame.size.height; JSON.stringify(s.map(e => { const v = e.visibleFrame; return { x: v.origin.x, y: anaY - (v.origin.y + v.size.height), w: v.size.width, h: v.size.height }; }))"]);
  return JSON.parse(stdout.trim());
}

const YERLER = {
  tam: e => [e.x, e.y, e.w, e.h],
  sol: e => [e.x, e.y, Math.floor(e.w / 2), e.h],
  sag: e => [e.x + Math.floor(e.w / 2), e.y, Math.ceil(e.w / 2), e.h],
  ust: e => [e.x, e.y, e.w, Math.floor(e.h / 2)],
  alt: e => [e.x, e.y + Math.floor(e.h / 2), e.w, Math.ceil(e.h / 2)],
  orta: e => [e.x + Math.floor(e.w * 0.15), e.y + Math.floor(e.h * 0.1), Math.floor(e.w * 0.7), Math.floor(e.h * 0.8)]
};

// The places in English, for the result and for a yer given in English ("left", "full") or with Turkish letters ("sağ", "üst").
const YER_EN = { tam: 'full', sol: 'left', sag: 'right', ust: 'top', alt: 'bottom', orta: 'center', kucult: 'minimize', geri: 'restore' };
const YER_ALIAS = { ...Object.fromEntries(Object.entries(YER_EN).map(([tr, en]) => [en, tr])), sağ: 'sag', üst: 'ust', küçült: 'kucult', centre: 'orta', centered: 'orta', minimise: 'kucult', back: 'geri' };
const yerText = yer => T(yer, YER_EN[yer] || yer);

/** Düzenlemeden önce pencerenin yeri ve boyutu saklanır: "geri" onu eski yerine koyar */
async function yeriKaydet(pid, pencere) {
  const r = await ax('windows', '--pid', pid).catch(() => null);
  const w = r?.windows?.find(x => !pencere || String(x.title || '').toLocaleLowerCase('tr').includes(String(pencere).toLocaleLowerCase('tr')));
  if (!w || w.minimized) return;
  const state = loadState();
  const yerler = state.pencereYerleri || {};
  yerler[`${r.app}|${w.title || ''}`] = { x: w.x, y: w.y, w: w.w, h: w.h, zaman: Date.now() };
  saveState({ pencereYerleri: yerler });
}

async function pencereYerlestir(pid, pencere, [x, y, w, h]) {
  await yeriKaydet(pid, pencere);
  const r = await ax('setframe', x, y, w, h, '--pid', pid, ...(pencere ? ['--title', pencere] : []));
  const fark = Math.abs(r.w - w) > 8 || Math.abs(r.h - h) > 8;
  return T(`${r.title || '(adsız pencere)'} (${r.w}×${r.h}${fark ? `; istenen ${w}×${h}, uygulama daha küçük/büyük olamıyor` : ''})`, `${r.title || '(untitled window)'} (${r.w}×${r.h}${fark ? `; asked for ${w}×${h}, the app can't get smaller/bigger` : ''})`);
}

/**
 * Pencereyi ekranda yerleştirir: tam, sol, sag, ust, alt, orta. ikinci verilirse iki uygulama yan yana
 * (ilki sol, ikincisi sağ). ekran: 1 = ana ekran.
 */
export async function arrange(...args) {
  const r = await arrangeOnly(...args);
  if (!lookingNow()) return r;
  const f = await frontmost().catch(() => ({}));
  return { ...r, app: f.app, window: f.window, ...(await lookNow(f)) };
}

async function arrangeOnly(app, yer = 'tam', { pencere, ikinci, ekran = 1, uygulamalar } = {}) {
  notDuringDialog();
  await ensureTrusted();
  const liste = await ekranlar();
  const e = liste[Math.min(Math.max(1, Number(ekran) || 1), liste.length) - 1];
  yer = YER_ALIAS[String(yer).toLowerCase()] || yer;
  if (yer === 'kucult') return kucult(app, pencere);
  if (yer === 'geri') return geriGetir(app, pencere);
  // ikiden fazla uygulama: ızgara (3 sütun, 2×2, 3×2...)
  const hepsi = [app, ...(uygulamalar || [])].filter(Boolean);
  if (hepsi.length > 2) return izgara(hepsi, e, liste);
  if (!YERLER[yer]) throw new JevisError('BAD_ARGS', T(`yer şunlardan biri olmalı: ${Object.keys(YERLER).join(', ')}, kucult, geri`, `yer must be one of: ${Object.keys(YER_EN).join(', ')} (in English: ${Object.values(YER_EN).join(', ')})`));
  if (hepsi.length === 2 && !ikinci) ikinci = hepsi[1];
  const [, pid] = await appArgs(app);
  const yapilan = [`${app}: ${await pencereYerlestir(pid, pencere, YERLER[ikinci ? 'sol' : yer](e))} → ${yerText(ikinci ? 'sol' : yer)}`];
  if (ikinci) {
    const [, pid2] = await appArgs(ikinci);
    yapilan.push(`${ikinci}: ${await pencereYerlestir(pid2, '', YERLER.sag(e))} → ${T('sağ', 'right')}`);
  }
  const hangi = `${liste.indexOf(e) + 1}/${liste.length}`;
  return { note: T(`Yerleştirildi (ekran ${hangi}):\n${yapilan.join('\n')}`, `Arranged (display ${hangi}):\n${yapilan.join('\n')}`) };
}

/** Izgara: n pencere için sütun × satır (3 → 3×1, 4 → 2×2, 5-6 → 3×2, 7-9 → 3×3) */
export function izgaraBoyutu(n) {
  if (n <= 3) return [n, 1];
  if (n === 4) return [2, 2];
  if (n <= 6) return [3, 2];
  return [3, Math.ceil(n / 3)];
}

async function izgara(uygulamalar, e, liste) {
  const [sutun, satir] = izgaraBoyutu(uygulamalar.length);
  const gw = Math.floor(e.w / sutun), gh = Math.floor(e.h / satir);
  const yapilan = [];
  for (const [i, app] of uygulamalar.entries()) {
    const [, pid] = await appArgs(app);
    const x = e.x + (i % sutun) * gw, y = e.y + Math.floor(i / sutun) * gh;
    const [c, r] = [(i % sutun) + 1, Math.floor(i / sutun) + 1];
    yapilan.push(`${app}: ${await pencereYerlestir(pid, '', [x, y, gw, gh])} → ${T(`${c}. sütun, ${r}. satır`, `column ${c}, row ${r}`)}`);
  }
  const hangi = `${liste.indexOf(e) + 1}/${liste.length}`;
  return { note: T(`${uygulamalar.length} pencere ${sutun}×${satir} dizildi (ekran ${hangi}):\n${yapilan.join('\n')}`, `${uygulamalar.length} windows arranged ${sutun}×${satir} (display ${hangi}):\n${yapilan.join('\n')}`) };
}

async function kucult(app, pencere) {
  const [, pid] = await appArgs(app);
  await yeriKaydet(pid, pencere);
  const r = await ax('minimize', '--pid', pid, ...(pencere ? ['--title', pencere] : []));
  return { note: T(`${app}: ${r.title || 'pencere'} Dock'a küçültüldü.`, `${app}: ${r.title || 'window'} minimized to the Dock.`) };
}

/** Pencereyi küçültmeden ya da yerleştirmeden önceki yerine ve boyutuna koyar (kayıt yoksa sadece açar) */
async function geriGetir(app, pencere) {
  const [, pid] = await appArgs(app);
  const r = await ax('windows', '--pid', pid);
  const w = r.windows.find(x => !pencere || String(x.title || '').toLocaleLowerCase('tr').includes(String(pencere).toLocaleLowerCase('tr')));
  if (!w) throw new JevisError('NOT_FOUND', T(`${app} içinde böyle bir pencere yok.`, `${app} has no such window.`));
  const kayit = (loadState().pencereYerleri || {})[`${r.app}|${w.title || ''}`];
  if (!kayit) { const b = await behindTarget({ app }); if (b) throw needsFront(b.app, 'raise'); }
  if (kayit) {
    const s = await ax('setframe', kayit.x, kayit.y, kayit.w, kayit.h, '--pid', pid, ...(w.title ? ['--title', w.title] : []));
    return { note: T(`${app}: ${s.title || 'pencere'} eski yerine kondu (${s.w}×${s.h}).`, `${app}: ${s.title || 'window'} put back where it was (${s.w}×${s.h}).`) };
  }
  await ax('raise', w.index, '--pid', pid);
  return { note: T(`${app}: ${w.title || 'pencere'} açıldı (eski yeri kayıtlı değildi).`, `${app}: ${w.title || 'window'} brought up (where it was before wasn't saved).`) };
}
