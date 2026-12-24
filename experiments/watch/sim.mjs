#!/usr/bin/env node
// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment: how many short moments the watcher catches, saver vs fast (core/watcher.js, the real loops; the saver's
// waiting is the real hands/desktop.js › waitForChange). Stand-ins for the window, the picture and the eye; virtual
// time; no screen, no model. The eye's time per look and its tokens come from probe.mjs (LOOK below).
//   node experiments/watch/sim.mjs [--moment 1500] [--seeds 5]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-watch-sim-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
const W = await import('../../core/watcher.js');
const hands = await import('../../hands/desktop.js');
const { virtualTime } = await import('../../tests/fixtures/virtual-time.mjs');
const { moments, sceneDesktop, truthOf, rng } = await import('../../tests/fixtures/watch-scenes.mjs');
const opt = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? Number(process.argv[i + 1]) : d; };

// what a look costs (probe.mjs, real Haiku 4.5): ms from–to; a session's first look and what each later one adds
// (tokens: the first look, what each picture of a later one adds with its text, the answer)
const LOOK = { saver: { ms: [820, 1900], first: 2350, base: 320, each: 440, out: 40, session: 15 }, fast: { ms: [1450, 2500], first: 2600, base: 420, each: 220, out: 95, session: 10 } };
/** Tokens of a run of looks (their picture counts), as the API counts them: caching starts at 4096. */
function tokens(speed, list) {
  const L = LOOK[speed], t = { fresh: 0, cacheRead: 0, output: 0 };
  let size = 0, cached = 0;
  list.forEach((n, i) => {
    if (i % L.session === 0) { size = L.first - L.base - L.each; cached = 0; }
    size += L.base + L.each * n;
    t.cacheRead += cached; t.fresh += size - cached; t.output += L.out;
    if (size >= 4096) cached = size;
  });
  return t;
}
const k = n => `${Math.round(n / 1000)}k`;

export async function simulate({ kind, speed, rounds, seconds, seed }) {
  const time = virtualTime();
  const desktop = sceneDesktop({ hands, time, kind, rounds, seed });
  const r = rng(seed + 100);
  const caught = new Map(), looks = [];
  let last = -1;
  const service = W.createWatchers({ now: () => time.now(),
    desktop, bar() {}, tell() {}, log: m => process.env.SIM_LOG && console.log(m), stopFlag: () => null, photoDir: path.join(root, 'p'), settings: { maxLooks: 1000 },
    makeEye: () => ({ stop() {}, async look({ image, images }) {
      const at = time.now();
      const [a, b] = LOOK[speed].ms;
      await new Promise(res => setTimeout(res, a + r() * (b - a)));
      const seen = (images || [image]).map(truthOf).map(x => x.round).filter(x => x !== null && x > last);
      looks.push({ at, n: (images || [image]).length, hit: seen.length > 0 });
      if (!seen.length) return { text: 'SEE: x\nNONE' };
      for (const x of new Set(seen)) caught.set(x, time.now() - time.start - rounds[x].from);
      last = Math.max(...seen);
      return { text: `SEE: x\nEVENT: tur ${last}\nSTATE: ${last}` };
    } })
  });
  await time.run(async () => {
    await service.start({ app: 'Photo Booth', watch_for: 'x', speed, minutes: 60 });
    await new Promise(res => setTimeout(res, seconds * 1000));
    service.stopAll('tool');
  });
  hands.useFakeHelper(null);
  const lag = [...caught.values()].sort((a, b) => a - b);
  return { caught: caught.size, of: rounds.length, looks: looks.length, pictures: looks.reduce((s, l) => s + l.n, 0), tokens: tokens(speed, looks.map(l => l.n)), lagMs: Math.round(lag[Math.floor(lag.length / 2)] ?? 0) };
}

const momentMs = opt('moment', 1500), seeds = opt('seeds', 5);
console.log(`15 rounds of ${momentMs} ms, ${seeds} seeds`);
// every 8 s (a game being played), and every 25 s (the fast mode has slowed down by then)
for (const every of [8000, 25000]) for (const kind of ['webcam', 'message', 'video']) for (const speed of ['saver', 'fast']) {
  const out = [];
  for (let seed = 1; seed <= seeds; seed++) { const rounds = moments({ momentMs, seed, every }); out.push(await simulate({ kind, speed, rounds, seconds: 15 * every / 1000 + 15, seed })); }
  console.log(`every ${String(every / 1000).padStart(2)} s ${kind.padEnd(8)} ${speed.padEnd(6)} caught ${out.map(o => `${o.caught}/${o.of}`).join(' ')} · looks ${out.map(o => o.looks).join(' ')} · told after ${out.map(o => o.lagMs).join(' ')} ms`);
}
console.log('10 minutes (tokens: new input + output, and read again from the cache; "weighed": in input tokens at API prices):');
for (const [kind, what] of [['webcam', 'busy: a moment every 8 s'], ['webcam', 'nothing happens'], ['video', 'nothing happens'], ['message', 'a message every 60 s'], ['still', 'nothing happens'], ['clock', 'nothing happens']]) for (const speed of ['saver', 'fast']) {
  const every = /8 s/.test(what) ? 8000 : /60 s/.test(what) ? 60000 : 0;
  const o = await simulate({ kind, speed, rounds: every ? moments({ momentMs, every, rounds: Math.floor(595000 / every) }) : [], seconds: 600, seed: 3 });
  const t = o.tokens;
  console.log(`${kind.padEnd(8)} ${what.padEnd(26)} ${speed.padEnd(6)} looks ${String(o.looks).padStart(3)}, pictures ${String(o.pictures).padStart(4)} · ${k(t.fresh + t.output)} + ${k(t.cacheRead)} from cache · weighed ${k(t.fresh * 1.25 + t.cacheRead * 0.1 + t.output * 5)}`);
}
fs.rmSync(root, { recursive: true, force: true });
