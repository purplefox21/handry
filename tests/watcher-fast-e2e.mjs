// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The watcher's fast mode and its setting (core/watcher.js, core/watch-frames.js; hands/desktop.js › openFrames, the
// helper's `frames`). Stand-ins only: made-up windows with moments whose times are known (fixtures/watch-scenes.mjs),
// a made-up eye, virtual time, a throwaway Handry home; the helper is compiled into a temp folder and only draws
// (--synthetic). No real screen, no capture, no model, no server.
//   1. the mode: saver by default, stored, config, off refuses (and ends a running one), JEVIS_WATCHER=off wins, speed;
//   2. which pictures and when: noise / caret / clock cause no look, no waiting for rest, before + most different +
//      newest, none twice, slowing down and back, a failed look gives its pictures back;
//   3. the loop: 1.5 s moments in a never-still picture (15 rounds, saver beside it), what happens during a look, PHOTO n,
//      close-up, stop, dialog, hidden window, no stream → saver;
//   4. the prompt and the answer: saver as it was, several pictures only in fast;
//   5. the helper's stream.
// Usage: node tests/watcher-fast-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-watcher-fast-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
delete process.env.JEVIS_WATCHER;
const PICTURES = path.join(root, 'Pictures');
const MODE = path.join(root, 'watcher-mode.json');

const W = await import('../core/watcher.js');
const F = await import('../core/watch-frames.js');
const hands = await import('../hands/desktop.js');
const tools = await import('../core/tools.js');
const eyeModule = await import('../core/eye.js');
const { resetConfig } = await import('../core/config.js');
const { virtualTime } = await import('./fixtures/virtual-time.mjs');
const { moments, sceneDesktop, truthOf, GW, GH } = await import('./fixtures/watch-scenes.mjs');

const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0;
let total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 12).join('\n            ')}` : ''}`);
}
const thrown = async fn => { try { await fn(); return ''; } catch (err) { return err.message; } };

/** A watcher on a made-up window in virtual time. reply({ images, image, seen, looks }) → the eye's text. */
function rig({ kind = 'webcam', rounds = [], seed = 3, lookMs = 1800, reply = null, desktop = {}, deps = {} } = {}) {
  const time = virtualTime();
  const r = { time, looks: [], bars: [], logs: [], inFlight: 0, maxInFlight: 0, fastEye: null, last: -1, caught: new Set() };
  r.d = Object.assign(sceneDesktop({ hands, time, kind, rounds, seed }), desktop);
  r.service = W.createWatchers({
    now: () => time.now(), desktop: r.d, bar: l => r.bars.push(l), tell() {}, stopFlag: () => null, photoDir: PICTURES, log: m => r.logs.push(m),
    makeEye: () => ({ warm() {}, stop() {}, setFast(v) { r.fastEye = v; }, async look({ text, image, images }) {
      r.maxInFlight = Math.max(r.maxInFlight, ++r.inFlight);
      const look = { at: time.now(), text, images: images || [image] };
      look.truth = look.images.map(truthOf);
      r.looks.push(look);
      await new Promise(res => setTimeout(res, lookMs));
      r.inFlight--;
      const seen = look.truth.map(x => x.round).filter(x => x !== null && x > r.last);
      seen.forEach(x => r.caught.add(x));
      if (reply) return { text: reply({ ...look, seen, n: r.looks.length }) };
      if (!seen.length) return { text: 'SEE: x\nNONE' };
      r.last = Math.max(...seen);
      return { text: `SEE: x\nEVENT: tur ${r.last}\nSTATE: tur ${r.last}` };
    } }),
    ...deps
  });
  r.run = (seconds, spec = {}, during = async () => {}) => time.run(async () => {
    r.view = await r.service.start({ app: 'Photo Booth', watch_for: 'x', minutes: 60, ...spec });
    during(r);
    await new Promise(res => setTimeout(res, seconds * 1000));
    r.end = r.service.list()[0];
    r.service.stopAll('tool');
  }).finally(() => hands.useFakeHelper(null));
  return r;
}

