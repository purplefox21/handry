// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Background mode ("Ben çalışırken arkada çalış"): a model's desktop step in an app that is NOT in front is done there,
// behind the user's own window: the app is not activated, the user's pointer and keyboard focus stay theirs, and a
// second, purple pointer (app/macos/Cursor.swift) shows where. This file keeps the setting, the scope ("is this call one
// that may work behind?") and what was learned about each app; the way itself is in hands/desktop.js (behind…) and in the
// helper (`jevis-ax behind`).
//
// The user's mouse is theirs while the mode is on (user, 2026-12-23: "2 fare modundayken benim faremi niye kullanıyor, o
// zaman 2. fare olmuş olmuyor ki"): no step moves it, whoever asked for it and whichever app is in front. In the front app
// the same quiet ways are used (the helper's --in-front); what only the real mouse can do (dragging, an app that ignores
// the second one) asks the user on a card first, once per app for ten minutes, and puts the pointer back afterwards.
//
// Setting: ~/.jevis/background.json { mode: "off" | "on" }, else config `background.mode`, else off. JEVIS_BACKGROUND=off|on
// for one run. Off: exactly the way it always was. On, but the call is the user's own (guard/direct.js), or no app is named,
// or the app is in front: done in front as always, only without the user's mouse.
//
// Memory: ~/.jevis/background-apps.json, bundle id → { version, at, click | keys | scroll: { ax: { works, none }, event:
// { works, none } } }. Counts only: no text, no window title. A new version of the app starts over.
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { HOME, config } from './config.js';
import { isDirect } from '../guard/direct.js';
import { readTurn } from './brake.js';
import { T } from './i18n.js';

