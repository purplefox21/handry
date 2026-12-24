// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// What is on the screen, kept fresh in the background while Handry is being used, so the worker (Claude) can act
// in its first turn instead of spending one on desktop_read, and the talker knows what the user is looking at.
//   - a light tick (every second) asks only which app and window are in front (frontmost, ~20-50 ms);
//   - a new app or window title → the front window is read at once (controls and texts, read with remember: false
//     so the #d table a tool call relies on is never touched); unchanged → read again at most every 8 s;
//   - a read longer than 1.5 s is given up for that round and the app is marked slow (Chromium apps): read every
//     20 s; never two reads at once; nothing is read while a confirmation dialog is open;
//   - only while wanted (voice mode, the bar used in the last minutes, a job running): idle means no reads at all;
//   - watch mode (core/watch.js, the user's pick): always wanted, one read every 60000/perMinute ms (games too), or
//     "auto" (120 a minute while the user talks to Handry or a job runs … 2 a minute on a screen that stays the
//     same); while it is on, the newest picture of the front window is kept ready (at most 30 a minute);
//   - Handry's own bar or window in front: the app behind it is still the screen, read by its pid;
//   - a helper process in front (Steam's page is drawn by "Steam Helper"): frontmost already names the app that owns it,
//     so the marks (slow, empty) and the read are that app's; an app with no readable controls but a menu bar gets one
//     line with its menu names (read once per activation), so the fast brain can still use a menu ("Görünüm > Kütüphane");
//   - such an app's window is also read from its picture on this Mac (seeText: Vision, no model): its words become
//     "[seen text] MAĞAZA" lines (at most 40, short ones first, no paragraphs), at most once per 2 s, again when the
//     window changes or at the watch rate; an unchanged picture is not recognized again (desktop.js compares hashes).
// The worker's tools run in another process (mcp/server.js, started by the claude CLI): the block names controls
// by role and name ("[button] Kaydet"), never by #d ids. Secure fields and anything named like a password keep
// their names only, never their values. Nothing is written to disk (but the watch picture, core/watch.js).
// What is visible comes first (the light tick also asks desktop.visible(): the windows on screen, front to back):
// "Görünen pencereler (önden arkaya): …", or the front app has no window ("Öndeki uygulama Steam ama açık penceresi
// yok; ekranda masaüstü görünüyor."), then, with the desktop showing, the names on it from the Mac's index
// (core/computer.js: Spotlight-built; ~/Desktop itself is never listed here, that would ask for a permission).
import { T } from './i18n.js';
import { config } from './config.js';
import * as desktop from '../hands/desktop.js';
import { getIndex } from './computer.js';
import { dialogOpen as confirmOpen } from '../guard/confirm.js';
import { fence } from '../guard/untrusted.js';
import { captureLatest, clearLatest } from './watch.js';
import { testWords } from './riskwords.js';

const clean = s => String(s ?? '').replace(/[‎‏‪-‮]/g, '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { const t = clean(s); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

const OWN_BUNDLE = 'studio.purpfox.foxie'; // Handry.app itself: its own window is not "the screen"
const SECRET = /pass(word|code|phrase)?|secure|şifre|sifre|parola|pin\b|otp|cvv|cvc/i;

const ROLE = {
  Button: 'button', TextField: 'text field', TextArea: 'text area', SearchField: 'search field', ComboBox: 'combo box',
  CheckBox: 'checkbox', RadioButton: 'radio', PopUpButton: 'pop-up', MenuButton: 'menu button', Link: 'link',
  Slider: 'slider', Incrementor: 'stepper', Tab: 'tab', DisclosureTriangle: 'disclosure', SegmentedControl: 'segments',
  Row: 'row', Cell: 'cell', Image: 'image', StaticText: 'text', ColorWell: 'color'
};
const SUBROLE = { SearchField: 'search field', SecureTextField: 'password field', TabButton: 'tab', ToggleButton: 'toggle', Switch: 'switch' };
// what the worker most often acts on comes first
const CONTROL = new Set(['button', 'text field', 'text area', 'search field', 'password field', 'combo box', 'checkbox', 'radio', 'pop-up', 'menu button', 'link', 'slider', 'stepper', 'tab', 'toggle', 'switch', 'segments', 'disclosure']);
const FIELD = new Set(['text field', 'text area', 'search field', 'password field', 'combo box']);
const TOGGLE = new Set(['checkbox', 'radio', 'toggle', 'switch']);

const roleName = e => SUBROLE[e.subrole] || ROLE[e.role] || clean(e.role).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() || 'element';
const isSecret = e => e.subrole === 'SecureTextField' || testWords(SECRET, `${e.role || ''} ${e.subrole || ''} ${e.name || ''}`);

/** One compact line for a control, or '' when there is nothing to call it by. */
function controlLine(e) {
  const role = roleName(e);
  const name = clip(e.name, 60);
  const ctx = clip(e.ctx, 40);
  if (!name && !ctx && !(e.focused && FIELD.has(role))) return '';
  const state = [];
  const value = e.value === undefined || e.value === null ? '' : clean(e.value);
  if (value && !isSecret(e)) {
    if (TOGGLE.has(role) && /^[01]$/.test(value)) state.push(value === '1' ? 'on' : 'off');
    else if (value !== name && value.length <= 40) state.push(`"${value}"`);
  }
  if (e.focused) state.push('focused');
  if (e.selected) state.push('selected');
  if (e.disabled) state.push('disabled');
  return `[${role}] ${name || `— ${ctx}`}${state.length ? ` {${state.join(', ')}}` : ''}`;
}

/** The front window's controls and texts as short lines: controls first, deduplicated, capped. */
export function screenLines({ elements = [], texts = [], window = '' } = {}, { maxLines = 60, maxChars = 2500 } = {}) {
  const controls = [];
  const others = [];
  const names = new Set();
  for (const e of elements) {
    if (e.role === 'MenuItem' || e.role === 'MenuBarItem' || e.role === 'MenuBar' || e.role === 'Menu') continue;
    const line = controlLine(e);
    if (!line) continue;
    (CONTROL.has(roleName(e)) ? controls : others).push(line);
    if (e.name) names.add(clean(e.name).toLowerCase());
  }
  const win = clean(window).toLowerCase();
  const textLines = texts.map(t => clean(t)).filter(t => t && t.toLowerCase() !== win && !names.has(t.toLowerCase())).map(t => `"${clip(t, 80)}"`);
  const out = [];
  const seen = new Set();
  let chars = 0;
  for (const line of [...controls, ...others, ...textLines]) {
    if (seen.has(line)) continue;
    if (out.length >= maxLines || chars + line.length + 1 > maxChars) break;
    seen.add(line);
    out.push(line);
    chars += line.length + 1;
  }
  return out;
}

const head = (app, window) => (app ? `${app}${window ? ` — "${clip(window, 60)}"` : ''}` : '');

/** A few names for the talker: the focused field first, then buttons, fields and tabs. */
function shortLine(state, max = 300) {
  let text = head(state.app, state.window);
  const picks = [];
  const lines = state.lines || [];
  const focused = lines.find(l => /\{[^}]*focused/.test(l) && /^\[(text field|text area|search field|combo box)\]/.test(l));
  for (const l of [focused, ...lines.filter(l => l !== focused && /^\[(button|text field|search field|tab|pop-up|menu button|link|checkbox|seen text)\]/.test(l))]) {
    if (!l || picks.length >= 8) continue;
    const name = l.replace(/^\[[^\]]+\]\s*/, '').replace(/\s*\{[^}]*\}$/, '').replace(/^—\s*/, '');
    if (name && !picks.includes(name)) picks.push(clip(name, 40));
  }
  if (picks.length) text += ` · ${picks.join(', ')}`;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const SHORT_MAX = 300;
