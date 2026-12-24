// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Ready before the sentence ends: while the user still speaks (voice mode's live words, push to talk, the wake word)
// or types in the bar, what the pilot's turn would wait for is prepared on this Mac, so the message goes out as soon
// as the sentence is over. No model hears of it and no words are kept: a sign says only how much may be prepared.
//   sign({ hot, picture })   at most about once a second while the words come (core/talk.js › prepare):
//     - always: the screen's names are read again (core/screen.js › refresh; its own rules hold);
//     - hot (typed, push to talk, the name, a conversation going; not the room's talk) and no confirmation dialog:
//       the pilot's process, what is under the pointer, and, when picture() says the turn would want it (the words point
//       at the screen, or the window is mostly a picture), the front window's picture.
//   take({ endedAt })        the sentence ended: what is held, each part checked before it is used:
//     - taken at most 1.5 s before the end of the sentence, and at most 3 s ago;
//     - the front window is still the same one (app, window, title, place and size: a moved window's pixels are
//       somewhere else), asked now; the picture's window was the same before and after it was taken;
//     - the pointer hasn't moved.
//   Anything else is dropped and taken now, as without preparing. A picture still being taken is waited for, never
//   longer than one taken now. Held 3 s at most, in memory only.
// Setting voice.prepare (handry.config.json, on by default); JEVIS_PREPARE=off / on for one run.
import { config } from './config.js';

/** Preparing on? voice.prepare (default true); JEVIS_PREPARE=off / on for one run. */
export function prepareEnabled() {
  const env = String(process.env.JEVIS_PREPARE || '').toLowerCase();
  if (env === 'off' || env === '0' || env === 'false') return false;
  if (env === 'on' || env === '1' || env === 'true') return true;
  return config().voice?.prepare !== false;
}

/**
 * What became of the preparation, for the latency and routing records (codes only): none (no sign came), ready (the
 * turn wanted no picture), used (the picture was there), joined (it was still being taken), nopic (one was wanted, none
 * was prepared), old, window (another window in front), unsure (the front window couldn't be asked), failed, late.
 */
export const PREP_CODES = ['none', 'ready', 'used', 'joined', 'nopic', 'old', 'window', 'unsure', 'failed', 'late'];

export const BEFORE_END_MS = 1500; // how long before the end of the sentence a prepared thing may have been taken
export const HOLD_MS = 3000;       // … and how old it may be at all
const PICTURE_GAP_MS = 900;        // the user goes on talking: a new picture at most this often
const NAMES_GAP_MS = 2000;         // forced reads of the names (the room's talk: half as often)
const FAILED_MS = 60000;           // no picture came (no Screen Recording permission, say): none is prepared for a while
const CHECK_MS = 200;              // the front window and the pointer, asked when the sentence ended
const PICTURE_WAIT_MS = 900;       // a picture still being taken: what one taken now would get (createSight's limit)

const LATE = Symbol('late');
const within = (p, ms, other = null) => {
  let to;
  return Promise.race([Promise.resolve(p).catch(() => other), new Promise(r => { to = setTimeout(() => r(other), ms); })]).finally(() => clearTimeout(to));
};
const ask = fn => Promise.resolve().then(fn).catch(() => null);
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();

const OWN_BUNDLE = 'studio.purpfox.foxie';
/** The front window as one key; '' when unknown, without a window, or Handry's own (what is behind it isn't known). */
export function frontKey(f) {
  if (!f?.app || !f.windowId || f.bundleId === OWN_BUNDLE) return '';
  const b = f.bounds || {};
  return [f.pid || f.bundleId || f.app, f.windowId, clean(f.window), b.X, b.Y, b.Width, b.Height].join('|');
}

/**
 * refresh({ minGapMs, addressed }) reads the screen's names; front() → { app, bundleId, pid, window, windowId, bounds };
 * cursor() → { x, y }; pointer() → core/screen.js › pointerLine's input; picture() → the front window's picture (as
 * createSight's) or null; warm(): the pilot's process. now: the clock (tests use a fake one).
 */
