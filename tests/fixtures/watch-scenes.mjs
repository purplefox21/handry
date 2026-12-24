// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Made-up windows for the watcher (tests/watcher-fast-e2e.mjs, experiments/watch/sim.mjs): what the picture's grey cells
// are at a moment, with short moments whose times are known, and a stand-in desktop that shows them to both ways of
// watching: hands/desktop.js's real waitForChange through a fake `sig` (saver) and a picture stream (fast).
import { cellChange } from '../../core/watch-frames.js';

export const GW = 32, GH = 18;
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** `rounds` moments of momentMs, `every` ms apart on average (± jitter), the first after `first` ms. */
export function moments({ rounds = 15, momentMs = 1500, every = 8000, jitter = 2000, first = 6000, seed = 1 } = {}) {
  const r = rng(seed);
  return Array.from({ length: rounds }, (_, i) => { const from = Math.round(first + i * every + (r() - 0.5) * 2 * jitter); return { i, from, to: from + momentMs }; });
}

// a filled box; an edge inside a cell covers part of it, as an averaged picture has it
const cover = (a, b, i) => Math.max(0, Math.min(b, i + 1) - Math.max(a, i));
const box = (g, x, y, w, h, v) => {
  for (let j = Math.max(0, Math.floor(y)); j < Math.min(GH, y + h); j++) for (let i = Math.max(0, Math.floor(x)); i < Math.min(GW, x + w); i++) {
    const k = cover(x, x + w, i) * cover(y, y + h, j);
    g[j * GW + i] = Math.round(g[j * GW + i] * (1 - k) + v * k);
  }
};
/** The scenes: kind → (t ms, is a moment on) → GW×GH grey cells. */
export const SCENES = {
  // two people at a webcam who never sit quite still; hands come up for the moment
  webcam(t, on, r) {
    const g = new Uint8Array(GW * GH).fill(150);
    const a = Math.sin(t / 500) * 1.2 + Math.sin(t / 1700), b = Math.cos(t / 420) * 1.2;
    box(g, 6 + a, 4, 6, 7, 90); box(g, 20 + b, 4, 6, 7, 110); box(g, 4 + a, 11, 10, 7, 60); box(g, 18 + b, 11, 10, 7, 75);
    if (on) { box(g, 12 + a, 9, 3, 3, 205); box(g, 16 + b, 9, 3, 3, 200); }
    for (let i = 0; i < g.length; i++) g[i] = Math.max(0, Math.min(255, g[i] + Math.round((r() - 0.5) * 8)));
    return g;
  },
  // a chat that stands still, a clock's digit once a second; a short message shows for the moment
  message(t, on) {
    const g = new Uint8Array(GW * GH).fill(245);
    box(g, 0, 0, 7, GH, 225); box(g, 9, 3, 12, 1, 190); box(g, 14, 6, 14, 1, 185);
    g[GW - 2] = 230 - (Math.floor(t / 1000) % 10) * 2;
    if (on) box(g, 9, 14, 8, 1, 200);
    return g;
  },
  // a match on TV: everything moves, the camera cuts every few seconds; the goal banner is up for the moment
  video(t, on, r) {
    const cut = Math.floor(t / 3100), g = new Uint8Array(GW * GH);
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) g[j * GW + i] = Math.max(0, Math.min(255, 110 + 45 * Math.sin(i / 5 + cut * 2.3 + t / 900) + 25 * Math.cos(j / 3 + cut * 1.7) + (r() - 0.5) * 10));
    if (on) box(g, 10, 13, 12, 2, 250);
    return g;
  },
  // nothing but a small clock and a caret (their cells hardly change); clock: a larger one
  still: t => quiet(t, 1),
  clock: t => quiet(t, 4)
};
function quiet(t, k) {
  const g = new Uint8Array(GW * GH).fill(240);
  box(g, 2, 2, 12, 2, 180);
  for (let i = 0; i < (k > 1 ? 2 : 1); i++) g[GW - 2 - i] = 230 - ((Math.floor(t / 1000) * (i ? 3 : 7)) % 10) * k;
  if (Math.floor(t / 530) % 2) g[5 * GW + 5] = 236;
  return g;
}
const hex = g => Buffer.from(g).toString('hex');

/**
 * A stand-in desktop showing one scene. time: virtualTime(); at(t) → the moment on then, or null. sigMs / frameMs: how
 * long a look at the window takes in the helper; captureMs: the saver's one frame (screencapture + sips).
 */
export function sceneDesktop({ hands, time, kind, rounds = [], seed = 5, frameMs = 90, captureMs = 350, sigMs = 60, everyMs = 0 }) {
  const r = rng(seed);
  const at = t => rounds.find(m => t - time.start >= m.from && t - time.start < m.to) || null;
  const cells = t => SCENES[kind](t - time.start, Boolean(at(t)), r);
  const sleep = ms => new Promise(res => setTimeout(res, ms));
  const picture = t => ({ base64: Buffer.from(JSON.stringify({ t, round: at(t)?.i ?? null })).toString('base64'), mimeType: 'image/jpeg' });
  const bounds = { X: 0, Y: 0, Width: 1280, Height: 720 };
  const win = { windowId: 77, app: 'Photo Booth', window: 'Photo Booth', bounds, onScreen: true };
  const stats = { streams: 0, sent: 0, pictures: 0 };
  hands.useFakeHelper(async args => {
    if (args[0] !== 'sig') return {};
    await sleep(sigMs);
    const g = cells(time.now());
    return { windowId: 77, bounds, gw: GW, gh: GH, cells: hex(g), hash: 'x', ms: sigMs };
  });
  return {
    stats, at,
    resolveApp: async app => ({ pid: 42, app: app || 'Photo Booth', bundleId: 'com.apple.PhotoBooth' }),
    appWindow: async () => win,
    heldWindow: async () => ({ ...win }),
    running: async () => true,
    waitChange: ({ pid, rect, seconds, target }) => hands.waitForChange({ app: pid, rect, seconds, settleMs: 400, target, stopped: () => false }),
    async frame() { const t = time.now() + 120; await sleep(captureMs); return { ...picture(t), width: 768, height: 432, full: { buffer: Buffer.from('FULL') } }; },
    openFrames({ everyMs: asked, onFrame, onAlive = () => {}, onEnd }) {
      stats.streams++;
      let closed = false, n = 0, last = null, lineAt = 0;
      const kept = new Map();
      (async () => {
        while (!closed) {
          const t = time.now();
          const g = cells(t);
          const p = picture(t);
          await sleep(frameMs);
          if (closed) break;
          if (!last || cellChange(last, g).max >= 6) { last = g; n++; kept.set(n, p); stats.sent++; lineAt = t; onFrame({ n, at: t, gw: GW, gh: GH, cells: hex(g), w: 512, h: 288, bigW: 1600, bigH: 900, ...p }); }
          else if (t - lineAt >= 1000) { lineAt = t; onAlive(t); }
          await sleep(Math.max(5, (everyMs || asked) - frameMs));
        }
        onEnd({ code: 'ENDED' });
      })();
      return { picture: async (id, o = {}) => { stats.pictures++; const p = kept.get(id); return p ? { base64: p.base64, w: o.max || 1600, h: 900 } : null; }, close() { closed = true; } };
    }
  };
}
/** What a stand-in eye reads out of a stand-in picture: { t, round }. */
export const truthOf = image => JSON.parse(Buffer.from(image.base64, 'base64').toString());
