// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Ben dokununca dur" / "Stop when I touch it": while Handry (a model's job, a loop, a typed text) is really using the
// mouse or the keyboard and the user touches the real mouse or keyboard, Handry stops at once and says so, instead of
// fighting the user. This is not the emergency stop: nothing is blocked afterwards.
//
// Three files in the Handry folder (~/.jevis), each with one writer:
//   input.json   { at, until, kind }   Node (hands/desktop.js): Handry is using input until `until`, plus a short gap
//                                      so the time between a job's tool calls is watched too. The app (app/macos/Touch.swift)
//                                      listens to the real mouse and keyboard ONLY while this is fresh.
//   yield.json   { at, kind }          the app: the user touched the mouse or the keyboard at `at` (ms); kind is
//                                      "mouse" or "key". Never what was typed, which key, or where.
//   yield-ack.json { at }              Node: the touch at `at` was told to a model (its note or its refusal went out).
// The helper (hands/ax-helper/main.swift) reads yield.json like the STOP file and stops typing, dragging and gliding
// midway ({ code: "STOPPED", reason: "user" }); hands/desktop.js turns that into the tool error below. The next input
// tool call of a model (core/tools.js › callTool) waits until the user has been still for STILL_MS (at most MAX_WAIT_MS),
// then runs with a note; when the user keeps going the call returns without acting. The user's own direct commands
// (guard/direct.js) are never held back, and reading, looking and screenshots never wait. A loop ends on a touch.
// Setting: config `yield.enabled` (default true), ~/.jevis/yield-setting.json { enabled } (the menu item), JEVIS_YIELD=off.
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { HOME, config } from './config.js';
import { JevisError } from './errors.js';
import { T } from './i18n.js';
import { isDirect } from '../guard/direct.js';

export const STILL_MS = 1500;        // the user must have been still this long before a model goes on
export const MAX_WAIT_MS = 10000;    // … and Handry waits at most this long for it
export const WATCH_GAP_MS = 6000;    // the app keeps listening this long after Handry's last input (between a job's tool calls)
export const STALE_MS = 180000;      // a touch older than this is not news to a job any more

const file = name => path.join(HOME, name);
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf-8')); } catch { return null; } };
function writeJson(f, value) {
  try {
    fs.mkdirSync(HOME, { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value));
    fs.renameSync(tmp, f);
  } catch {}
}

const realClock = { now: () => Date.now(), sleep: ms => new Promise(r => setTimeout(r, ms)) };
let clock = realClock;
/** Tests: { now, sleep } instead of the real ones; null puts the real ones back. */
export function useYieldClock(c) { clock = c ? { ...realClock, ...c } : realClock; }

/** Is the feature on? JEVIS_YIELD=off wins, then the menu's file, then config `yield.enabled`. */
export function enabled(env = process.env) {
  if (String(env.JEVIS_YIELD || '').toLowerCase() === 'off') return false;
  if (String(env.JEVIS_YIELD || '').toLowerCase() === 'on') return true;
  const menu = readJson(file('yield-setting.json'));
  if (menu && typeof menu.enabled === 'boolean') return menu.enabled;
  const cfg = config().yield;
  return !(cfg && typeof cfg === 'object' && cfg.enabled === false);
}

/** What a helper command does with input: 'mouse' | 'key' | 'press' (an accessibility press: no event, but it can take the focus) | null (reads). */
export function inputKind(helperCommand) {
  switch (helperCommand) {
    case 'click': case 'glide': case 'scroll': case 'drag': return 'mouse';
    case 'key': case 'type': case 'setvalue': return 'key';
    case 'press': case 'pressat': case 'activate': case 'raise': case 'focus': return 'press';
    default: return null;
  }
}

/** The app is asked to listen: Handry uses (or is about to use) input for `ms` more, `kind`: "mouse" | "key" | "wait". */
export function signalInput(kind, ms = 0) {
  if (!enabled()) return;
  const at = clock.now();
  writeJson(file('input.json'), { at, until: at + Math.max(0, ms) + WATCH_GAP_MS, kind });
}

/** The user's last touch ({ at, kind }) or null. */
export function lastTouch() {
  const t = readJson(file('yield.json'));
  return t && Number.isFinite(Number(t.at)) ? { at: Number(t.at), kind: t.kind === 'key' ? 'key' : 'mouse' } : null;
}

/** Did the user touch after `since` (ms)? */
export function touchedSince(since) {
  if (!enabled()) return false;
  const t = lastTouch();
  return Boolean(t && t.at >= since);
}

const lastAck = () => Number(readJson(file('yield-ack.json'))?.at) || 0;
/** Marks the touch at `at` as told. */
export function acknowledge(at) { writeJson(file('yield-ack.json'), { at }); }

/** A touch no model has been told about yet (and not too old): { at, kind } or null. */
export function pending() {
  if (!enabled()) return null;
  const t = lastTouch();
  if (!t || t.at <= lastAck() || clock.now() - t.at > STALE_MS) return null;
  return t;
}

const what = kind => (kind === 'key' ? T('klavyeyi', 'the keyboard') : T('fareyi', 'the mouse'));