export function createPrepare({ refresh = () => {}, front, cursor = null, pointer = null, picture = null, warm = () => {}, dialogOpen = () => false, enabled = prepareEnabled, now = Date.now } = {}) {
  let signAt = -Infinity;  // the last hot sign
  let pic = null;          // { startedAt, key, at, picture, done, promise }
  let point = null;        // { key, at, value }
  let pointing = false;
  let failedAt = -Infinity; // when a picture last didn't come
  let hold = null;
  const stats = { signs: 0, hot: 0, pictures: 0, pointers: 0 };

  const drop = () => { clearTimeout(hold); if (!pic || pic.done) pic = null; point = null; };
  const keep = () => { clearTimeout(hold); hold = setTimeout(drop, HOLD_MS + 500); hold.unref?.(); };

  /** One picture, with the front window asked before and after it. */
  function takePicture() {
    const p = { startedAt: now(), key: '', at: 0, picture: null, done: false };
    stats.pictures++;
    p.promise = (async () => {
      const before = await ask(front);
      p.key = frontKey(before);
      if (!p.key || dialogOpen()) return;
      const got = await ask(picture);
      if (dialogOpen()) return;
      if (!got?.base64) { failedAt = now(); return; }
      const m = got.mapping || {};
      const other = (m.windowId && m.windowId !== before.windowId) || (m.pid && before.pid && m.pid !== before.pid);
      if (other || frontKey(await ask(front)) !== p.key) return;
      p.at = got.at ? Math.min(got.at, now()) : now();
      p.picture = got;
    })().catch(() => {}).finally(() => { p.done = true; if (pic === p) keep(); });
    pic = p;
  }

  async function takePointer() {
    if (pointing) return;
    pointing = true;
    stats.pointers++;
    try {
      const [f, value] = await Promise.all([ask(front), ask(pointer)]);
      const key = frontKey(f);
      point = key && Number.isFinite(value?.x) ? { key, at: now(), value } : null;
      keep();
    } finally { pointing = false; }
  }

  function sign({ hot = false, picture: wanted = () => false } = {}) {
    if (!enabled()) return { on: false };
    stats.signs++;
    try { refresh({ minGapMs: hot ? NAMES_GAP_MS : 2 * NAMES_GAP_MS, addressed: hot }); } catch {}
    if (!hot || dialogOpen()) return { on: true, hot };
    stats.hot++;
    signAt = now();
    try { warm(); } catch {}
    if (pointer) takePointer().catch(() => {});
    let want = false;
    try { want = Boolean(picture && wanted()); } catch {}
    // (one at a time; the newest one counts, the one before is given up)
    if (want && now() - failedAt >= FAILED_MS && !(pic && (!pic.done || now() - pic.startedAt < PICTURE_GAP_MS))) takePicture();
    return { on: true, hot, picture: want };
  }

  /** The sentence ended. null when nothing was prepared for it. */
  function take({ endedAt = null } = {}) {
    const t = now();
    if (!enabled() || t - signAt > HOLD_MS) return null;
    // (a phrase end the app didn't give, or one that makes no sense: now)
    const end = Number(endedAt) > 0 && endedAt <= t && t - endedAt <= HOLD_MS ? Number(endedAt) : t;
    const old = at => end - at > BEFORE_END_MS || now() - at > HOLD_MS;
    const p = pic;
    const q = point;
    signAt = -Infinity;
    pic = null;
    point = null;
    clearTimeout(hold);
    const frontP = within(ask(front), CHECK_MS);
    const keyP = frontP.then(frontKey);
    const cursorP = q && cursor ? within(ask(cursor), CHECK_MS) : Promise.resolve(null);
    const held = {
      /** 'ready' until a picture is asked for; then what became of it. */
      how: 'ready',
      /** The window in front now ({ app, bundleId, window… }), null when unknown or Handry's own. */
      front: () => frontP.then(f => (frontKey(f) ? f : null)),
      /** What is under the pointer: the prepared answer when it still holds, else fresh(), asked beside the check. */
      async pointer(fresh) {
        const asked = ask(fresh);
        if (!q || old(q.at)) return asked;
        const good = Promise.all([keyP, cursorP]).then(([key, c]) => key === q.key && c && Math.abs(c.x - q.value.x) <= 3 && Math.abs(c.y - q.value.y) <= 3);
        return Promise.race([asked.then(r => r || good.then(ok => (ok ? q.value : null))), good.then(ok => (ok ? q.value : asked))]);
      },
      /** The front window's picture: the prepared one when it still holds, else fresh(). */
      async picture(fresh) {
        const now_ = how => { held.how = how; return fresh(); };
        if (!p) return now_('nopic');
        if (p.done && !p.picture) return now_('failed');
        if (p.done && old(p.at)) return now_('old');
        const key = await keyP;
        if (!key) return now_('unsure');
        if (p.key && p.key !== key) return now_('window');
        const joined = !p.done;
        if (joined && await within(p.promise, PICTURE_WAIT_MS, LATE) === LATE) { held.how = 'late'; return null; }
        if (dialogOpen()) { held.how = 'failed'; return null; }
        if (!p.picture) return now_('failed');
        if (p.key !== key) return now_('window');
        if (old(p.at)) return now_('old');
        held.how = joined ? 'joined' : 'used';
        return p.picture;
      }
    };
    return held;
  }

  return { sign, take, drop, stats, get enabled() { return enabled(); } };
}