const FULL_MAX = 2500; // the controls' own cap (screenLines): what is visible takes its room from them

/** One window as "App — title" (the app alone when the title is empty). */
const winName = (w, n = 50) => { const app = clean(w.app) || '?'; const t = clip(w.title, n); return t && t !== app ? `${app} — ${t}` : app; };

/**
 * What is visible, from desktop.visible() and the front app the light tick saw: { noWindow, desktop, windows }.
 * The front app counts as windowless only when nothing on the list is its own (by pid, helper pid, bundle or name).
 */
function visibleView(v, f, ownBundle) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.windows)) return null;
  const windows = v.windows.filter(w => w && (w.app || w.title) && w.bundleId !== ownBundle);
  let noWindow = false;
  if (f?.app) {
    const mine = w => (f.pid && (w.pid === f.pid || w.pid === f.helperPid)) || (f.bundleId && w.bundleId === f.bundleId) || clean(w.app) === clean(f.app);
    const sameFront = v.front && ((f.pid && v.front.pid === f.pid) || (f.bundleId && v.front.bundleId === f.bundleId));
    const counted = sameFront && typeof v.front.windows === 'number' ? v.front.windows : null;
    noWindow = !windows.some(mine) && (counted === null || counted === 0);
  }
  return { app: clean(f?.app), noWindow, desktop: Boolean(v.desktop) || (noWindow && !windows.length), windows };
}

/** The sentence: windows front to back (at most 6), or the front app without a window. listMax: room for the list. */
function visibleSentence(view, { titleMax = 50, max = 6, listMax = Infinity } = {}) {
  if (!view) return '';
  const others = view.noWindow ? view.windows.filter(w => clean(w.app) !== clean(view.app)) : view.windows;
  const names = [];
  let len = 0;
  for (const w of others.slice(0, max)) {
    const n = winName(w, titleMax);
    if (names.length && len + n.length + 2 > listMax) { names.push('…'); break; }
    names.push(n);
    len += n.length + 2;
  }
  const list = names.join('; ');
  if (view.noWindow && !others.length) return T(`Öndeki uygulama ${view.app} ama açık penceresi yok; ekranda masaüstü görünüyor.`, `The front app is ${view.app} but it has no open window; the desktop is showing.`);
  if (view.noWindow) return T(`Öndeki uygulama ${view.app} ama açık penceresi yok; görünen: ${list}`, `The front app is ${view.app} but it has no open window; visible: ${list}`);
  if (!others.length) return view.desktop ? T('Ekranda masaüstü görünüyor.', 'The desktop is showing.') : '';
  return T(`Görünen pencereler (önden arkaya): ${list}`, `Windows on screen (front to back): ${list}`);
}

/**
 * The names of the items on ~/Desktop as the Mac's index knows them (core/computer.js, built through Spotlight):
 * its folders and the files used in the last 30 days. Never reads ~/Desktop itself (that asks for a permission).
 */
export function desktopNamesFromIndex(max = 30) {
  try {
    const index = getIndex({ build: false });
    if (!index) return [];
    const out = [];
    for (const e of [...(index.folders || []), ...(index.recent || [])]) {
      if (!/^~\/Desktop\/[^/]+$/.test(String(e?.path || ''))) continue;
      const n = clean(e.name);
      if (n && !out.includes(n)) out.push(n);
      if (out.length >= max) break;
    }
    return out;
  } catch { return []; }
}

const TIMEOUT = Symbol('timeout');
const CAPTURE_MAX_PER_MINUTE = 30;
const ADDRESSED_MS = 15000;
const CHANGED_MS = 10000;
const QUIET_MS = 30000;
const VERY_QUIET_MS = 120000;

/**
 * frontmost() → { app, bundleId, pid, window, windowId, bounds }; read({ app, menus, remember }) → { app, bundleId,
 * window, elements, texts }. now: the clock (tests use a fake one). dialogOpen: is a confirmation dialog up (then
 * nothing is read). capture(f): keeps the newest picture of window f (watch mode only; tests use a fake);
 * clearCapture(): the picture goes (watch off).
 */