/** The tool error for a helper that was ended by the user's touch (hands/desktop.js › helperError). */
export function tookOverError(out = {}) {
  const typed = out.typed !== undefined ? T(` ${out.total} karakterin ${out.typed}'i yazılmıştı.`, ` ${out.typed} of ${out.total} characters had been typed.`) : '';
  const t = lastTouch();
  return new JevisError('USER_TOOK_OVER', T(
    `Kullanıcı ${what(t?.kind)} kullandı, o yüzden durdum.${typed} Basılı tuş ve fare bırakıldı. Devam etmeden önce ekrana yeniden bak (desktop_read); yarım kalan şeyi sorgusuz sualsiz sürdürme.`,
    `The user used ${what(t?.kind)}, so I stopped.${typed} Held keys and the mouse button were let go. Look at the screen again (desktop_read) before going on; don't just carry on with what was left half done.`), { reason: 'user' });
}

/** The note a model gets on the call that went ahead after the user touched something. */
const noteText = kind => T(
  `Kullanıcı ${what(kind)} kullandı; devam etmeden önce ekrana yeniden bak (bir şey değişmiş olabilir).`,
  `The user used ${what(kind)}; look at the screen again before going on (something may have changed).`);

/** The refusal when the user keeps going past MAX_WAIT_MS. */
const busyError = kind => new JevisError('USER_BUSY', T(
  `Kullanıcı ${what(kind)} kullanmaya devam ediyor; hiçbir şey yapmadım. Dur ve kullanıcıya kısaca söyle (ör. "sen kullanırken durdum, hazır olunca devam edeyim mi?"); kendiliğinden yeniden deneme.`,
  `The user keeps using ${what(kind)}; I did nothing. Stop and tell the user briefly (e.g. "I stopped while you were using it; shall I go on when you're ready?"); don't retry on your own.`), { reason: 'user' });

/** The tools that put input in the Mac or can take the focus (a press steals it): these wait for a still user. */
export const INPUT_TOOLS = new Set(['desktop_click', 'desktop_click_at', 'desktop_type', 'desktop_key', 'desktop_scroll', 'desktop_drag', 'desktop_fill_secret',
  'desktop_focus_window', 'desktop_space', 'desktop_open_app', 'window_arrange']);

const nested = new AsyncLocalStorage();
/** Runs fn as part of a tool that already waited (a tool run inside a tool does not wait again). */
export const inside = fn => nested.run(true, fn);

/**
 * Before a model's input tool: when the user touched something since the last time a model was told, wait until
 * they have been still for STILL_MS (at most MAX_WAIT_MS), then go ahead with the returned note; past that, throw
 * USER_BUSY and the tool does nothing. Returns null when there is nothing to wait for. `stopped`: the emergency stop.
 * `behind`: would this call work behind the user's window (core/background.js)? Then nobody's hands meet: no waiting.
 */
export async function beforeTool(name, { stopped = () => false, behind = async () => false } = {}) {
  if (!INPUT_TOOLS.has(name) || nested.getStore() || isDirect() || !enabled()) return null;
  const first = pending();
  if (!first || await behind()) return null;
  const started = clock.now();
  signalInput('wait', MAX_WAIT_MS); // the app listens while we wait: it must see the user go on
  for (;;) {
    const t = lastTouch() || first;
    if (clock.now() - t.at >= STILL_MS) { acknowledge(t.at); return { note: noteText(t.kind), waitedMs: clock.now() - started }; }
    if (clock.now() - started >= MAX_WAIT_MS || stopped()) throw busyError(t.kind);
    await clock.sleep(100);
  }
}

/**
 * What the doctor says: { on, detail }. The app writes `yield-status.json` (app/macos/Touch.swift); without Accessibility
 * (or with the setting off) the feature is quietly off. `keys`: a key press can be seen when Input Monitoring is granted
 * too; the app only checks, it never asks.
 */
export function doctorStatus() {
  if (!enabled()) return { on: false, detail: T('kapalı (ayar: Ben dokununca dur)', 'off (setting: Stop when I touch it)') };
  const st = readJson(file('yield-status.json'));
  if (!st) return { on: false, detail: T('uygulama açılınca izler (durum dosyası henüz yok)', "watches once the app is open (no status file yet)") };
  if (st.state === 'on') {
    return { on: true, detail: st.listen === false
      ? T('açık: Handry girdi kullanırken fare ve klavyene bakar (Girdi İzleme izni yok: bazı Mac\'lerde klavyeyi görmeyebilir)', 'on: while Handry uses input it watches your mouse and keyboard (no Input Monitoring: on some Macs your keys may not be seen)')
      : T('açık: Handry girdi kullanırken fare ve klavyene bakar', 'on: while Handry uses input it watches your mouse and keyboard') };
  }
  if (st.reason === 'accessibility') return { on: false, detail: T('kapalı: uygulamada Erişilebilirlik izni yok', 'off: the app has no Accessibility permission') };
  return { on: false, detail: T('kapalı', 'off') };
}

export { noteText as _noteText };