export const BACKGROUND_MODES = ['off', 'on'];
const MODE_FILE = () => path.join(HOME, 'background.json');
const APPS_FILE = () => path.join(HOME, 'background-apps.json');
const norm = v => (BACKGROUND_MODES.includes(v) ? v : null);
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
function writeJson(file, value) {
  fs.mkdirSync(HOME, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

/** 'off' | 'on' (read on every use: the setting holds from the next step on) */
export const backgroundMode = () => norm(process.env.JEVIS_BACKGROUND) || norm(readJson(MODE_FILE())?.mode) || norm(config().background?.mode) || 'off';
/** Stores the mode → the mode that holds now (JEVIS_BACKGROUND wins over it). */
export function setBackgroundMode(mode) {
  if (!norm(mode)) throw new Error(T(`Bilinmeyen kip: ${mode} (off, on)`, `Unknown mode: ${mode} (off, on)`));
  writeJson(MODE_FILE(), { mode });
  return backgroundMode();
}

/** The line in each message for the pilot and the worker while the mode is on ('' otherwise): their sessions live on, so one
 * that began before the user turned it on would never hear of it and would work in the user's own window. */
export const backgroundLine = () => (backgroundMode() !== 'on' ? '' : T(
  '[Arkada çalış açık: kullanıcı kendi penceresinde çalışıyor, faresi onun: sen ikinci fareyle çalışırsın. Başka bir uygulamada iş yaparken her desktop_* çağrısında app adını ver; adım arkada yapılır, onun penceresi, faresi ve klavyesi alınmaz. Kullanıcı ekranda gördüğü pencereyi kastediyorsa ("şuna tıkla", "burada") app vermeden orada yap.]',
  '[Background mode is on: the user is working in their own window and their mouse is theirs: you work with a second one. When you work in another app, name app in every desktop_* call; the step is then done behind, without taking their window, pointer or keyboard. When the user means the window they are looking at ("click that", "here"), do it there without app.]'));

// ---------------------------------------------------------------------------------------------------------------
// Which calls may work behind: the desktop and browser tools a model called itself (core/tools.js › callTool). Tools
// that drive an app on their own (spotify_play, claude_start…), the fast path inside handry_do and replayed recipes keep
// the way they were built and tried with.

const scope = new AsyncLocalStorage(); // 'model' | 'today'
const BEHIND_TOOLS = /^(?:desktop_(?:click|click_at|type|key|scroll|drag|fill_secret|focus_window|open_app|screenshot|wait)|window_arrange|browser_\w+)$/;
/** Runs a tool the model called; inside asToday() it stays as today. */
export const modelCall = (name, fn) => (scope.getStore() !== 'today' && BEHIND_TOOLS.test(name) ? scope.run('model', fn) : fn());
/** Runs fn as if background mode were off. */
export const asToday = fn => scope.run('today', fn);
/** May the step running now work behind the front window? */
export const mayWorkBehind = () => scope.getStore() === 'model' && !isDirect() && backgroundMode() === 'on';

// ---------------------------------------------------------------------------------------------------------------
// The user's mouse

const LENT_MS = 10 * 60_000;
const lending = new AsyncLocalStorage();
const lent = new Map(); // app → until (this process only)
/** Must the step running now leave the user's pointer where it is? (every caller: the user's own words and handry_do too) */
export const mouseIsTheirs = () => backgroundMode() === 'on' && !lending.getStore();
/** Runs a step the user lent their mouse for. */
export const withLentMouse = fn => lending.run(true, fn);
export const mouseLent = (app, now = Date.now()) => (lent.get(String(app)) || 0) > now;
export const lendMouse = (app, now = Date.now()) => { lent.set(String(app), now + LENT_MS); };
export const takeMouseBack = () => lent.clear();

// ---------------------------------------------------------------------------------------------------------------
// What works in which app

const GIVE_UP = 3;      // a way that showed nothing this many times and never worked is not tried again
const KEEP_MS = 7 * 24 * 3600_000; // … until the app is updated, or a week has passed
export const KINDS = ['click', 'keys', 'scroll', 'clickFront', 'scrollFront']; // …Front: the app was in front

const entryOf = (all, id, version, now) => {
  const e = all[id];
  return e && e.version === version && now - (e.at || 0) < KEEP_MS ? e : { version, at: now };
};

/** What may be tried: { ax, event } (both false: the app has to be in front for this). */
export function waysFor(bundleId, version, kind, now = Date.now()) {
  const e = bundleId ? entryOf(readJson(APPS_FILE()) || {}, bundleId, version, now)[kind] : null;
  const open = w => !w || w.works > 0 || w.none < GIVE_UP;
  return { ax: open(e?.ax), event: open(e?.event) };
}

/** Remembers that a way worked, or showed nothing. way: 'ax' | 'event' */
export function noteWay(bundleId, version, kind, way, worked, now = Date.now()) {
  if (!bundleId || !KINDS.includes(kind) || !['ax', 'event'].includes(way)) return;
  try {
    const all = readJson(APPS_FILE()) || {};
    const e = entryOf(all, bundleId, version, now);
    const w = ((e[kind] ||= {})[way] ||= { works: 0, none: 0 });
    w[worked ? 'works' : 'none']++;
    all[bundleId] = e;
    writeJson(APPS_FILE(), all);
  } catch {} // the memory only saves a try
}

/** Everything remembered (the CLI's `background show`). */
export const knownApps = () => readJson(APPS_FILE()) || {};

// ---------------------------------------------------------------------------------------------------------------
// "The user went into the app I was working in behind them": the app worked on last, for a few minutes. While it is
// remembered and that app is in front, the next step is refused instead of quietly going the usual way (which would
// take the pointer out of the user's hand). A new turn of the user, or front: true, ends it.

const HOLD_MS = 3 * 60_000;
let held = null; // { pid, at, turn }
export const noteBehind = (pid, now = Date.now()) => { held = { pid: String(pid), at: now, turn: readTurn() }; };
export const forgetBehind = () => { held = null; };
export const workedBehind = (pid, now = Date.now()) => Boolean(held && held.pid === String(pid) && now - held.at < HOLD_MS && held.turn === readTurn());