export function createScreenSense({
  frontmost, read, now: clock = Date.now, intervalMs = 1000, fullEveryMs = 8000, slowEveryMs = 20000, readTimeoutMs = 1500,
  titleEveryMsSlow = 3000, emptyEveryMs = 60000, staleMs = 15000, dialogOpen = () => false, enabled = () => true, ownBundle = OWN_BUNDLE,
  capture = null, clearCapture = () => {}, captureMaxPerMinute = CAPTURE_MAX_PER_MINUTE, menuBar = null, menuBarTimeoutMs = 800,
  seeText = null, seeTimeoutMs = 1500, seenEveryMs = 2000,
  visible = async () => null, visibleTimeoutMs = 300, desktopNames = desktopNamesFromIndex,
  timers = { setInterval, clearInterval, setTimeout, clearTimeout }, log = () => {}
} = {}) {
  let state = null; // { at, app, bundleId, window, lines, text, ms }
  // what is visible, from the light tick: { at, v (desktop.visible()), key (apps + titles, in order) }; null: unknown
  let seen = null;
  let front = null; // the last app the user sees: { app, bundleId, pid, window, windowId, bounds, at }
  let lastReadAt = -Infinity;
  let busy = null; // the read in flight (an abandoned one too, until it ends)
  let ticking = null;
  let force = false;
  let timer = null;
  let tickEvery = intervalMs;
  const slow = new Set();
  const lastMs = new Map(); // key → how long its last read really took (an abandoned one when it ended)
  // apps whose read had no controls at all (a full-screen game): key → { pid, lastAt }; read every 60 s, even on
  // a switch back to the same process or a new title, until a read returns controls again (watch off only)
  const empty = new Map();
  const isEmpty = f => { const e = empty.get(keyOf(f)); return Boolean(e && (!f.pid || e.pid === f.pid)); };
  // an app with no readable controls: its menu bar's top-level names, read once per activation (key → { pid, names })
  const menuNames = new Map();
  // its words read from the window's picture: key → { pid, at, lines }
  const seenWords = new Map();
  const wants = new Map();
  const stats = { ticks: 0, fronts: 0, reads: 0, abandoned: 0, dialog: 0, errors: 0, maxConcurrent: 0, captures: 0, captureErrors: 0, maxCapturing: 0, rate: null, visibles: 0, visibleMisses: 0 };
  let concurrent = 0;
  // watch mode (core/watch.js): { on, perMinute: number | 'auto' }; a task's boost { perMinute, until }
  let watch = { on: false, perMinute: 'auto' };
  let boosted = null;
  let addressedAt = -Infinity; // the user turned to Handry (bar, words, a request)
  let frontChangedAt = -Infinity;
  let linesChangedAt = clock();
  let lastCaptureAt = -Infinity;
  let captureFailedAt = -Infinity;
  let capturing = null;
  let capturingNow = 0;

  const keyOf = f => f.bundleId || f.app || '';
  const wanted = () => {
    const t = clock();
    for (const [reason, until] of wants) if (until <= t) wants.delete(reason);
    return wants.size > 0;
  };

  /**
   * How often the screen is read now: { on, mode, perMinute, intervalMs, why }. Watch off and no boost: perMinute
   * null (the usual rules). Auto, the highest that applies: a task's boost; 120 a minute while a job runs or the user
   * turned to Handry in the last 15 s; 60 when the front app or window changed in the last 10 s; 10; 5 after 30 s of
   * the same screen; 2 after 2 minutes of it. A fixed rate: that, or a faster boost.
   */
  function rate() {
    const t = clock();
    if (boosted && boosted.until <= t) boosted = null;
    const b = boosted;
    let out;
    if (!watch.on && !b) out = { on: false, mode: 'off', perMinute: null, intervalMs: null, why: 'off' };
    else if (!watch.on) out = { on: false, mode: 'boost', perMinute: b.perMinute, why: 'boost' };
    else if (watch.perMinute !== 'auto') out = { on: true, mode: watch.perMinute, perMinute: Math.max(watch.perMinute, b?.perMinute || 0), why: b && b.perMinute > watch.perMinute ? 'boost' : 'setting' };
    else {
      wanted();
      const [perMinute, why] = b ? [b.perMinute, 'boost']
        : wants.has('job') ? [120, 'job']
          : t - addressedAt <= ADDRESSED_MS ? [120, 'addressed']
            : t - frontChangedAt <= CHANGED_MS ? [60, 'changed']
              : t - linesChangedAt >= VERY_QUIET_MS ? [2, 'quiet 2 min']
                : t - linesChangedAt >= QUIET_MS ? [5, 'quiet 30 s'] : [10, 'steady'];
      out = { on: true, mode: 'auto', perMinute, why };
    }
    if (out.perMinute) out.intervalMs = 60000 / out.perMinute;
    stats.rate = out;
    return out;
  }

  // the light tick: every second, faster when the watch rate is above 60 a minute
  const tickInterval = () => { const r = rate(); return r.perMinute ? Math.min(intervalMs, r.intervalMs) : intervalMs; };
  function retime() {
    if (!timer) return;
    const every = tickInterval();
    if (every === tickEvery) return;
    timers.clearInterval(timer);
    tickEvery = every;
    timer = timers.setInterval(() => { tick().catch(() => {}); }, tickEvery);
    timer?.unref?.();
  }

  function start() {
    if (timer || !enabled()) return;
    tickEvery = tickInterval();
    timer = timers.setInterval(() => { tick().catch(() => {}); }, tickEvery);
    timer?.unref?.();
    tick().catch(() => {});
  }

  function stop() {
    if (timer) timers.clearInterval(timer);
    timer = null;
  }

  /** Keeps the sense running for ttlMs (again and again extends it); want(reason, 0) or release(reason) drops it. */
  function want(reason = 'use', ttlMs = 120000) {
    try {
      if (ttlMs <= 0) { wants.delete(reason); return; }
      if (reason === 'bar' || reason === 'job') addressedAt = clock();
      wants.set(reason, Math.max(wants.get(reason) || 0, clock() + ttlMs));
      start();
      retime();
    } catch {}
  }
  const release = reason => { wants.delete(reason); };

  /** Watch mode on or off and its rate (core/watch.js watchSetting()). Off: exactly the usual rules again. */
  function setWatch({ on, perMinute } = {}) {
    try {
      const was = watch.on;
      watch = { on: Boolean(on), perMinute: perMinute === 'auto' || !Number(perMinute) ? 'auto' : Number(perMinute) };
      if (watch.on) { wants.set('watch', Infinity); start(); retime(); } else {
        wants.delete('watch');
        if (was) { lastCaptureAt = -Infinity; try { clearCapture(); } catch {} }
        retime();
      }
    } catch {}
    return rate();
  }

  /** A task asks for a faster look for a while (≤ 180 a minute, ≤ 10 minutes); 0 or nothing ends it. */
  function boost(perMinute, ttlMs) {
    try {
      const n = Math.min(180, Math.max(1, Math.round(Number(perMinute) || 0)));
      const ms = Math.min(10 * 60 * 1000, Number(ttlMs) || 0);
      if (!Number(perMinute) || ms <= 0) { boosted = null; wants.delete('boost'); retime(); return rate(); }
      boosted = { perMinute: n, until: clock() + ms };
      want('boost', ms);
    } catch {}
    return rate();
  }

  async function fullRead(f, { behind = false } = {}) {
    lastReadAt = clock();
    force = false;
    const key = keyOf(f);
    const t0 = Date.now();
    concurrent++;
    stats.maxConcurrent = Math.max(stats.maxConcurrent, concurrent);
    stats.reads++;
    const p = Promise.resolve().then(() => read({ app: f.pid || f.app, menus: false, remember: false }));
    busy = p.then(() => {}, () => {}).finally(() => { concurrent--; busy = null; lastMs.set(key, Date.now() - t0); });
    let to;
    const limit = new Promise(r => { to = timers.setTimeout(() => r(TIMEOUT), readTimeoutMs); });
    const r = await Promise.race([p.catch(err => ({ error: err })), limit]);
    timers.clearTimeout(to);
    const ms = Date.now() - t0;
    if (r === TIMEOUT) {
      slow.add(key);
      stats.abandoned++;
      log(`screen: ${f.app} read took over ${readTimeoutMs} ms, given up; read less often`);
      return { read: false, abandoned: true };
    }
    if (!r || r.error) { stats.errors++; return { read: false, error: r?.error?.message || 'no tree' }; }
    if (ms < readTimeoutMs / 2) slow.delete(key);
    let lines = screenLines(r);
    const hasControls = lines.some(l => l.startsWith('['));
    if (hasControls) empty.delete(key);
    else empty.set(key, { pid: f.pid, lastAt: lastReadAt });
    const app = r.app || f.app;
    const extra = [];
    if (!hasControls && menuBar) {
      const names = await menusOf(f, key);
      if (names.length) extra.push(T(`[${app}: pencerede okunabilir düğme yok; menüler: ${names.join(', ')}]`, `[${app}: no readable controls in the window; menus: ${names.join(', ')}]`));
    }
    if (!hasControls && seeText) {
      const words = await seenOf(f, key);
      if (words.length) extra.push(T('(Aşağıdaki [seen text] satırları pencerenin görüntüsünden okundu, adlar biraz yanlış olabilir; desktop_click bu adla yazının ortasına tıklar.)', '(The [seen text] lines below were read from the window\'s picture, names may be slightly off; desktop_click with that name clicks the middle of the words.)'), ...words);
    }
    const emptyApp = extra.length > 0;
    if (emptyApp) lines = [...extra, ...lines];
    // a helper's window (Steam): the owner app's own window has no title, the one in front has
    const window = f.helperPid && !r.window ? (f.window || '') : (r.window ?? f.window ?? '');
    const next = { at: clock(), app, bundleId: r.bundleId || f.bundleId, window, lines, text: lines.join('\n'), ms, ...(emptyApp ? { emptyApp } : {}) };
    if (!state || state.text !== next.text || keyOf(state) !== keyOf(next) || state.window !== next.window) linesChangedAt = clock();
    state = next;
    // Handry's bar is in front: the light tick can't see the window behind it, the read just did
    if (behind && front && keyOf(front) === keyOf(next)) front.window = next.window;
    return { read: true, ms };
  }

  /** The menu bar's top-level names of an app with no readable controls: once per activation, [] when it has none. */
  async function menusOf(f, key) {
    const had = menuNames.get(key);
    if (had && (!f.pid || had.pid === f.pid)) return had.names;
    let to;
    const names = await Promise.race([
      Promise.resolve().then(() => menuBar(f.pid || f.app)).catch(() => []),
      new Promise(r => { to = timers.setTimeout(() => r(null), menuBarTimeoutMs); })
    ]);
    timers.clearTimeout(to);
    if (!Array.isArray(names)) return []; // too slow this time: asked again on the next read
    const kept = names.map(clean).filter(Boolean).slice(0, 12);
    menuNames.set(key, { pid: f.pid, names: kept });
    return kept;
  }

  /** The words in an empty app's window picture as lines: at most once per seenEveryMs; the last ones when slow. */
  async function seenOf(f, key) {
    const had = seenWords.get(key);
    if (had && (!f.pid || had.pid === f.pid) && clock() - had.at < seenEveryMs) return had.lines;
    let to;
    const r = await Promise.race([
      Promise.resolve().then(() => seeText(f.pid || f.app)).catch(() => null),
      new Promise(res => { to = timers.setTimeout(() => res(null), seeTimeoutMs); })
    ]);
    timers.clearTimeout(to);
    if (!r) return had && (!f.pid || had.pid === f.pid) ? had.lines : [];
    const lines = seenLines(r.items || []);
    seenWords.set(key, { pid: f.pid, at: clock(), lines });
    return lines;
  }

  /** The newest picture of the window the user sees (watch on only; at most 30 a minute; never two at once). */
  async function maybeCapture(f, r) {
    if (!watch.on || !capture || capturing || !f?.windowId) return false;
    const t = clock();
    if (t - lastCaptureAt < Math.max(r.intervalMs || 0, 60000 / captureMaxPerMinute)) return false;
    if (t - captureFailedAt < 60000) return false; // no Screen Recording permission, say: not every tick
    if (dialogOpen()) return false;
    lastCaptureAt = t;
    capturingNow++;
    stats.maxCapturing = Math.max(stats.maxCapturing, capturingNow);
    capturing = Promise.resolve().then(() => capture({ ...f }))
      .then(() => { stats.captures++; }, err => { stats.captureErrors++; captureFailedAt = clock(); log(`screen: capture failed: ${err?.message || err}`); })
      .finally(() => { capturingNow--; capturing = null; });
    await capturing;
    return true;
  }

  /** desktop.visible() with a time limit: null when it fails, hangs or isn't there (then: no information). */
  async function askVisible() {
    let to;
    const r = await Promise.race([
      Promise.resolve().then(() => visible()).catch(() => null),
      new Promise(res => { to = timers.setTimeout(() => res(null), visibleTimeoutMs); })
    ]);
    timers.clearTimeout(to);
    stats.visibles++;
    if (!r || typeof r !== 'object' || !Array.isArray(r.windows)) { stats.visibleMisses++; return null; }
    return r;
  }

  /** Keeps what is visible; → true when the window set changed since the last answer (not on the first, not on a miss). */
  function noteVisible(v) {
    if (!v) { seen = null; return false; }
    const key = JSON.stringify([Boolean(v.desktop), v.windows.map(w => [clean(w?.app), clean(w?.title)])]);
    const changed = Boolean(seen && seen.key !== key);
    seen = { at: clock(), v, key };
    return changed;
  }

  /**
   * What is visible, for the block: { sentence, short, deskLine, deskNames, noWindow } or null (unknown or old).
   * f: the front app the light tick saw.
   */
  function visibleNow(limit) {
    if (!seen || clock() - seen.at > limit || !front) return null;
    const view = visibleView(seen.v, front, ownBundle);
    if (!view) return null;
    const sentence = visibleSentence(view);
    if (!sentence) return null;
    let names = [];
    if (view.desktop || view.noWindow) { try { names = (desktopNames() || []).map(n => clip(n, 30)).filter(Boolean).slice(0, 30); } catch {} }
    const deskLine = names.length ? T(`Masaüstünde (klasörler ve son açılan dosyalar): ${names.join(', ')}`, `On the desktop (folders and recently opened files): ${names.join(', ')}`) : '';
    // the short line: titles shorter, the list cut to leave room for the front window's names
    const short = visibleSentence(view, { titleMax: 30, listMax: 170 });
    return { sentence, short, deskLine, names, noWindow: view.noWindow, at: seen.at };
  }

  async function round() {
    if (!wanted()) { stop(); return { skipped: 'idle' }; }
    if (!enabled()) { stop(); return { skipped: 'off' }; }
    if (busy) return { skipped: 'busy' };
    if (dialogOpen()) { stats.dialog++; return { skipped: 'dialog' }; }
    stats.ticks++;
    const [f0, v] = await Promise.all([frontmost(), askVisible()]);
    let f = f0;
    stats.fronts++;
    // the window set (apps + titles, front to back) changed: a change of the screen, like a new title
    const visChanged = noteVisible(v);
    if (!f?.app) return { skipped: 'nothing' };
    let appChanged = false;
    let winChanged = false;
    let behind = false;
    if (visChanged) { frontChangedAt = clock(); linesChangedAt = clock(); }
    if (f.bundleId === ownBundle) {
      // Handry's bar or window took the keyboard: what the user sees is still the app behind it (read by its pid)
      if (!front) return { skipped: 'own' };
      front.at = clock();
      f = { ...front };
      behind = true;
    } else {
      appChanged = !front || keyOf(f) !== keyOf(front) || Boolean(f.pid && front.pid && f.pid !== front.pid);
      winChanged = !appChanged && clean(f.window) !== clean(front.window);
      if (appChanged || winChanged) frontChangedAt = clock();
      if (appChanged) menuNames.delete(keyOf(f)); // a new activation: its menu names are read again (only if it has no controls)
      front = { app: f.app, bundleId: f.bundleId, pid: f.pid, window: f.window || '', windowId: f.windowId, bounds: f.bounds, ...(f.helperPid ? { helperPid: f.helperPid } : {}), at: clock() };
    }
    if (visChanged) winChanged = true;
    const r = rate();
    const key = keyOf(f);
    const since = clock() - lastReadAt;
    let due;
    if (r.perMinute) {
      // watch mode: one read every 60000/perMinute ms, games too; a slow app at most every 3 × its read time
      if (slow.has(key)) due = appChanged || since >= Math.max(r.intervalMs, 3 * (lastMs.get(key) || readTimeoutMs));
      else if (isEmpty(f)) due = since >= r.intervalMs;
      else due = force || appChanged || winChanged || since >= r.intervalMs;
    } else if (isEmpty(f)) {
      // nothing to read last time (a full-screen game): not on a switch back, not on a new title, not forced; once a minute.
      // With seen text (its words from the picture): a switch back or a new title is read too, at most every 2 s.
      const lastAt = empty.get(key).lastAt;
      due = clock() - lastAt >= emptyEveryMs || Boolean(seeText && (appChanged || winChanged) && clock() - lastAt >= seenEveryMs);
    } else {
      const isSlow = slow.has(key);
      due = force || appChanged || (winChanged && (!isSlow || since >= titleEveryMsSlow)) || since >= (isSlow ? slowEveryMs : fullEveryMs);
    }
    if (due && dialogOpen()) { stats.dialog++; return { skipped: 'dialog' }; }
    const [res, captured] = await Promise.all([
      due ? fullRead(f, { behind }) : { read: false, ...(isEmpty(f) ? { empty: true } : {}) },
      maybeCapture(f, r)
    ]);
    retime();
    return captured ? { ...res, captured } : res;
  }

  /** One round; the interval calls it, tests call it by hand. Never throws. */
  function tick() {
    if (ticking) return ticking;
    ticking = round().catch(err => { stats.errors++; return { error: err.message }; }).finally(() => { ticking = null; });
    return ticking;
  }

  /** What is known now: short (for the talker), full (for the worker), ageMs. Empty when old or nothing is known. */
  function snapshot() {
    const ageMs = state ? clock() - state.at : Infinity;
    const r = rate();
    // a slow watch rate (the user's pick) keeps a read good as long as the light tick sees the same window
    const limit = r.on && r.intervalMs ? Math.max(staleMs, r.intervalMs * 1.5) : staleMs;
    const watching = r.on ? { watch: r } : {};
    const none = { short: '', full: '', ageMs, app: '', window: '', lines: [], ...watching };
    // an app with no readable controls is read once a minute: its menu line holds while the same window stays in front
    const holds = Boolean(state?.emptyApp && front && keyOf(front) === keyOf(state) && clean(front.window) === clean(state.window) && clock() - front.at <= limit);
    const vis = visibleNow(limit);
    const frontKnown = front && clock() - front.at <= limit;
    // no read of the window in front (none, old, or of a window no longer in front): its name from the light tick,
    // and what is visible (then a block of its own: read false, as old as the look at the windows)
    const unread = () => {
      if (!frontKnown) return none;
      if (!vis) return { ...none, short: head(front.app, front.window), app: front.app, window: front.window || '', bundleId: front.bundleId || '', ...(front.bounds ? { bounds: front.bounds } : {}) };
      const at = clock() - vis.at;
      const headLine = vis.noWindow ? '' : head(front.app, front.window);
      const full = [vis.sentence, vis.deskLine, headLine].filter(Boolean).join('\n');
      return { ...none, short: shortWith(vis, headLine), full, ageMs: at, checkedMs: at, app: front.app, window: front.window || '', read: false, visible: vis.sentence, bundleId: front.bundleId || '', ...(front.bounds ? { bounds: front.bounds } : {}) };
    };
    if (!state || (ageMs > limit && !holds)) return unread();
    // the front window changed since the read: the controls belong to something else
    if (front && (keyOf(front) !== keyOf(state) || clean(front.window) !== clean(state.window))) return unread();
    // checkedMs: how long ago the light tick last saw this same window in front (the controls are still its own)
    const checkedMs = front ? clock() - front.at : Infinity;
    const headLine = head(state.app, state.window);
    // (for the pilot's sight, core/screen.js › visualWhy: the bundle, an app with no readable controls, the window's size)
    const more = { bundleId: state.bundleId || '', ...(state.emptyApp ? { emptyApp: true } : {}), ...(front?.bounds ? { bounds: front.bounds } : {}) };
    if (!vis) return { short: shortLine(state), full: [headLine, ...state.lines].join('\n'), ageMs, checkedMs, app: state.app, window: state.window, lines: state.lines, read: true, ...more, ...watching };
    // what is visible first; its room is taken from the controls (the last ones go)
    const top = [vis.sentence, vis.deskLine].filter(Boolean);
    let budget = FULL_MAX - top.join('\n').length - 1; // with the head, never longer than a block without them
    const lines = [];
    for (const l of state.lines) { if (budget - (l.length + 1) < 0) break; lines.push(l); budget -= l.length + 1; }
    const room = SHORT_MAX - vis.short.length - 3;
    return {
      short: shortWith(vis, room >= 20 && !vis.noWindow ? shortLine(state, room) : ''),
      full: [...top, headLine, ...lines].join('\n'), ageMs, checkedMs, app: state.app, window: state.window, lines, read: true, visible: vis.sentence, ...more, ...watching
    };
  }

  /** The talker's one line: what is visible first, then the rest (the front window and its names) if it fits. */
  function shortWith(vis, rest) {
    let text = vis.short;
    if (rest && text.length + 3 + rest.length <= SHORT_MAX) text += ` · ${rest}`;
    if (vis.names.length) {
      const label = T('Masaüstünde: ', 'On the desktop: ');
      const names = [];
      for (const n of vis.names) {
        if (text.length + 3 + label.length + [...names, n].join(', ').length + 2 > SHORT_MAX) break;
        names.push(n);
      }
      if (names.length) text += ` · ${label}${names.join(', ')}${names.length < vis.names.length ? ', …' : ''}`;
    }
    return text.length > SHORT_MAX ? `${text.slice(0, SHORT_MAX - 1)}…` : text;
  }

  /**
   * Reads now, without waiting for it: the user starts to address Handry (the bar opens, the wake word, push to
   * talk, words over Handry's voice), so the read is done before the sentence ends. Only while the sense runs;
   * the usual rules hold (one read at a time, nothing while a confirmation dialog is open, a full-screen game once
   * a minute); a slow app (its read is given up anyway) and a read under a second old are left alone.
   * minGapMs: at most one forced read in that time. addressed: false for the room's talk in voice mode (it isn't the
   * user turning to Handry: watch mode's auto rate stays as it is). → true when a read was asked for.
   */
  let refreshedAt = -Infinity;
  function refresh({ minGapMs = 0, addressed = true } = {}) {
    try {
      if (addressed) addressedAt = clock();
      if (!timer || !wanted() || !enabled()) return false;
      retime();
      if (clock() - refreshedAt < minGapMs) return false;
      if (front && (slow.has(keyOf(front)) || isEmpty(front))) return false;
      const s = snapshot();
      if (s.read && s.ageMs < 1000) return false;
      refreshedAt = clock();
      force = true;
      // a round already under way may have decided before this: one more right after it (unless it read)
      Promise.resolve(ticking).then(() => (force ? tick() : null)).catch(() => {});
      return true;
    } catch { return false; }
  }

  /**
   * For a job about to start: a read no older than maxAgeMs, waiting at most waitMs for one (only while the sense
   * runs; a slow app isn't waited for). Then now().
   */
  async function fresh(maxAgeMs = 5000, waitMs = 700) {
    try {
      if (!timer || !wanted()) return snapshot();
      const s = snapshot();
      if (s.read && s.ageMs <= maxAgeMs && !ticking) return s;
      if (front && (slow.has(keyOf(front)) || isEmpty(front))) return s;
      const work = (async () => {
        if (ticking) await ticking;
        const again = snapshot();
        if (again.read && again.ageMs <= maxAgeMs) return;
        if (busy) { await busy; return; }
        force = true;
        await tick();
      })();
      let to;
      await Promise.race([work, new Promise(r => { to = timers.setTimeout(r, waitMs); })]);
      timers.clearTimeout(to);
    } catch {}
    return snapshot();
  }

  /** Waits for a read or a capture still under way (tests). */
  async function settled() { await Promise.all([busy, capturing].filter(Boolean)); }

  return {
    want, release, start, stop, tick, fresh, refresh, setWatch, boost, rate, settled,
    now: snapshot,
    get running() { return Boolean(timer); },
    get tickEvery() { return tickEvery; },
    get watch() { return { ...watch }; },
    get slowApps() { return [...slow]; },
    get emptyApps() { return [...empty.keys()]; },
    stats,
    _state: () => state
  };
}

