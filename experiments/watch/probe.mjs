#!/usr/bin/env node
// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment: the watcher's two ways with the REAL eye (Haiku 4.5 through the user's `claude`), in real time, on a
// drawn window (no real screen, no capture, no sound): does it read 3–4 pictures in one message, how long does a look
// take, what does it cost. rps: two figures who never sit still hold up a word each for 1.5 s, every ~6.5 s;
// message: a wide chat window where a small line shows for 1.5 s. Spends looks of the user's plan: --cap (all runs
// together, counted in out/looks.json) stops it. Not run by the tests.
// 22 Dec, 40 looks: rps fast 5 of 5 rounds seen and told (the winner right in 3: Haiku doesn't know the rule well),
// saver 1 of 5 seen, none told; judge (the rule in the request): 4 of 5 winners right; message fast 3 of 3, word for
// word (thanks to the close-up: at 512 pixels the line itself is 5 pixels high). A look: fast 1.3–2.9 s (median 1.8 with
// 4 pictures, 1.6 with 2), saver 0.8–1.9 s (median 1.3).
//   node experiments/watch/probe.mjs rps|message|judge fast|saver [--rounds 5] [--looks 17] [--cap 40]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'out');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-watch-probe-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
const W = await import('../../core/watcher.js');
const hands = await import('../../hands/desktop.js');
const usage = await import('../../core/usage.js');
const { canvas, rect, circle, text, png } = await import('../../tests/fixtures/eye-frames.mjs');
const { cellChange } = await import('../../core/watch-frames.js');
const [kind = 'rps', speed = 'fast'] = process.argv.slice(2);
const opt = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const ROUNDS = opt('rounds', 5), LOOKS = opt('looks', 17), CAP = opt('cap', 40);
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const countFile = path.join(OUT, 'looks.json');
const spent = () => { try { return JSON.parse(fs.readFileSync(countFile, 'utf8')).looks; } catch { return 0; } };

const RPS = [['TAS', 'MAKAS', 'Ali'], ['KAGIT', 'MAKAS', 'Ayşe'], ['TAS', 'KAGIT', 'Ayşe'], ['MAKAS', 'KAGIT', 'Ali'], ['KAGIT', 'TAS', 'Ali'], ['MAKAS', 'TAS', 'Ayşe']];
const MESSAGES = ['TOPLANTI 1430 A', 'KARGO GELDI 27', 'SIFIR 4 GOL OLDU', 'ANNEN ARADI 1905'];
const list = kind === 'message' ? MESSAGES : RPS;
const rounds = Array.from({ length: ROUNDS }, (_, i) => ({ i, from: 5000 + i * 6500 + ((i * 7919) % 1300), what: list[i % list.length] })).map(r => ({ ...r, to: r.from + 1500 }));
const t0 = Date.now() + 1500; // (the eye starts)
const at = t => rounds.find(r => t - t0 >= r.from && t - t0 < r.to) || null;

