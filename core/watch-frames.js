// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The watcher's fast mode, the part without a screen or a model (core/watcher.js runs it): which pictures of the stream
// (hands/desktop.js › openFrames, ~6 a second) the eye gets, and when.
//   - every picture since the last look is kept (at most 8 s, the last 3 s always), also while a look is running;
//   - a look is due when one of them differs enough from the last picture the eye saw (grey cells: noise, a caret or a
//     small clock is not enough), at most 0.6 s later: it never waits for the picture to come to rest;
//   - it gets at most 4 pictures, oldest first: just before the change, the most different one, the newest, and the one
//     least like those (in looks and in time), so a moment that came and went is among them. No picture goes twice;
//   - looks that keep finding nothing in a never-still picture come further apart (up to 5 s; the pictures of the gap
//     are still chosen from, so a moment isn't lost, only told later); an event, a new state or a clearly bigger change
//     brings the speed back.
const CELL = 10; // grey levels a cell must move by to count (as desktop_wait change)
const FEW = 3; // fewer cells than this…
const STRONG = 48; // …count only when one of them moved this much
const KEEP_MS = 3000;
const UNSEEN_MS = 8000;

export const FAST = { collectMs: 600, restMs: 300, maxPictures: 4, slowAfter: 3, slowBy: 1.6, bigger: 1.6 };

/** How two pictures differ → { cells: how many moved, max: the most a cell moved, sum }. Another size: everything. */
export function cellChange(a, b) {
  if (!a || !b || a.length !== b.length) { const n = (b || a)?.length || 1; return { cells: n, max: 255, sum: n * 30, resized: true }; }
  let cells = 0, max = 0, sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d >= CELL) cells++;
    if (d > max) max = d;
    if (d > 4) sum += d - 4;
  }
  return { cells, max, sum };
}
export const matters = c => c.cells >= FEW || c.max >= STRONG;

/** The box around what differs, as fractions, with a cell of margin: [x, y, w, h] or null. */
export function changedBox(a, b) {
  if (!a?.grey || !b?.grey || a.grey.length !== b.grey.length || a.gw !== b.gw) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  b.grey.forEach((v, i) => {
    if (Math.abs(v - a.grey[i]) < CELL) return;
    const x = i % b.gw, y = Math.floor(i / b.gw);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  });
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(b.gw, x1 + 2); y1 = Math.min(b.gh, y1 + 2);
  return [x0 / b.gw, y0 / b.gh, (x1 - x0) / b.gw, (y1 - y0) / b.gh];
}

/** Up to `most` of the unseen pictures that tell what happened, oldest first. seen: the last picture the eye had. */
export function pickFrames(fresh, seen, { most = FAST.maxPictures, first = null, peak = null } = {}) {
  if (fresh.length <= 1) return [...fresh];
  const newest = fresh.at(-1);
  const chosen = [newest];
  const add = f => { if (f && !chosen.includes(f) && chosen.length < most) chosen.push(f); };
  add(peak);
  // just before the change (when the eye hasn't had that one)
  if (first) add(fresh[fresh.indexOf(first) - 1]);
  const span = Math.max(1, newest.at - fresh[0].at);
  const pairs = new Map();
  const diff = (a, b) => { const k = a.n < b.n ? `${a.n}-${b.n}` : `${b.n}-${a.n}`; if (!pairs.has(k)) pairs.set(k, cellChange(a.grey, b.grey)); return pairs.get(k); };
  while (chosen.length < most) {
    const rest = fresh.filter(f => !chosen.includes(f)).map(f => ({
      f,
      sum: Math.min(...chosen.map(c => diff(f, c).sum), seen ? cellChange(seen.grey, f.grey).sum : Infinity),
      real: chosen.every(c => matters(diff(f, c))),
      far: Math.min(...chosen.map(c => Math.abs(c.at - f.at))) / span
    })).filter(x => x.real); // the same picture again tells nothing
    if (!rest.length) break;
    const top = Math.max(1, ...rest.map(x => x.sum));
    rest.sort((a, b) => (b.sum / top + b.far) - (a.sum / top + a.far));
    chosen.push(rest[0].f);
  }
  return chosen.sort((a, b) => a.n - b.n);
}