/** Words read from a window's picture → "[seen text] …" lines: no paragraphs, no repeats, short ones first, at most max. */
export function seenLines(items = [], { max = 40, maxLen = 60, shortLen = 25 } = {}) {
  const taken = new Set();
  const list = items.map((e, i) => ({ i, name: clean(e.name ?? e.text) })).filter(e => {
    if (!e.name || e.name.length > maxLen) return false;
    const k = e.name.toLocaleLowerCase('tr');
    if (taken.has(k)) return false;
    taken.add(k);
    return true;
  });
  // short words (tabs, buttons) first, in reading order from the top; longer strings only when there is room
  const short = list.filter(e => e.name.length <= shortLen);
  const kept = [...short.slice(0, max), ...list.filter(e => e.name.length > shortLen).slice(0, Math.max(0, max - short.length))];
  return kept.sort((a, b) => a.i - b.i).map(e => `[seen text] ${e.name}`);
}

/** The block for the worker's message: the read's age, the window, its controls by name. '' when there is nothing. */
export function screenBlock(s) {
  if (!s?.full || (!s.lines?.length && !s.visible)) return '';
  const sec = (Math.max(0, s.ageMs) / 1000).toFixed(1);
  const w = s.watch?.on && s.watch.perMinute
    ? `\n${s.watch.mode === 'auto' ? T(`(izleme açık: otomatik, şu an dakikada ${s.watch.perMinute})`, `(watching: auto, now ${s.watch.perMinute} a minute)`) : T(`(izleme açık: dakikada ${s.watch.perMinute})`, `(watching: ${s.watch.perMinute} a minute)`)}`
    : '';
  return T(
    `[Ekranda şu an (${sec.replace('.', ',')} sn önce okundu): ${fence(s.full, 'screen')}\nBunlar adlar, #id değil: desktop_click / desktop_type'a bu adla ver. Aradığın burada yoksa ya da ekran bundan farklıysa önce desktop_read.${w}]`,
    `[On screen now (read ${sec} s ago): ${fence(s.full, 'screen')}\nThese are names, not #ids: give desktop_click / desktop_type this name. If what you need isn't here, or the screen looks different, call desktop_read first.${w}]`
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Sight (S16; the user, real use: "Photo Booth'u açtım ama ekranı görmüyordu"): the pilot's first message carries the
// picture of a window that is mostly a picture (a camera, a video, a photo, a game, a canvas), or when the words ask
// about seeing. The block above names controls and texts; a picture holds what those can't.

// apps whose window is mostly a picture (bundle ids, and names in Turkish and English)
const VISUAL_BUNDLES = new Set(['com.apple.PhotoBooth', 'com.apple.QuickTimePlayerX', 'com.apple.Photos', 'com.apple.Preview', 'org.videolan.vlc',
  'com.colliderli.iina', 'com.apple.FaceTime', 'com.apple.Image_Capture', 'com.apple.TV', 'com.apple.Maps', 'com.apple.Chess']);
const VISUAL_APPS = /^(?:photo booth|quicktime(?: player)?|fotoğraflar|photos|önizleme|preview|vlc|iina|facetime|görüntü yakalama|image capture|tv|apple tv|haritalar|maps|satranç|chess)$/iu;
const BROWSER_APP = /^(?:safari|google chrome|chrome|chromium|firefox|arc|microsoft edge|edge|brave browser|brave|opera|vivaldi|orion)$/iu;
// a page that is a game or a video (its title in a browser)
const VISUAL_TITLE = /youtube|netflix|twitch|vimeo|prime video|disney\+|dailymotion|tiktok|instagram|(?<![\p{L}])(?:video|izle|watch|2048|chess|satranç|lichess|oyun|oyna|game|play|kamera|camera|webcam|canvas|paint|draw|çiz|photo|fotoğraf|resim)(?![\p{L}])/iu;
// the user's words ask about seeing: "görüyor musun", "ne görüyorsun", "kimi görüyorsun", "bu ne", "şuna bak", "see", "look"
const ASKS_SEE = /(?<![\p{L}])(?:görüyor\s*mu(?:sun)?|görebiliyor\s*mu(?:sun)?|görür\s*mü(?:sün)?|gördün\s*mü|ne(?:yi|ler)?\s+görüyorsun|kim(?:i|leri)?\s+görüyorsun|neye\s+benziyor|nasıl\s+görünüyor|(?:bu|şu|o)\s+(?:ne|kim)(?:dir)?|(?:şuna|buna|ona|ekrana|kameraya|resme|fotoğrafa)\s+(?:bir\s+)?bak|bak(?:sana)?\s+(?:şuna|buna)|bakar\s+mısın|ekranda\s+(?:ne|kim)|kamerada\s+(?:ne|kim)|(?:can|do)\s+you\s+see|what\s+do\s+you\s+see|who\s+do\s+you\s+see|look\s+at|have\s+a\s+look|what(?:'s|\s+is)\s+(?:this|that)|who(?:'s|\s+is)\s+(?:this|that))(?![\p{L}])/iu;
// the control roles a window "has" (texts and [seen text] lines are not controls)
const CONTROL_LINE = /^\[(?:button|text field|text area|search field|password field|combo box|checkbox|radio|pop-up|menu button|link|slider|stepper|tab|toggle|switch|segments|disclosure)\]/;

/** Do the words ask about what Handry sees? */
export const asksToSee = text => ASKS_SEE.test(String(text || ''));

// (S17) the words point at a place or a thing without naming it: "şu", "bu", "şurada", "soldaki", "hangisi", "nerede",
// "ekranda", "that", "this one", "on the left", "which", "where". Not pointing (taken out first): "bu arada", "şu an",
// "bu akşam", "bu yüzden", "bu kadar", "nerede kalmıştık", "so that", "that's it"…; "bunu / şunu" are not in the list
// ("bunu unutma", "bunu kaydet" act on the thing at hand, they don't ask where it is).
const NOT_POINTING = /(?<![\p{L}])(?:bu\s+arada|şu\s+an(?:da|a\s+kadar)?|şu\s+sıra(?:lar)?(?:da)?|bu\s+sıra(?:da)?|bu\s+(?:gün|akşam|sabah|gece|öğlen|hafta(?:sonu)?|ay|yıl|sene|sefer|kez|defa|yüzden|nedenle|kadar|şekilde|durumda|konuda|arada)|bu\s+da\s+(?:olur|tamam)|nerede\s+kal(?:dık|mıştık|mıştım|dım)|so\s+that|that'?s\s+(?:it|all|right|fine|ok|okay|enough|good|great)|that\s+is\s+(?:it|all)|like\s+that|after\s+that|before\s+that|than\s+that|and\s+that'?s|i\s+think\s+that|(?:say|said|know|think|hope|guess|mean)\s+that|which\s+(?:apps?|programs?)\s+(?:are|is)\s+(?:open|running))(?![\p{L}])/giu;
const POINTING = /(?<![\p{L}])(?:şu|bu|şura(?:da|daki|dakini|dakine|sı|yı|ya)|bura(?:da|daki|dakini|dakine|sı|yı|ya)|oradaki|soldaki(?:ni|ne)?|sağdaki(?:ni|ne)?|üstteki(?:ni|ne)?|alttaki(?:ni|ne)?|ortadaki(?:ni|ne)?|yukarıdaki(?:ni|ne)?|aşağıdaki(?:ni|ne)?|hangi(?:si|sine|sini|leri)|nerede|nerde|nere(?:si|sinde|ye)|ekranda(?:ki)?|that(?:\s+(?:one|thing|button|icon))?|this\s+(?:one|thing|button|icon|here)|over\s+(?:there|here)|on\s+the\s+(?:left|right)|at\s+the\s+(?:top|bottom)|in\s+the\s+middle|which(?:\s+one)?|where)(?![\p{L}])/iu;
/** Do the words point at a place or a thing on the screen without naming it? */
export const pointsAt = text => POINTING.test(String(text || '').replace(NOT_POINTING, ' '));

/** The front window as one key (app and window title): which window a picture was of. '' when the app is unknown. */
export const windowKey = s => (clean(s?.app) ? `${clean(s.app).toLocaleLowerCase('tr')}|${clean(s.window).toLocaleLowerCase('tr')}` : '');

// (S17) "thin": the text block holds little for the window's size. The measure: the block's characters against the
// window's area in points; a window of at least 600×400 points with at most 8 controls whose lines (controls and
// texts) have fewer than one character per 4000 square points (1200×800 → under 240 characters; 1728×1117 → under
// 483). A picture then shows what the names don't (an icon, a drawing, a page the tree doesn't reach).
const THIN_MIN_W = 600, THIN_MIN_H = 400, THIN_AREA_PER_CHAR = 4000, THIN_MAX_CONTROLS = 8;

/**
 * Why the pilot's message should carry the front window's picture ('' when it shouldn't): 'asked' (the words ask
 * about seeing), 'deictic' (the words point without naming: pointsAt), 'app' (Photo Booth, QuickTime, Photos,
 * Preview, VLC, IINA…), 'title' (a browser page of a video or a game), 'miss' (the last pilot turn's tool didn't find
 * a name: NOT_FOUND / LOW_CONFIDENCE), 'new' (not the window of the last picture this session saw; also a session's
 * first turn), 'empty' (no readable controls: the [seen text] / menu-line case), 'few' (a read with at most 2 controls
 * and 8 lines in a window of at least 400×300 points), 'thin' (see THIN_*). s: core/screen.js snapshot (app, bundleId,
 * window, lines, read, emptyApp, bounds). seen (S17, from core/talk.js; left out: no 'new' / 'miss'): { lastWindow:
 * windowKey of the last picture this session saw, null when none or a new session; miss: bool }.
 */
export function visualWhy(s = {}, text = '', seen = null) {
  if (asksToSee(text)) return 'asked';
  if (pointsAt(text)) return 'deictic';
  const app = clean(s?.app);
  if (!app) return '';
  if (VISUAL_BUNDLES.has(s.bundleId) || VISUAL_APPS.test(app)) return 'app';
  if (BROWSER_APP.test(app) && VISUAL_TITLE.test(clean(s.window))) return 'title';
  if (seen?.miss) return 'miss';
  if (seen && 'lastWindow' in seen && seen.lastWindow !== windowKey(s)) return 'new';
  if (s.read === false || !Array.isArray(s.lines)) return '';
  if (s.emptyApp) return 'empty';
  const controls = s.lines.filter(l => CONTROL_LINE.test(l)).length;
  const big = !s.bounds || (Number(s.bounds.Width) >= 400 && Number(s.bounds.Height) >= 300);
  if (big && controls <= 2 && s.lines.length <= 8) return 'few';
  const w = Number(s.bounds?.Width), h = Number(s.bounds?.Height);
  if (w >= THIN_MIN_W && h >= THIN_MIN_H && controls <= THIN_MAX_CONTROLS) {
    const chars = s.lines.reduce((n, l) => n + String(l).length, 0);
    if (chars < (w * h) / THIN_AREA_PER_CHAR) return 'thin';
  }
  return '';
}

/**
 * The picture of the front window for the pilot's message: watch mode's kept picture when it is of the same window
 * and young (reuse), otherwise one taken now the way desktop_screenshot takes it (screenshot, at most `max` px, its
 * place NOT saved: rememberShot does that when the picture is used). Never while a confirmation dialog is open;
 * gives up after timeoutMs (then null: the message goes as text). mayReuse(): false when there is no kept picture to
 * compare (watch mode off): the front window isn't asked for it first. → look() → { base64, mimeType, width, height, at,
 * app, window, reused, mapping } | null.
 */
export function createSight({ screenshot, reuse = () => null, mayReuse = () => true, frontmost, dialogOpen = () => false, timeoutMs = 900, reuseMaxAgeMs = 1500, max = 1000, now = Date.now, log = () => {} } = {}) {
  return async function look() {
    try { if (dialogOpen()) return null; } catch { return null; }
    const t0 = now();
    const work = (async () => {
      const f = frontmost && mayReuse() ? await Promise.resolve().then(frontmost).catch(() => null) : null;
      if (dialogOpen()) return null;
      const kept = f ? await Promise.resolve().then(() => reuse(f, { maxAgeMs: reuseMaxAgeMs })).catch(() => null) : null;
      if (kept?.base64) return { ...kept, reused: true, at: kept.at || t0 };
      const shot = await screenshot({ max, remember: false });
      return shot?.base64 ? { ...shot, reused: false, at: shot.mapping?.at || now() } : null;
    })();
    let to;
    const r = await Promise.race([work.catch(err => { log(`sight: ${err?.message || err}`); return null; }), new Promise(res => { to = setTimeout(() => res(TIMEOUT), timeoutMs); })]);
    clearTimeout(to);
    if (r === TIMEOUT) { log(`sight: no picture within ${timeoutMs} ms`); return null; }
    if (!r || dialogOpen()) return null;
    return r;
  };
}

/** Where the pointer is, within limitMs (desktop.pointer()); null when slow or unknown. */
export async function pointerWithin(pointer, limitMs = 150) {
  if (!pointer) return null;
  let to;
  const r = await Promise.race([Promise.resolve().then(pointer).catch(() => null), new Promise(res => { to = setTimeout(() => res(null), limitMs); })]);
  clearTimeout(to);
  return r && Number.isFinite(r.x) ? r : null;
}

/** The pointer line for the screen block: [İmleç: Safari › "Oyunu Başlatın" düğmesinin üstünde]; '' when unknown. */
export function pointerLine(p) {
  if (!p || !Number.isFinite(p.x)) return '';
  const where = `(${Math.round(p.x)}, ${Math.round(p.y)})`;
  const app = clean(p.window?.app);
  const title = clip(p.window?.title, 50);
  const win = app ? `${app}${title && title !== app ? ` — "${title}"` : ''}` : '';
  const c = p.control;
  const name = clip(c?.name, 60) || (testWords(SECRET, `${c?.role || ''} ${c?.subrole || ''}`) ? '' : clip(c?.value, 40));
  const role = c ? roleName(c) : '';
  if (win && name) {
    return fence(T(`[İmleç ${where}: ${win} › "${name}" ${ROLE_TR[role] || 'öğesinin'} üstünde]`, `[Pointer ${where}: ${win} › over the "${name}" ${role}]`), 'pointer');
  }
  if (win) return fence(T(`[İmleç ${where}: ${win} penceresinin üstünde]`, `[Pointer ${where}: over ${win}]`), 'pointer');
  return T(`[İmleç ${where}: masaüstünde ya da boş bir yerde]`, `[Pointer ${where}: over the desktop or an empty spot]`);
}
const ROLE_TR = {
  button: 'düğmesinin', 'text field': 'yazı alanının', 'text area': 'yazı alanının', 'search field': 'arama alanının', 'password field': 'şifre alanının',
  link: 'bağlantısının', image: 'resminin', text: 'yazısının', tab: 'sekmesinin', checkbox: 'kutusunun', row: 'satırının', cell: 'hücresinin',
  'pop-up': 'menüsünün', 'menu button': 'menü düğmesinin', slider: 'sürgüsünün', toggle: 'anahtarının', switch: 'anahtarının', radio: 'seçeneğinin'
};

// The instance the server and the runner share (one process). Off with JEVIS_SCREEN=off or config screen.enabled
// false, and in a server a test started (any JEVIS_TEST_* setting): tests never read the real screen.
const underTest = () => Object.keys(process.env).some(k => k.startsWith('JEVIS_TEST_'));
let shared = null;
export function screenSense() {
  if (shared) return shared;
  shared = createScreenSense({
    frontmost: () => desktop.frontmost(),
    read: opts => desktop.read(opts),
    menuBar: app => desktop.menuBar(app),
    seeText: app => desktop.seeText({ app }),
    visible: () => desktop.visible?.(),
    dialogOpen: confirmOpen,
    enabled: () => process.env.JEVIS_SCREEN !== 'off' && !underTest() && config().screen?.enabled !== false,
    capture: f => captureLatest(f),
    clearCapture: clearLatest
  });
  return shared;
}