/** The window at t, 1536×864. */
function draw(t) {
  const m = t - t0, r = at(t);
  if (kind === 'message') {
    const c = canvas(1536, 864, [250, 250, 252]);
    rect(c, 0, 0, 320, 864, [232, 234, 240]);
    ['BERAT', 'ANNE', 'KARGO', 'EKIP'].forEach((n, i) => text(c, 24, 40 + i * 60, n, [60, 60, 60], 2));
    text(c, 360, 60, 'BUGUN HAVA GUZEL', [40, 40, 40], 2); text(c, 900, 130, 'EVET DISARI CIKALIM', [40, 40, 40], 2);
    if (r) { rect(c, 350, 640, 300, 36, [220, 235, 255]); text(c, 364, 650, r.what, [20, 20, 20], 2); }
    return c;
  }
  const c = canvas(1536, 864, [225, 228, 235]);
  const a = Math.round(45 * Math.sin(m / 500) + 25 * Math.sin(m / 1700)), b = Math.round(45 * Math.cos(m / 420));
  circle(c, 400 + a, 300, 140, [200, 60, 60]); circle(c, 1136 + b, 300, 140, [60, 90, 200]);
  text(c, 320 + a, 480, 'ALI', [40, 40, 40], 9); text(c, 1040 + b, 480, 'AYSE', [40, 40, 40], 9);
  if (r) { rect(c, 220 + a, 600, 380, 140, [255, 255, 255]); text(c, 250 + a, 630, r.what[0], [0, 0, 0], 11); rect(c, 956 + b, 600, 380, 140, [255, 255, 255]); text(c, 986 + b, 630, r.what[1], [0, 0, 0], 11); }
  return c;
}
/** Averaged down by a whole number k. */
function down(c, k) {
  const o = canvas(Math.floor(c.w / k), Math.floor(c.h / k));
  for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) for (let ch = 0; ch < 3; ch++) { let s = 0; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += c.px[((y * k + j) * c.w + x * k + i) * 3 + ch]; o.px[(y * o.w + x) * 3 + ch] = s / k / k; }
  return o;
}
function crop(c, [fx, fy, fw, fh]) {
  const x = Math.round(fx * c.w), y = Math.round(fy * c.h), o = canvas(Math.min(c.w - x, Math.round(fw * c.w)), Math.min(c.h - y, Math.round(fh * c.h)));
  for (let j = 0; j < o.h; j++) o.px.set(c.px.subarray(((y + j) * c.w + x) * 3, ((y + j) * c.w + x + o.w) * 3), j * o.w * 3);
  return o;
}
const cellsOf = c => { const k = c.w / 32, h = Math.round(c.h / k), g = Buffer.alloc(32 * h); for (let y = 0; y < h; y++) for (let x = 0; x < 32; x++) { let s = 0; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const p = ((y * k + j) * c.w + x * k + i) * 3; s += c.px[p] * 0.3 + c.px[p + 1] * 0.59 + c.px[p + 2] * 0.11; } g[y * 32 + x] = s / k / k; } return g; };
const timeOf = new Map(); // a picture → when it was
const picture = (c, t) => { const base64 = png(c).toString('base64'); timeOf.set(base64, t); return { base64, mimeType: 'image/png', width: c.w, height: c.h, w: c.w, h: c.h }; };

const bounds = { X: 0, Y: 0, Width: 1536, Height: 864 };
const win = { windowId: 7, app: kind === 'rps' ? 'Photo Booth' : 'Mesajlar', window: 'Deneme', bounds, onScreen: true };
hands.useFakeHelper(async a => { if (a[0] !== 'sig') return {}; await sleep(20); const g = cellsOf(down(draw(Date.now()), 3)); return { windowId: 7, bounds, gw: 32, gh: g.length / 32, cells: g.toString('hex') }; });
const desktop = {
  resolveApp: async () => ({ pid: 1, app: win.app }), appWindow: async () => win, heldWindow: async () => win, running: async () => true,
  waitChange: ({ rect: r, seconds, target }) => hands.waitForChange({ app: 1, rect: r, seconds, settleMs: 400, target, stopped: () => false }),
  async frame() { await sleep(200); const t = Date.now(); const f = picture(down(draw(t), 2), t); await sleep(100); return { ...f, full: { buffer: Buffer.from('x') } }; },
  openFrames({ everyMs, onFrame, onEnd }) {
    let closed = false, n = 0, last = null;
    const kept = new Map();
    (async () => {
      while (!closed) {
        const t = Date.now(), big = draw(t), small = down(big, 3), g = cellsOf(small);
        if (!last || cellChange(last, g).max >= 6) { last = g; n++; kept.set(n, { big, t }); kept.delete(n - 90); onFrame({ n, at: t, gw: 32, gh: g.length / 32, cells: g.toString('hex'), bigW: 1536, bigH: 864, ...picture(small, t) }); }
        await sleep(Math.max(5, everyMs - (Date.now() - t)));
      }
      onEnd({ code: 'ENDED' });
    })();
    return { close() { closed = true; }, async picture(id, { max = 1600, rect: r = null } = {}) { const k = kept.get(id); if (!k) return null; const c = r ? crop(k.big, r) : k.big; return picture(down(c, Math.max(1, Math.ceil(Math.max(c.w, c.h) / max))), k.t); } };
  }
};

