// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Ben dur diyene kadar devam et" ("keep going until I say stop"): one plain command (a scroll, a
// direction, an arrow key, the volume…) done again on a beat, in the server process, until it is stopped. One loop
// at a time. It stops on "dur" / "sus" / "yeter" / "stop" however it was heard (core/talk.js), on a new command,
// on the emergency stop, when the user touches the real mouse or keyboard (core/yield.js), when a beat fails, when the app in
// front changes, after 5 minutes or after 500 beats.
// Each beat runs the remembered step through the same tools (core/router.js runRoute).
import { isStopped } from '../guard/stop.js';
import { T } from './i18n.js';
import { setActivity } from './activity.js';
import { touchedSince } from './yield.js';

/** The line a started loop answers with (the bar shows it whole). */
export const startLine = () => T('Başladım; durdurmak için "dur" de.', 'Started; say "stop" to stop.');
/** What is said aloud instead: no "dur" in it, so the user's own "dur" over it isn't taken for Handry's echo. */
export const startSpoken = () => T('Başladım.', 'Started.');

export const MAX_BEATS = 500;
export const MAX_MS = 5 * 60 * 1000;
// Handry's own windows (the bar, the dialog) in front for a moment don't count as another app
const OWN_APP = /^studio\.purpfox\./;

const realClock = { now: () => Date.now(), setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, clearTimeout: t => clearTimeout(t) };
let clock = realClock;
/** Tests: { now, setTimeout, clearTimeout } instead of the real ones; null puts the real ones back. */
export function useLoopClock(c) { clock = c ? { ...realClock, ...c } : realClock; }

let current = null;
let seq = 0;
const listeners = new Set();
/** fn({ type: 'start' | 'end', id, label, beats, reason, message?, quiet? }); returns the unsubscribe. */
export function onLoop(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = ev => { for (const fn of listeners) { try { fn(ev); } catch {} } };

const info = me => ({ id: me.id, label: me.label, everyMs: me.everyMs, beats: me.beats, seconds: Math.round((clock.now() - me.startedAt) / 1000) });

/** The running loop ({ id, label, everyMs, beats, seconds }) or null. */
export function looping() { return current ? info(current) : null; }

function end(me, reason, { message = '', quiet = false } = {}) {
  if (current !== me) return null;
  current = null;
  if (me.timer) clock.clearTimeout(me.timer);
  me.timer = null;
  const out = { ...info(me), reason, ...(message ? { message } : {}) };
  // the beats wrote "tool": the island at the notch gets the loop's end
  setActivity(reason === 'failed' ? 'error' : reason === 'stop_flag' ? 'idle' : 'done');
  emit({ type: 'end', ...out, quiet });
  return out;
}

/**
 * Starts a loop (a running one is stopped first). run: () => Promise<{ text } | null> does one beat (no text or a
 * throw: the beat failed); front: () => Promise<{ bundleId, app }> the app in front (each beat compares it with the
 * first one); stopped: () => bool the emergency stop. The first beat runs after delayMs (0: at once); beats: the ones
 * already done (the caller ran the first itself); app: the bundle id in front when it did.
 */
export function startLoop({ run, everyMs = 600, delayMs = 0, beats = 0, app = undefined, front = null, stopped = isStopped, label = '', maxBeats = MAX_BEATS, maxMs = MAX_MS }) {
  if (current) stopLoop('replaced', { quiet: true });
  const me = { id: `l${++seq}`, label, everyMs: Math.max(100, everyMs), beats, startedAt: clock.now(), app: app && !OWN_APP.test(app) ? app : undefined, timer: null };
  current = me;
  const beat = async () => {
    me.timer = null;
    if (current !== me) return;
    if (stopped()) return end(me, 'stop_flag');
    if (touchedSince(me.startedAt)) return end(me, 'user_took_over');
    if (me.beats >= maxBeats) return end(me, 'max_beats');
    if (clock.now() - me.startedAt >= maxMs) return end(me, 'max_time');
    if (front) {
      const f = await Promise.resolve().then(front).catch(() => null);
      if (current !== me) return;
      const id = String(f?.bundleId || f?.app || '');
      if (id && !OWN_APP.test(id)) {
        if (me.app === undefined) me.app = id;
        else if (id !== me.app) return end(me, 'front_changed', { message: String(f?.app || id) });
      }
    }
    let out;
    try { out = await run(); } catch (err) { return end(me, err?.code === 'USER_TOOK_OVER' || touchedSince(me.startedAt) ? 'user_took_over' : 'failed', { message: String(err?.message || err).split('\n')[0] }); }
    if (current !== me) return;
    if (!out?.text) return end(me, touchedSince(me.startedAt) ? 'user_took_over' : 'failed', { message: out?.note || '' });
    me.beats++;
    if (me.beats >= maxBeats) return end(me, 'max_beats');
    me.timer = clock.setTimeout(beat, me.everyMs);
  };
  me.timer = clock.setTimeout(beat, Math.max(0, delayMs));
  emit({ type: 'start', ...info(me) });
  return info(me);
}

/** Stops the running loop: { id, label, beats, reason } or null when none ran. quiet: the caller tells the user itself. */
export function stopLoop(reason = 'stopped', { quiet = false } = {}) {
  return current ? end(current, reason, { quiet }) : null;
}