/**
 * The kept pictures and the decision to look. push(frame) as they come; plan(now) → null (not yet) or { why: 'first' |
 * 'changed' | 'heartbeat', frames, peak, seen, box? }; looked(plan, { at }) when the look starts (its pictures are not given again),
 * lost(plan) when it failed (they may be), told(nothing, plan) with the look's outcome.
 */
export function createPacer({ minGapMs = 1200, maxGapMs = 5000, everyMs = 20000, collectMs = FAST.collectMs, restMs = FAST.restMs, maxPictures = FAST.maxPictures, closeUp = () => false } = {}) {
  let frames = [];
  let seen = null; // the newest picture the eye had
  let given = []; // the grey cells of the last few given ones (no pictures)
  let lastLook = -Infinity;
  let lastBeat = -Infinity;
  let none = 0; // looks in a row that found nothing
  let usual = 0; // how big the change was in them
  const gap = () => (none < FAST.slowAfter ? minGapMs : Math.min(maxGapMs, minGapMs * FAST.slowBy ** (none - FAST.slowAfter + 1)));
  const fresh = () => frames.filter(f => !seen || f.n > seen.n);
  // a small thing that only goes back and forth between pictures the eye already had (a blinking caret)
  const known = (f, c) => c.cells <= FEW && given.some(g => !matters(cellChange(g, f.grey)));
  return {
    get gap() { return gap(); },
    get kept() { return frames.length; },
    push(f) {
      const grey = f.grey || Buffer.from(f.cells || '', 'hex');
      const { cells, ...rest } = f;
      frames.push({ ...rest, grey });
      frames = frames.filter(x => f.at - x.at <= (seen && x.n <= seen.n ? KEEP_MS : UNSEEN_MS) || x.n === f.n);
    },
    /** A new stream numbers its pictures from 1 again. */
    restart() { frames = []; if (seen) seen = { ...seen, n: 0 }; },
    plan(now) {
      const list = fresh();
      if (!list.length) {
        if (now - Math.max(lastLook, lastBeat) >= everyMs && seen) { lastBeat = now; return { why: 'heartbeat', frames: [] }; } // the same picture still: nothing to ask
        return null;
      }
      if (!seen) return { why: 'first', frames: [list.at(-1)], peak: list.at(-1), seen: null };
      let first = null, peak = null, top = -1, resized = false;
      for (const f of list) {
        const c = cellChange(seen.grey, f.grey);
        if (!matters(c) || known(f, c)) continue;
        first ||= f;
        if (c.sum > top) { top = c.sum; peak = f; resized = Boolean(c.resized); }
      }
      if (!first) return now - lastLook >= everyMs ? { why: 'heartbeat', frames: [list.at(-1)], peak: list.at(-1), seen } : null;
      const wait = none >= FAST.slowAfter && top > usual * FAST.bigger ? minGapMs : gap();
      if (now - lastLook < wait) return null;
      if (now - first.at < collectMs && now - list.at(-1).at < restMs) return null;
      // a small place changed: a larger picture of it takes one picture's room (closeUp says whether it would show more)
      const box = changedBox(seen, peak);
      const near = Boolean(box && box[2] * box[3] <= 0.35 && closeUp(box, peak));
      return { why: 'changed', frames: pickFrames(list, seen, { most: near ? maxPictures - 1 : maxPictures, first, peak }), peak, seen, change: resized ? 0 : top, box: near ? box : null };
    },
    looked(plan, { at }) {
      lastLook = at;
      plan.before = seen;
      seen = plan.frames.at(-1);
      given = [...given, ...plan.frames.map(f => f.grey)].slice(-8);
    },
    lost(plan) { if (plan.before) seen = plan.before; else seen = null; },
    told(nothing, plan) {
      if (!nothing) { none = 0; usual = 0; return; }
      if (plan.why !== 'changed') return;
      usual = none ? usual * 0.6 + (plan.change || 0) * 0.4 : plan.change || 0;
      none++;
    }
  };
}