const flat = v => Buffer.alloc(GW * GH, v);
const withCells = (g, cells, v) => { const o = Buffer.from(g); for (const i of cells) o[i] = v; return o; };
const row = (y, x, w) => Array.from({ length: w }, (_, i) => y * GW + x + i);
/** A picture for the pacer. */
const pic = (n, at, grey) => ({ n, at, grey, gw: GW, gh: GH, w: 512, h: 288, bigW: 1600, bigH: 900, base64: `p${n}` });

try {
  // -------------------------------------------------------------------------------------------------------------
  // 1. The mode

  await check('1. Kip: kayıt yokken "saver"; kaydedilen her kullanımda okunuyor; bozuk dosya ve bilinmeyen kip', async () => {
    const first = W.watcherMode();
    const set = W.setWatcherMode('fast');
    const file = JSON.parse(fs.readFileSync(MODE, 'utf8'));
    fs.writeFileSync(MODE, '{"mode":"off"}');
    const outside = W.watcherMode();
    fs.writeFileSync(MODE, '{bozuk');
    const broken = W.watcherMode();
    const bad = await thrown(() => W.setWatcherMode('turbo'));
    fs.rmSync(MODE, { force: true });
    return { ok: first === 'saver' && set === 'fast' && JSON.stringify(file) === '{"mode":"fast"}' && outside === 'off' && broken === 'saver' && /turbo/.test(bad), note: JSON.stringify({ first, set, file, outside, broken, bad }) };
  });

  await check('1. Yedek config `watcher.mode`; JEVIS_WATCHER=off ve watcher.enabled: false kayıttan önce gelir', () => {
    const cfg = path.join(root, 'config.json');
    fs.writeFileSync(cfg, JSON.stringify({ watcher: { mode: 'fast' } })); resetConfig();
    const fromConfig = W.watcherMode();
    W.setWatcherMode('saver');
    const storedWins = W.watcherMode();
    process.env.JEVIS_WATCHER = 'off';
    const env = [W.watcherMode(), W.setWatcherMode('fast')];
    delete process.env.JEVIS_WATCHER;
    fs.writeFileSync(cfg, JSON.stringify({ watcher: { enabled: false } })); resetConfig();
    const disabled = W.watcherMode();
    fs.rmSync(cfg); fs.rmSync(MODE); resetConfig();
    return { ok: fromConfig === 'fast' && storedWins === 'saver' && env.join() === 'off,off' && disabled === 'off' && W.watcherMode() === 'saver', note: JSON.stringify({ fromConfig, storedWins, env, disabled }) };
  });

  await check('1. Kapalıyken izleyici başlamıyor ve bunu açıkça söylüyor (servis ve watch_start; hızlı istense de); çalışan izleyici de bitiyor', async () => {
    W.setWatcherMode('off');
    const r = rig();
    const service = await thrown(() => r.service.start({ app: 'Photo Booth', watch_for: 'x', speed: 'fast' }));
    const tool = await tools.callTool('watch_start', { app: 'Photo Booth', watch_for: 'x' });
    const queued = fs.existsSync(W.QUEUE_FILE());
    W.setWatcherMode('fast');
    const live = rig();
    await live.run(10, {}, async () => { await new Promise(res => setTimeout(res, 4000)); W.setWatcherMode('off'); });
    const line = live.bars.at(-1) || '';
    fs.rmSync(MODE);
    return { ok: /Ayarlar › Ekran/.test(service) && tool.isError && /Ayarlar › Ekran/.test(tool.content[0].text) && !queued && live.end.endReason === 'off' && /kapatıldı/.test(line), note: [service, line].join('\n') };
  });

  await check('1. Hız: ayar "fast" ise hızlı, değilse tasarruflu; speed tek izleyicide ayarı ezer; bilinmeyen speed yok sayılır; listede "(hızlı)"', async () => {
    const got = [];
    for (const [mode, speed] of [['saver', undefined], ['saver', 'fast'], ['fast', undefined], ['fast', 'saver'], ['saver', 'turbo']]) {
      W.setWatcherMode(mode);
      const r = rig();
      await r.run(3, { speed });
      got.push([r.view.speed, r.fastEye === true, r.d.stats.streams > 0].join('/'));
    }
    fs.rmSync(MODE);
    const r = rig();
    await r.run(1, { speed: 'fast' });
    const list = W.formatWatchers([r.view]), plain = W.formatWatchers([{ ...r.view, speed: 'saver' }]);
    return { ok: got.join(' ') === 'saver/false/false fast/true/true fast/true/true saver/false/false saver/false/false' && /\(hızlı\)/.test(list) && !/hızlı/.test(plain), note: `${got.join(' ')}\n${list}` };
  });

  await check('1. watch_start: speed isteğe bağlı ve isteğe geçiyor; uçlar app/server.js\'te sözleşmedeki gibi', async () => {
    const def = tools.TOOLS.find(t => t.name === 'watch_start').inputSchema.properties.speed;
    const src = fs.readFileSync(path.join(ROOT, 'app', 'server.js'), 'utf8');
    let args = null;
    const q = W.serveWatchQueue({ version: 0, list: () => [], start: async a => { args = a; return { id: 'w1', app: 'X', speed: a.speed, startedAt: 0, endsAt: 600000, everySeconds: 20 }; }, stop: () => 0 }, { pollMs: 20 });
    const res = await tools.callTool('watch_start', { app: 'Photo Booth', watch_for: 'x', speed: 'fast' });
    q.stop();
    return { ok: def.enum.join() === 'saver,fast' && /only when the user asks/.test(def.description) && /costs more/.test(def.description) && args?.speed === 'fast' && /hızlı/.test(res.content[0].text)
      && /'GET \/api\/watcher\/mode': .*\{ mode: watcherMode\(\) \}/.test(src) && /'POST \/api\/watcher\/mode'/.test(src) && /\{ mode: setWatcherMode\(mode\) \}/.test(src), note: res.content[0].text };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 2. Which pictures, when

  const base = flat(200);
  const start = (o = {}) => { const p = F.createPacer({ minGapMs: 1200, everyMs: 20000, ...o }); p.push(pic(1, 0, base)); const first = p.plan(0); p.looked(first, { at: 0 }); p.told(true, first); return p; };

  await check('2. Gürültü, yanıp sönen imleç ve küçük saat bakış başlatmıyor; düzenli bakışta gidiyor; hiç değişmeyen resim hiç gitmiyor', () => {
    const p = start();
    const early = [];
    for (let i = 1; i <= 100; i++) {
      const g = Buffer.from(base).map(v => v + (i * 7) % 5);
      g[40] = i % 2 ? 175 : 200; // a caret's cell
      g[30] = 200 - (i % 10) * 3; // a clock's
      p.push(pic(i + 1, i * 160, g));
      if (p.plan(i * 160)) early.push(i);
    }
    const beat = p.plan(20100);
    const q = start();
    const still = q.plan(20100), again = q.plan(20200);
    return { ok: !early.length && beat?.why === 'heartbeat' && beat.frames.length === 1 && still?.why === 'heartbeat' && !still.frames.length && again === null, note: JSON.stringify({ early, beat: beat?.why, still: still?.why }) };
  });

  await check('2. Değişince durulmayı beklemez: hiç durmayan resimde en geç 0,6 sn; duruyorsa 0,3 sn; en az 1,2 sn ara', () => {
    const p = start();
    let at = null;
    for (let t = 2000, n = 2; t < 4000; t += 100) {
      if (t % 200 === 0) p.push(pic(n++, t, withCells(base, row(5, (t / 200) % 20, 8), 60)));
      if (p.plan(t)) { at = t; break; }
    }
    const q = start();
    q.push(pic(2, 2000, withCells(base, row(5, 3, 8), 60)));
    const quiet = [2100, 2200, 2300].map(t => Boolean(q.plan(t)));
    const g = start();
    g.push(pic(2, 200, withCells(base, row(5, 3, 8), 60)));
    const gap = [600, 1100, 1200].map(t => Boolean(g.plan(t)));
    return { ok: at === 2600 && quiet.join() === 'false,false,true' && gap.join() === 'false,false,true', note: JSON.stringify({ at, quiet, gap }) };
  });

  await check('2. Seçilenler: değişmeden hemen önceki, en farklı olan ve en yenisi, eskiden yeniye, en çok 4; hiçbiri ikinci kez gitmiyor', () => {
    const p = start();
    const small = withCells(base, row(3, 3, 1), 188);
    const hand = withCells(base, [...row(8, 10, 5), ...row(9, 10, 5)], 60), more = withCells(hand, row(10, 10, 5), 60);
    const seq = [small, small, hand, more, hand, base, small, base];
    seq.forEach((g, i) => p.push(pic(i + 2, 2000 + i * 160, g)));
    const plan = p.plan(3500);
    p.looked(plan, { at: 3500 });
    const after = p.plan(6000);
    p.push(pic(20, 6100, hand)); p.push(pic(21, 6260, base));
    const next = p.plan(6700);
    const ids = plan.frames.map(f => f.n), later = next.frames.map(f => f.n);
    return { ok: ids.length <= 4 && ids.includes(3) && ids.includes(5) && ids.at(-1) === 9 && [...ids].sort((a, b) => a - b).join() === ids.join() && plan.peak.n === 5 && after === null && later.join() === '20,21', note: JSON.stringify({ ids, later }) };
  });

  await check('2. Hiçbir şey bulunmayan bakışlar seyrekleşiyor (en çok 5 sn); belirgin büyük değişim ya da olay hızı geri getiriyor; başarısız bakış resimlerini geri veriyor', () => {
    const p = start();
    let n = 2, t = 2000;
    const wiggle = k => withCells(base, row(4, k % 20, 6), 150);
    const gaps = [];
    for (let i = 0; i < 8; i++) {
      let plan = null;
      const from = t;
      while (!plan) { t += 100; p.push(pic(n++, t, wiggle(n))); plan = p.plan(t); }
      gaps.push(t - from); p.looked(plan, { at: t }); p.told(true, plan);
    }
    const slow = p.gap;
    p.push(pic(n++, t + 700, withCells(base, [...row(8, 5, 20), ...row(9, 5, 20)], 20)));
    const big = p.plan(t + 1250);
    p.looked(big, { at: t + 1250 }); p.lost(big);
    const retry = p.plan(t + 2500);
    p.looked(retry, { at: t + 2500 }); p.told(false, retry);
    return { ok: gaps[0] < 1300 && slow === 5000 && gaps.at(-1) >= 4900 && gaps.at(-1) <= 5100 && big?.why === 'changed' && retry?.peak.n === big.peak.n && p.gap === 1200, note: JSON.stringify({ gaps, slow, after: p.gap }) };
  });

  await check('2. Bellek sınırlı: bakılmamış resimler en çok 8 sn, bakılmışlar 3 sn', () => {
    const p = start();
    for (let i = 0; i < 200; i++) p.push(pic(i + 2, 1000 + i * 100, withCells(base, row(4, i % 20, 6), 90)));
    const unseen = p.kept;
    const plan = p.plan(21000);
    p.looked(plan, { at: 21000 });
    p.push(pic(500, 21000, base));
    return { ok: unseen === 81 && p.kept <= 32, note: `${unseen} ${p.kept}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 3. The loop

  await check('3. Hiç durmayan görüntüde 1,5 sn\'lik 15 an: hızlı en az 14\'ünü görüyor, tasarruflu (bugünkü yol) yarısından azını; tek seferde tek bakış', async () => {
    const out = {};
    for (const kind of ['webcam', 'video']) for (const speed of ['saver', 'fast']) {
      const r = rig({ kind, rounds: moments({ seed: 7 }), seed: 7, lookMs: speed === 'fast' ? 1800 : 1300 });
      await r.run(135, { speed });
      out[`${kind} ${speed}`] = r.caught.size;
      if (r.maxInFlight !== 1) return { ok: false, note: `inFlight ${r.maxInFlight}` };
      if (speed === 'fast') {
        const given = r.looks.flatMap(l => l.truth.slice(0, 4).map(x => x.t));
        if (new Set(given).size !== given.length || r.looks.some(l => l.images.length > 4)) return { ok: false, note: 'a picture went twice, or too many' };
      }
    }
    return { ok: out['webcam fast'] >= 14 && out['video fast'] >= 14 && out['webcam saver'] <= 7 && out['video saver'] <= 7, note: JSON.stringify(out) };
  });

  await check('3. Bakış sürerken gelip geçen an sonraki bakışta; resimlerin yaşı yazıyor; ilk bakış tek resim', async () => {
    const r = rig({ kind: 'message', rounds: [{ i: 0, from: 1000, to: 1700 }], lookMs: 3000 });
    await r.run(12, { speed: 'fast' });
    const second = r.looks[1];
    return {
      ok: r.looks[0].images.length === 1 && /ilk bakış/.test(r.looks[0].text) && /Resimler: 1/.test(r.looks[0].text) && second && second.truth.some(x => x.round === 0) && second.at - r.looks[0].at >= 3000
        && /^Resim 1 \(\d,\d sn önce\)$/.test(second.images[0].label) && /şimdi/.test(second.images.find(i => /^Resim 2/.test(i.label)).label) && /önceki bakışının son resmi \d,\d sn önceydi/.test(second.text) && r.caught.has(0),
      note: second?.images.map(i => i.label).join(' · ')
    };
  });

  await check('3. Küçük bir yer değiştiyse yakından görüntüsü de gidiyor (en çok 4 resim); bölge izlenirken pencerenin o parçasından', async () => {
    const asked = [];
    const r = rig({ kind: 'message', rounds: [{ i: 0, from: 4000, to: 5500 }] });
    const open = r.d.openFrames;
    r.d.openFrames = o => { const s = open(o); return { ...s, picture: (n, p) => { asked.push(p); return s.picture(n, p); } }; };
    await r.run(9, { speed: 'fast', rect: [0.5, 0.5, 0.5, 0.5] });
    const look = r.looks.find(l => l.images.some(i => /Yakından/.test(i.label)));
    const cut = asked.find(a => a.rect && a.rect[2] < 0.5)?.rect;
    return { ok: look && look.images.length <= 4 && look.truth.at(-1).round === 0 && cut && cut[0] >= 0.5 && cut[1] >= 0.5 && cut[0] + cut[2] <= 1.001 && cut[1] + cut[3] <= 1.001, note: `${look?.images.map(i => i.label).join(' · ')} ${JSON.stringify(cut)}` };
  });

  await check('3. PHOTO n o anın büyük kopyasını kaydediyor, adı anın saati; numarasız PHOTO en farklı resim; akış yoksa küçük kopya', async () => {
    fs.rmSync(PICTURES, { recursive: true, force: true });
    const run = async (photo, picture) => {
      const before = fs.existsSync(PICTURES) ? fs.readdirSync(PICTURES) : [];
      const r = rig({ rounds: [{ i: 0, from: 5000, to: 6000 }], reply: ({ seen, truth, images }) => (seen.length && !r.done ? (r.done = truth, `SEE: x\nEVENT: el kalktı\n${photo(images, truth)}`) : 'SEE: x\nNONE') });
      if (picture) { const open = r.d.openFrames; r.d.openFrames = o => ({ ...open(o), picture: async () => null }); }
      await r.run(12, { speed: 'fast' });
      const file = fs.readdirSync(PICTURES).find(f => !before.includes(f));
      return { file, saved: JSON.parse(fs.readFileSync(path.join(PICTURES, file), 'utf8')), truth: r.done };
    };
    const named = await run((_, truth) => `PHOTO ${truth.findIndex(x => x.round === 0) + 1}`);
    const bare = await run(() => 'PHOTO');
    const small = await run(() => 'PHOTO', true);
    const clock = t => new Date(t).toTimeString().slice(0, 8).replace(/:/g, '.');
    return { ok: named.saved.round === 0 && named.file.includes(clock(named.saved.t)) && bare.saved.round === 0 && small.saved.round === 0, note: [named.file, bare.file, small.file].join(' · ') };
  });

  await check('3. Hiç durmayan görüntüde de acil durdurma, süre ve bakış sınırı hemen bitiriyor; onay penceresi açıkken bakış yok', async () => {
    let flag = null, dialog = false;
    const busy = { kind: 'video', reply: ({ n }) => `SEE: x\nEVENT: olay ${n}` };
    const a = rig({ ...busy, deps: { stopFlag: () => flag } });
    await a.run(20, { speed: 'fast' }, async () => { await new Promise(res => setTimeout(res, 6000)); flag = { at: a.time.now(), reason: 'kısayol' }; });
    const b = rig(busy);
    await b.run(40, { speed: 'fast', max_looks: 4 });
    const c = rig(busy);
    await c.run(75, { speed: 'fast', minutes: 1 });
    const d = rig({ ...busy, deps: { dialogOpen: () => dialog } });
    let during = 0;
    await d.run(20, { speed: 'fast' }, async () => { await new Promise(res => setTimeout(res, 5000)); dialog = true; await new Promise(res => setTimeout(res, 2000)); during = d.looks.length; await new Promise(res => setTimeout(res, 8000)); during = d.looks.length - during; dialog = false; });
    return { ok: a.end.endReason === 'stopped' && a.end.endedAt - a.time.start < 9000 && b.end.endReason === 'looks' && b.looks.length === 4 && c.end.endReason === 'time' && during === 0 && d.looks.at(-1).at - d.time.start > 15000, note: JSON.stringify({ a: a.end.endReason, b: b.looks.length, c: c.end.endReason, during }) };
  });

  await check('3. Pencere ekrandan gidince duraklıyor, dönünce yeni akışla sürüyor; akış hiç açılmazsa tasarruflu yoldan devam', async () => {
    const r = rig({ kind: 'video' });
    let hidden = false, end = null;
    const held = r.d.heldWindow, open = r.d.openFrames;
    r.d.heldWindow = async () => ({ ...(await held()), onScreen: !hidden });
    r.d.openFrames = o => { end = () => o.onEnd({ code: 'NO_WINDOW', error: 'pencere ekranda değil' }); return open(o); };
    let paused = false;
    await r.run(30, { speed: 'fast' }, async () => { await new Promise(res => setTimeout(res, 5000)); hidden = true; end(); await new Promise(res => setTimeout(res, 8000)); paused = r.service.list()[0].paused; hidden = false; });
    const back = r.looks.at(-1).at - r.time.start;
    const s = rig({ kind: 'video', desktop: { openFrames: o => { setTimeout(() => o.onEnd({ code: 'UNSUPPORTED', error: 'macOS 14 gerekir' }), 5); return { picture: async () => null, close() {} }; } } });
    await s.run(20, { speed: 'fast' });
    return { ok: paused && r.d.stats.streams === 2 && back > 20000 && !r.end.ended && s.end.speed === 'saver' && s.fastEye === false && s.looks.length >= 2 && !s.end.ended, note: JSON.stringify({ paused, streams: r.d.stats.streams, back, fallback: s.end.speed, looks: s.looks.length }) };
  });

  await check('3. Göz üç kez cevap vermezse bitiyor', async () => {
    const r = rig({ kind: 'video', reply: () => { throw new Error('göz modeli geç kaldı'); } });
    await r.run(30, { speed: 'fast' });
    return { ok: r.end.endReason === 'eye' && r.looks.length === 3, note: `${r.end.endReason} ${r.looks.length}` };
  });

  await check('3. Sakin pencerede (küçük saat, imleç) 10 dakikada en çok 31 bakış; hiç durmayan ve olaysız görüntüde en çok 130', async () => {
    const a = rig({ kind: 'clock' });
    await a.run(600, { speed: 'fast' });
    const b = rig({ kind: 'webcam' });
    await b.run(600, { speed: 'fast' });
    return { ok: a.looks.length <= 31 && b.looks.length <= 130, note: `${a.looks.length} ${b.looks.length}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 4. The prompt and the answer

  await check('4. Tasarruflu istem olduğu gibi (tek resim, sıra yok); hızlı istem resim sırasını ve PHOTO numarasını anlatıyor', () => {
    const saver = W.eyePrompt(), fast = W.eyePrompt({ fast: true });
    const sha = createHash('sha1').update(saver).digest('hex').slice(0, 12);
    return { ok: sha === '7ab1e09fe5af' && !/oldest first|PHOTO <number>/.test(saver) && /oldest first/.test(fast) && /PHOTO <number>/.test(fast) && /ANY of these pictures/.test(fast) && /NONE/.test(fast) && /STATE:/.test(fast), note: sha };
  });

  await check('4. Cevap: PHOTO 2 yalnız çok resimli bakışta; olmayan numara numarasız sayılır; NONE\'dan sonra yalnız STATE alınır (hızlıda)', () => {
    const p = (t, o) => W.parseEye(t, o);
    const two = p('EVENT: x\nPHOTO 2', { pictures: 3 }), hash = p('EVENT: x\nPHOTO #3', { pictures: 3 }), far = p('EVENT: x\nPHOTO 9', { pictures: 3 }), bare = p('EVENT: x\nPHOTO', { pictures: 3 });
    const saver = p('EVENT: x\nPHOTO 2');
    const none = p('SEE: x\nNONE\nPHOTO 1\nSTATE: eller indi\nEVENT: y', { pictures: 2 }), noneSaver = p('SEE: x\nNONE\nSTATE: eller indi');
    return { ok: two.actions[0].frame === 2 && hash.actions[0].frame === 3 && far.actions.length === 1 && !('frame' in far.actions[0]) && !('frame' in bare.actions[0]) && !saver.actions.length && saver.dropped.length === 1
      && none.kind === 'none' && none.state === 'eller indi' && !none.actions.length && noneSaver.state === null, note: JSON.stringify({ two: two.actions, none }) };
  });

  await check('4. Göze giden içerik: her resim etiketinden sonra, yazı en sonda; tek resimli bakış eskisi gibi; kullanım satırı who: "eye"', async () => {
    const c = eyeModule.lookContent({ text: 'bak', images: [{ base64: 'QQ==', label: 'Resim 1' }, { base64: 'Qg==', mimeType: 'image/png', label: 'Resim 2' }] });
    const one = eyeModule.lookContent({ text: 'bak', image: { base64: 'QQ==' } });
    let sent = null;
    const eye = W.createEye({ transport: async m => { sent = m; return { text: 'SEE: x\nNONE', usage: { input: 1200, output: 9 } }; } });
    eye.setFast(true);
    await eye.look({ text: 'x', image: { base64: 'QQ==' }, images: [{ base64: 'QQ==' }, { base64: 'Qg==' }] });
    const usage = await import('../core/usage.js');
    await usage.flushUsage();
    const dir = path.join(root, 'usage');
    const rows = fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n')).map(l => JSON.parse(l));
    return { ok: c.map(b => b.type).join() === 'text,image,text,image,text' && c[3].source.media_type === 'image/png' && c.at(-1).text === 'bak' && one.map(b => b.type).join() === 'image,text' && sent.images.length === 2 && rows.some(l => l.who === 'eye' && l.in === 1200), note: '' };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 5. The helper's stream (drawn pictures only)

  const helper = path.join(root, 'jevis-ax');
  execFileSync('swiftc', ['-O', '-o', helper, path.join(ROOT, 'hands', 'ax-helper', 'main.swift')], { stdio: 'pipe' });
  hands.useFakeHelper(null);
  hands._useHelperPath(helper);
  execFileSync(helper, ['frames', '--synthetic', 'still', '--for', '200']); // the first start of a new binary is slow
  const files = () => fs.readdirSync(root).sort().join();
  /** openFrames on a drawn picture for ms. */
  async function stream(kind, ms, opts = {}, during = async () => {}) {
    const o = { frames: [], alive: 0, paused: 0, end: null };
    const s = hands.openFrames({ synthetic: kind, forMs: 20000, onFrame: f => o.frames.push(f), onAlive: () => o.alive++, onPaused: () => o.paused++, onEnd: e => { o.end = e; }, ...opts });
    await Promise.all([sleep(ms), during(s, o)]);
    s.close();
    for (let i = 0; i < 100 && !o.end; i++) await sleep(10);
    return { ...o, pid: s.pid };
  }
  const jpegSize = b64 => { const b = Buffer.from(b64, 'base64'); for (let i = 2; i < b.length;) { const m = b[i + 1], len = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + len; } return null; };

  await check('5. Yardımcının akışı: duran resim bir kez, sonra "aynı"; kısa an gelişi ve gidişiyle; hareketli resim saniyede 5–8; diske bir şey yazmıyor', async () => {
    const before = files();
    const [still, moment, moving] = await Promise.all([stream('still', 2600), stream('moment', 2600), stream('moving', 2600)]);
    const f = moment.frames[1] || {};
    const rate = (moving.frames.length - 1) / ((moving.frames.at(-1).at - moving.frames[0].at) / 1000);
    const c = F.cellChange(Buffer.from(moment.frames[0].cells, 'hex'), Buffer.from(f.cells, 'hex'));
    return {
      ok: still.frames.length === 1 && still.alive >= 1 && moment.frames.length === 3 && F.matters(c) && f.gw === 32 && f.gh === 18 && f.cells.length === 32 * 18 * 2 && f.w === 512 && f.h === 288 && jpegSize(f.base64)?.join() === '512,288'
        && Math.abs(f.at - Date.now()) < 10000 && rate > 5 && rate < 8 && still.end?.code === 'ENDED' && files() === before,
      note: `${still.frames.length} · ${moment.frames.length} · ${moving.frames.length} (${rate.toFixed(1)}/sn, ${f.ms} ms) ${JSON.stringify(c)}`
    };
  });

  await check('5. Geçmiş bir resmin büyük kopyası ve bir parçası isteniyor; olmayan resim null; bölge ve boy sınırı', async () => {
    let whole, part, none, limit;
    await stream('moment', 1900, {}, async s => { await sleep(1700); [whole, part, none, limit] = await Promise.all([s.picture(2), s.picture(2, { max: 512, rect: [0.6, 0.5, 0.25, 0.4] }), s.picture(99), s.picture(2, { max: 800 })]); });
    const region = await stream('still', 500, { rect: [0, 0, 0.5, 1], max: 300 });
    return { ok: jpegSize(whole.base64).join() === '1600,900' && Math.max(...jpegSize(part.base64)) <= 512 && part.w === 400 && part.h === 360 && none === null && limit.w === 800 && region.frames[0].h === 300 && region.frames[0].w === 267, note: JSON.stringify({ whole: [whole.w, whole.h], part: [part.w, part.h], region: [region.frames[0].w, region.frames[0].h] }) };
  });

  await check('5. Onay penceresi açıkken resim yok, kapanınca sürüyor; kapatınca ve sahibi ölünce süreç bitiyor; pencere numarasız çalışmıyor', async () => {
    const confirming = path.join(root, 'confirming.json');
    fs.writeFileSync(confirming, JSON.stringify({ pid: process.pid, until: Date.now() + 60000 }));
    let during = 0;
    const r = await stream('moving', 1500, {}, async (s, o) => { await sleep(800); during = o.frames.length; fs.rmSync(confirming); });
    const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const closed = !alive(r.pid);
    // a parent that dies: a shell starts the helper in the background and goes
    const pid = Number(execFileSync('/bin/sh', ['-c', `"${helper}" frames --synthetic moving --for 20000 >/dev/null 2>&1 & echo $!; sleep 0.3`]).toString());
    let orphan = true;
    for (let i = 0; i < 30 && orphan; i++) { await sleep(100); orphan = alive(pid); }
    const child = spawn(helper, ['frames', '--synthetic', 'moving', '--for', '20000', '--commands'], { stdio: ['pipe', 'ignore', 'ignore'] });
    await sleep(200);
    child.stdin.end();
    const byStdin = await Promise.race([new Promise(res => child.on('exit', () => res(true))), sleep(2000).then(() => false)]);
    let bad = '';
    try { execFileSync(helper, ['frames'], { stdio: 'pipe' }); } catch (err) { bad = JSON.parse(err.stdout).code; }
    return { ok: during === 0 && r.paused >= 3 && r.frames.length >= 2 && closed && !orphan && byStdin && bad === 'BAD_ARGS', note: JSON.stringify({ during, paused: r.paused, after: r.frames.length, closed, orphan, byStdin, bad }) };
  });
} finally {
  hands._useHelperPath(null);
  console.log(`\n${passed}/${total} geçti`);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  process.exit(passed === total ? 0 : 1);
}