const rows = [];
let budget = 0;
const real = W.createEye();
const eye = {
  warm: () => real.warm(), stop: () => real.stop(), setFast: v => real.setFast(v),
  async look(o) {
    if (spent() >= CAP) throw new Error('cap reached');
    fs.writeFileSync(countFile, JSON.stringify({ looks: spent() + 1 }));
    budget++;
    const r = await real.look(o);
    const u = (r.usage || []).reduce((s, e) => { for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) s[k] = (s[k] || 0) + (e[k] || 0); return s; }, {});
    const shown = (o.images || [o.image]).map(i => timeOf.get(i.base64)).map(t => ({ age: +((Date.now() - r.ms - t) / 1000).toFixed(1), round: at(t)?.i ?? null }));
    rows.push({ at: Date.now() - t0, ms: r.ms, firstMs: r.firstMs, usage: u, pictures: (o.images || [o.image]).length, shown, text: r.text });
    console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${r.ms} ms  in ${u.input} cr ${u.cacheRead} cw ${u.cacheWrite} out ${u.output}  pictures ${(o.images || [o.image]).length} [${shown.map(s => s.round ?? '-').join(' ')}]\n        ${r.text.trim().replace(/\n/g, '\n        ')}`);
    return r;
  }
};
// judge: five separate looks (4 pictures: down, up, up, down) with the rule of the game in the request: who won?
if (kind === 'judge') {
  real.setFast(true);
  for (const r of rounds) {
    const now = t0 + r.to + 900;
    const shots = [r.from - 400, r.from + 500, r.from + 1200, r.to + 700].map((d, i) => ({ ...picture(down(draw(t0 + d), 3), t0 + d), label: `Resim ${i + 1} (${((now - t0 - d) / 1000).toFixed(1).replace('.', ',')} sn önce)` }));
    const w = { looks: r.i + 1, endsAt: now + 300000, app: 'Photo Booth', labels: [], state: 'Ali 0, Ayşe 0; eller indi', lastEvent: '', watchFor: 'taş kağıt makas: Ali (kırmızı, solda), Ayşe (mavi, sağda); ikisi de kağıt kaldırınca (TAS, KAGIT, MAKAS yazar) tur biter. Taş makası yener, makas kağıdı yener, kağıt taşı yener', then: 'kazananı söyle, fotoğraf çek', until: '' };
    await eye.look({ text: W.lookText(w, { why: 'changed', frame: shots[0], win, now, pictures: 4, sinceMs: 3000 }), images: shots });
    console.log(`   truth: ${r.what.join('-')} → ${r.what[2]}`);
  }
  eye.stop();
  fs.writeFileSync(path.join(OUT, 'judge.json'), JSON.stringify({ rounds, rows }, null, 1));
  process.exit(0);
}
const events = [];
const service = W.createWatchers({
  desktop, makeEye: () => eye, tell() {}, bar: l => events.push({ at: Date.now() - t0, line: l }), stopFlag: () => null, photoDir: path.join(root, 'photos'), log: m => console.log(`  (${m})`)
});
await service.start(kind === 'rps'
  ? { app: win.app, speed, minutes: 5, max_looks: LOOKS, watch_for: 'taş kağıt makas: Ali (kırmızı, solda), Ayşe (mavi, sağda); ikisi de kağıt kaldırınca (TAS, KAGIT, MAKAS yazar) tur biter', then: 'kazananı söyle, fotoğraf çek', state: 'Ali 0, Ayşe 0' }
  : { app: win.app, speed, minutes: 5, max_looks: LOOKS, watch_for: 'alttaki mavi kutuda yeni mesaj gelince', then: 'mesajın yazısını aynen bildir' });
while (service.count() && Date.now() - t0 < rounds.at(-1).to + 5000) await sleep(200);
service.stopAll('tool');
await sleep(300);
console.log('\ntruth:', rounds.map(r => `${r.i}: ${Array.isArray(r.what) ? r.what.join('-') : r.what} at ${(r.from / 1000).toFixed(1)} s`).join(' · '));
console.log('events:\n' + events.map(e => `  ${(e.at / 1000).toFixed(1)} s ${e.line}`).join('\n'));
await usage.flushUsage();
fs.writeFileSync(path.join(OUT, `${kind}-${speed}.json`), JSON.stringify({ rounds, rows, events }, null, 1));
const med = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log(`looks ${budget} (all runs ${spent()}/${CAP}) · median ${med(rows.map(r => r.ms))} ms, first word ${med(rows.map(r => r.firstMs))} ms`);
fs.rmSync(root, { recursive: true, force: true });
process.exit(0);
