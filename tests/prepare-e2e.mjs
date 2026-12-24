// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Ready before the sentence ends (core/prepare.js, core/talk.js › prepare / pilotPath, core/screen.js, the bar's signs).
// Stand-ins only: a made-up Mac (front window, controls, pointer, screenshot, each with a delay), a fake pilot, talker
// and speaker; the real screen sense, createSight and createPrepare on top, and app/server.js's own talkContext (its
// source is read, the server isn't started). Throwaway Handry home; no model, no real screen, mouse, microphone or tool.
//   - how long from the sentence to pilot.turn, with preparing off and on (the table at the end);
//   - who gets what: the room's talk only the names; typed, named or in a conversation also the pointer, the pilot's
//     process and, for pointing words or a picture-like window, the picture; no model is asked anything by a sign;
//   - never used: another window in front, a moved window, a moved pointer, too old; the window changed while the
//     picture was taken; a confirmation dialog, sight off, preparing off;
//   - the records hold numbers and codes, no words; the bar sends a sign at once, then at most one a second.
// Usage: node tests/prepare-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-prepare-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'on';
for (const k of ['JEVIS_PILOT', 'JEVIS_PILOT_SCRIPT', 'JEVIS_TALKER_SCRIPT', 'JEVIS_PILOT_SIGHT', 'JEVIS_ACT', 'JEVIS_PREPARE']) delete process.env[k];

const { createTalk } = await import('../core/talk.js');
const { createTalker } = await import('../core/talker.js');
const { createScreenSense, createSight } = await import('../core/screen.js');
const { createPrepare, prepareEnabled, frontKey, PREP_CODES } = await import('../core/prepare.js');
const { messageText } = await import('../core/pilot.js');
const usage = await import('../core/usage.js');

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
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 14).join('\n            ')}` : ''}`);
}

// app/server.js's own talkContext, over a stand-in sense
const serverSource = fs.readFileSync(path.join(ROOT, 'app', 'server.js'), 'utf8');
const contextSource = serverSource.match(/async function talkContext[\s\S]*?\n}\n/)[0];
const makeContext = (sense, frontmost) => new Function('sense', 'frontmost', `let screenSeen = { at: 0, text: '', app: '', pending: null };\n${contextSource}\nreturn talkContext;`)(sense, frontmost);

const BOUNDS = { X: 0, Y: 30, Width: 1200, Height: 800 };
const el = (role, name) => ({ role, name });
const APPS = {
  mail: {
    app: 'Mail', bundleId: 'com.apple.mail', pid: 10, windowId: 101, window: 'Gelen Kutusu', bounds: BOUNDS,
    elements: ['Yanıtla', 'Yeni İleti', 'Arşivle', 'İşaretle', 'Filtrele', 'Kenar Çubuğu', 'Taşı', 'Ara', 'Seç', 'Sırala'].map(n => el('Button', n)),
    texts: ['Toplantı notları: bütçe, takvim ve sorumlular bu hafta netleşecek.', 'Ali tasarımı cuma gününe kadar bitirecek; Ayşe testleri yazacak.', 'Bir sonraki toplantı salı saat on dörtte, ikinci katta yapılacak.', 'Notlar ortak klasöre kaydedilecek.']
  },
  booth: { app: 'Photo Booth', bundleId: 'com.apple.PhotoBooth', pid: 20, windowId: 202, window: 'Photo Booth', bounds: BOUNDS, elements: [el('Button', 'Fotoğraf Çek')], texts: [] }
};

let shotNo = 0; // (every picture is another one)
/** A made-up Mac with delays, and a talk on it. on: preparing on or off. */
function rig({ front = 'mail', on = true, mode = 'auto', dialog = false, d = {}, speaking = false } = {}) {
  const ms = { front: 25, read: 250, shot: 500, pointer: 90, cursor: 20, ...d };
  const r = { front: { ...APPS[front] }, dialog, mode, speaking, at: { x: 300, y: 200 }, n: { reads: 0, shots: 0, pointers: 0, warms: 0, talker: 0 }, turns: [], routes: [], events: [], addressed: [] };
  const frontmost = async () => { const f = { ...r.front }; delete f.elements; delete f.texts; await sleep(ms.front); return f; };
  r.sense = createScreenSense({
    frontmost,
    read: async () => { r.n.reads++; const f = r.front; await sleep(ms.read); return { app: f.app, bundleId: f.bundleId, window: f.window, elements: f.elements, texts: f.texts }; },
    dialogOpen: () => r.dialog
  });
  const look = createSight({
    screenshot: async () => {
      r.n.shots++;
      const f = r.front;
      await sleep(ms.shot);
      return { base64: Buffer.from(`${f.app}-${++shotNo}`).toString('base64'), mimeType: 'image/jpeg', width: 1000, height: 667, app: f.app, window: f.window, mapping: { at: Date.now(), app: f.app, pid: f.pid, windowId: f.windowId, area: { x: 0, y: 30, w: 1200, h: 800 }, image: { w: 1000, h: 667 } } };
    },
    mayReuse: () => false,
    frontmost,
    dialogOpen: () => r.dialog
  });
  const pointer = async () => { r.n.pointers++; const p = { ...r.at }; const f = r.front; await sleep(ms.pointer); return { ...p, window: { app: f.app, title: f.window }, control: { role: 'Button', name: `${f.app} düğmesi` } }; };
  const cursor = async () => { await sleep(ms.cursor); return { ...r.at }; };
  r.pilot = {
    model: 'claude-sonnet-5-5', running: true,
    available: () => ({ ok: true }), keepWarmWhile() {}, stop() {}, add: () => false, interrupt: async () => false,
    warm: () => { r.n.warms++; return true; },
    sessionInfo: () => ({ gen: 1, turns: r.turns.length }),
    turn: async message => { r.turns.push({ at: Date.now(), message }); await sleep(2); return { say: '', ignore: false, work: null, note: '', tools: [], firstMs: 1, firstToolMs: null, ms: 2, rounds: 1, interrupted: false, added: 0 }; }
  };
  r.preparing = createPrepare({
    refresh: o => { r.addressed.push(o.addressed); return r.sense.refresh(o); },
    front: frontmost, cursor, pointer, picture: look, warm: () => r.pilot.warm(), dialogOpen: () => r.dialog, enabled: () => on
  });
  const speaker = { say() {}, stream: () => ({ push() {}, end() {}, cancel() {} }), speaking: () => r.speaking, hush: () => false, recent: () => '', lastSpokeAt: () => 0, on() {} };
  r.talk = createTalk({
    talker: createTalker({ transport: async (m, { onDelta }) => { r.n.talker++; onDelta('IGNORE'); return { firstMs: 1, ms: 2 }; } }),
    speaker, pilot: r.pilot, pilotActing: () => true,
    startJob: () => ({ done: Promise.resolve({ type: 'done', text: 'ok' }), abort() {} }),
    context: makeContext(r.sense, frontmost),
    dialogOpen: () => r.dialog,
    sight: look, sightMode: () => r.mode, rememberShot: m => { r.mapping = m; },
    pointer, preparing: r.preparing, snapshot: () => r.sense.now(),
    talkLog: line => r.routes.push(line)
  });
  /** Words as they come (one every 250 ms, a sign at the first, then one a second and the last ones), then the silence. */
  r.speak = async (text, { open = true, silence = 700, last = null } = {}) => {
    const words = text.split(' ');
    let signAt = -Infinity;
    for (let i = 0; i < words.length; i++) {
      if (Date.now() - signAt >= 1000 || i === words.length - 1) { signAt = Date.now(); r.talk.prepare({ text: words.slice(0, i + 1).join(' '), open }); }
      await sleep(250);
    }
    const endedAt = Date.now();
    await sleep(silence);
    if (last) last();
    const asked = Date.now();
    await r.talk.handle({ text, source: 'voice', open, confidence: 0.9, startedAt: endedAt - words.length * 250, endedAt }, ev => r.events.push(ev));
    const t = r.turns.at(-1);
    return { ms: t ? t.at - asked : null, message: t?.message, text: t ? messageText(t.message) : '', pics: t?.message?.images?.length || 0, route: r.routes.at(-1), pic: t?.message?.images ? Buffer.from(t.message.images[0].base64, 'base64').toString() : '' };
  };
  /** Handry was just talked to, and the session knows this window (no "new window" picture). */
  r.warmUp = async () => { r.sense.want('voice', 60000); await sleep(ms.read + ms.front + 60); await r.talk.handle({ text: 'merhaba', source: 'bar' }, () => {}); for (const k of Object.keys(r.n)) r.n[k] = 0; };
  r.stop = () => { r.sense.stop(); r.preparing.drop(); r.talk.dispose(); };
  return r;
}

const table = [];
try {
  // ---------------------------------------------------------------------------------------------------------------
  // Before and after

  const measure = async (name, { front = 'mail', text, to = null, last = null, silence }) => {
    const row = { name };
    const out = {};
    await Promise.all([false, true].map(async on => {
      const r = rig({ front: to ? 'mail' : front, on });
      await r.warmUp();
      if (to) r.front = { ...APPS[to] }; // the user switches to it and starts to talk
      out[on] = await r.speak(text, { silence, last: last && (() => last(r)) });
      row[on ? 'after' : 'before'] = out[on].ms;
      r.stop();
    }));
    table.push({ ...row, prep: out.true.route.prep });
    return out;
  };

  await check('Gösteren sözler ("şu tabloyu bana anlat"): resim cümle bitince hazır; mesaj aynı (resim ekte, blok, imleç)', async () => {
    const o = await measure('gösteren sözler, resim gerek', { text: 'Handry şu tabloyu bana kısaca anlat' });
    const ok = o.true.ms < 150 && o.false.ms > 450 && o.true.pics === 1 && o.false.pics === 1 && o.true.route.prep === 'used' && o.false.route.prep === 'none'
      && /Ekranda şu an|Ekran aynı/.test(o.true.text) && /İmleç \(300, 200\)/.test(o.true.text) && /Mail/.test(o.true.pic);
    return { ok, note: `önce ${o.false.ms} ms, sonra ${o.true.ms} ms · ${JSON.stringify(o.true.route)}` };
  });

  await check('Pencere çoğunlukla resim (Photo Booth, konuşurken geçilmiş): resim hazır', async () => {
    const o = await measure('resim penceresi', { to: 'booth', text: 'burada toplam kaç kişi görünüyor acaba' });
    return { ok: o.true.ms < 150 && o.false.ms > 450 && /^Photo Booth/.test(o.true.pic) && o.true.route.prep === 'used', note: `önce ${o.false.ms} ms, sonra ${o.true.ms} ms · ${o.true.pic}` };
  });

  await check('Resim gerekmeyen söz: resim çekilmez; sadece ad ve imleç hazır', async () => {
    const o = await measure('resim gerekmez', { text: 'yarın akşam için bir hatırlatma metni düşünelim' });
    return { ok: o.true.ms < 100 && o.true.pics === 0 && o.true.route.prep === 'ready' && o.true.ms <= o.false.ms + 15, note: `önce ${o.false.ms} ms, sonra ${o.true.ms} ms` };
  });

  await check('Cümle bitince resim hâlâ çekiliyorsa kalanı beklenir (joined)', async () => {
    const o = await measure('resim hâlâ çekiliyor', { text: 'Handry şuna bak', silence: 50 });
    return { ok: o.true.ms < o.false.ms && o.true.pics === 1 && o.true.route.prep === 'joined', note: `önce ${o.false.ms} ms, sonra ${o.true.ms} ms` };
  });

  await check('Tam bitişte başka pencereye geçilirse hazır olan kullanılmaz: yeni pencerenin adı ve resmi gider, belirgin yavaşlamadan', async () => {
    const o = await measure('son anda pencere değişti', { text: 'Handry şu tabloyu bana kısaca anlat', last: r => { r.front = { ...APPS.booth }; } });
    const t = o.true;
    return { ok: t.route.prep === 'window' && /^Photo Booth/.test(t.pic) && /Photo Booth/.test(t.text) && !/Yanıtla/.test(t.text) && t.ms < o.false.ms + 320, note: `önce ${o.false.ms} ms, sonra ${t.ms} ms · ${t.pic} · ${t.text.split('\n').find(l => /Ekran/.test(l))}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Who gets what

  await check('Odadaki soğuk söz: sadece ad okuması (izleme hızı da yükselmez); resim, imleç, tek akıl, model yok', async () => {
    const r = rig({ front: 'booth' });
    r.sense.want('voice', 60000);
    await sleep(320);
    const reads = r.n.reads;
    const s = r.talk.prepare({ text: 'şuna bak ne kadar güzel olmuş', open: true });
    await sleep(700);
    const n = { ...r.n };
    r.stop();
    return { ok: s.on && !s.hot && n.shots === 0 && n.pointers === 0 && n.warms === 0 && n.talker === 0 && r.turns.length === 0 && r.addressed.every(a => a === false), note: JSON.stringify({ ...n, reads: n.reads - reads, addressed: r.addressed }) };
  });

  await check('Adı geçince, yazınca ve sohbet sürerken: imleç, tek akıl ve gerekiyorsa resim; hiçbir modele soru gitmez', async () => {
    const out = [];
    for (const [text, opts, talked] of [['Handry şuna bak', { open: true }, false], ['şuna bak', { open: false }, false], ['peki şu ne', { open: true }, true], ['merhaba nasılsın', { open: false }, false]]) {
      const r = rig();
      if (talked) await r.warmUp(); else { r.sense.want('voice', 60000); await sleep(320); }
      const turns = r.turns.length;
      r.talk.prepare({ text, ...opts });
      await sleep(80);
      out.push(`${r.n.shots}${r.n.pointers}${r.n.warms}${r.n.talker}${r.turns.length - turns}`);
      r.stop();
    }
    return { ok: out.join(' ') === '11100 11100 11100 01100', note: `resim-imleç-ısıtma-konuşan-tur: ${out.join(' ')}` };
  });

  await check('Handry konuşurken adsız duyulan (kendi sesi olabilir) soğuk sayılır', async () => {
    const r = rig({ speaking: true });
    const s = r.talk.prepare({ text: 'Handry şuna bak', open: true });
    r.stop();
    return { ok: s.on && !s.hot && r.n.shots === 0 };
  });

  await check('Düz komut ("aşağı kaydır", "sağ") resim penceresinde de resim çektirmez; konuşma sürdükçe resim en çok ~1 sn\'de bir', async () => {
    const r = rig({ front: 'booth', d: { shot: 60 } });
    r.sense.want('voice', 60000);
    await sleep(320);
    for (const t of ['aşağı kaydır', 'sağ', 'sesi kıs', 'kaç']) r.talk.prepare({ text: t });
    await sleep(120);
    const plain = r.n.shots;
    for (let i = 0; i < 12; i++) { r.talk.prepare({ text: 'şu ne acaba söyler misin' }); await sleep(100); }
    const many = r.n.shots;
    r.stop();
    return { ok: plain === 0 && many === 2, note: `düz ${plain}, 1,2 sn'de ${many}` };
  });

  await check('Onay penceresi açıkken, "resimsiz çalış" modunda ve ayar kapalıyken resim hazırlanmaz', async () => {
    const card = rig({ dialog: true });
    card.talk.prepare({ text: 'şuna bak' });
    const off = rig({ mode: 'off' });
    off.talk.prepare({ text: 'şuna bak' });
    const no = rig({ on: false });
    const s = no.talk.prepare({ text: 'şuna bak' });
    await sleep(120);
    const n = [card, off, no].map(r => r.n.shots).join('');
    const p = [card, off, no].map(r => r.n.pointers).join('');
    for (const r of [card, off, no]) r.stop();
    return { ok: n === '000' && p === '010' && s.on === false && no.n.warms === 0, note: `resim ${n}, imleç ${p}` };
  });

  await check('Onay penceresi resim çekilirken açılırsa resim atılır', async () => {
    const r = rig();
    r.talk.prepare({ text: 'şuna bak' });
    await sleep(200);
    r.dialog = true;
    await sleep(500);
    r.dialog = false;
    const held = r.preparing.take();
    const got = await held.picture(async () => 'yeni');
    r.stop();
    return { ok: got === 'yeni' && held.how === 'failed', note: held.how };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // createPrepare on its own (a fake clock)

  const unit = ({ shotMs = 0, ...over } = {}) => {
    const u = { t: 1e6, front: { ...APPS.mail }, at: { x: 5, y: 5 }, shots: 0 };
    u.p = createPrepare({
      front: async () => (u.front ? { ...u.front } : null), cursor: async () => ({ ...u.at }), pointer: async () => ({ ...u.at, window: { app: 'A' } }),
      picture: async () => { u.shots++; if (shotMs) await sleep(shotMs); return { base64: `p${u.shots}` }; }, enabled: () => true, now: () => u.t, ...over
    });
    u.sign = async (wait = 20) => { u.p.sign({ hot: true, picture: () => true }); await sleep(wait); };
    u.pic = async endedAt => { const h = u.p.take({ endedAt }); if (!h) return 'null'; const got = await h.picture(async () => ({ base64: 'new' })); return `${got?.base64}:${h.how}`; };
    return u;
  };

  await check('Bayat: cümlenin sonundan 1,5 sn önceye kadar kullanılır, daha eskisi değil; toplam 3 sn\'yi geçen hiç; bir hazırlık bir kez', async () => {
    const out = [];
    for (const [later, end] of [[1400, null], [1600, null], [2500, 1300], [2500, 700], [3100, 1500]]) {
      const u = unit();
      await u.sign();
      u.t += later;
      out.push(await u.pic(end === null ? null : u.t - end));
    }
    const u = unit();
    await u.sign();
    out.push(await u.pic(), await u.pic());
    const want = 'p1:used new:old p1:used new:old null p1:used null';
    return { ok: out.join(' ') === want, note: `${out.join(' ')}\n(beklenen ${want})` };
  });

  await check('Başka pencere, yeni başlık, taşınmış pencere, bilinmeyen ön pencere: hazır resim kullanılmaz', async () => {
    const out = [];
    for (const change of [f => ({ ...f, windowId: 7 }), f => ({ ...f, window: 'Taslaklar' }), f => ({ ...f, bounds: { ...BOUNDS, X: 40 } }), () => null, f => ({ ...f, bundleId: 'studio.purpfox.foxie' })]) {
      const u = unit();
      await u.sign();
      u.front = change(u.front);
      out.push(await u.pic());
    }
    return { ok: out.join(' ') === 'new:window new:window new:window new:unsure new:unsure', note: out.join(' ') };
  });

  await check('Resim çekilirken pencere değişip geri gelse bile (resmin kendi penceresi başka) ya da çekim sonunda başkası öndeyse atılır', async () => {
    const other = unit({ picture: async () => ({ base64: 'x', mapping: { windowId: 7, pid: 10 } }) });
    await other.sign();
    const a = await other.pic();
    const moved = unit({ shotMs: 40 });
    await moved.sign(15);
    moved.front = { ...APPS.booth };
    await sleep(60);
    moved.front = { ...APPS.mail };
    const b = await moved.pic();
    return { ok: a === 'new:failed' && b === 'new:failed', note: `${a} · ${b}` };
  });

  await check('İmleç: yerindeyse hazır cevap, oynadıysa ya da pencere değiştiyse yenisi; yenisi hiç gelmezse boş', async () => {
    const run = async change => {
      const u = unit();
      await u.sign();
      change(u);
      const v = await u.p.take().pointer(async () => { await sleep(50); return { x: 99, y: 99 }; });
      return v?.x;
    };
    const same = await run(() => {});
    const moved = await run(u => { u.at = { x: 60, y: 5 }; });
    const win = await run(u => { u.front = { ...APPS.booth }; });
    const u = unit();
    await u.sign();
    u.at = { x: 60, y: 5 };
    const none = await u.p.take().pointer(async () => null);
    return { ok: same === 5 && moved === 99 && win === 99 && none === null, note: JSON.stringify({ same, moved, win, none }) };
  });

  await check('Resim gelmezse (Ekran Kaydı izni yok gibi) bir dakika yeniden denenmez; odadaki söz izlemenin oto hızını yükseltmez, Handry\'ye söylenen yükseltir', async () => {
    let asked = 0;
    const u = unit({ picture: async () => { asked++; return null; } });
    await u.sign(); u.t += 1000; await u.sign(); u.t += 30000; await u.sign();
    const few = asked;
    u.t += 30000; await u.sign();
    const r = rig();
    r.sense.setWatch({ on: true, perMinute: 'auto' });
    await sleep(320);
    r.talk.prepare({ text: 'akşama ne yesek', open: true });
    const cold = r.sense.rate().why;
    r.talk.prepare({ text: 'Handry merhaba', open: true });
    const hot = r.sense.rate().why;
    r.sense.setWatch({ on: false });
    r.stop();
    return { ok: few === 1 && asked === 2 && cold !== 'addressed' && hot === 'addressed', note: `${few}, ${asked} · ${cold} → ${hot}` };
  });

  await check('Ayar: voice.prepare varsayılan açık; JEVIS_PREPARE=off kapatır; pencere anahtarı Handry\'nin kendi penceresinde ve pencere yokken boş', () => {
    const on = prepareEnabled();
    process.env.JEVIS_PREPARE = 'off';
    const off = prepareEnabled();
    delete process.env.JEVIS_PREPARE;
    return { ok: on === true && off === false && frontKey(APPS.mail) && !frontKey({ ...APPS.mail, windowId: 0 }) && !frontKey({ ...APPS.mail, bundleId: 'studio.purpfox.foxie' }) };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Records, the bar

  await check('Kayıt: gecikme ve söz yolu satırında sadece sayı ve kod (waitMs, screenMs, picMs, prep); canlı sözler hiçbir yere yazılmaz', async () => {
    const r = rig();
    await r.warmUp();
    r.talk.prepare({ text: 'Handry gizlikelime şuna bak', open: true });
    await sleep(700);
    await r.talk.handle({ text: 'şuna bak', source: 'bar' }, () => {});
    const lat = r.talk.latency().recent.at(-1);
    usage.recordTalkRoute(r.routes.at(-1));
    usage.recordTalkRoute({ t: Date.now(), kind: 'pilot', prep: 'gizlikelime' });
    await usage.flushTalkRoutes();
    r.stop();
    const all = [];
    const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else all.push(fs.readFileSync(f, 'utf8')); } };
    walk(root);
    const lines = fs.readFileSync(path.join(root, 'talk', fs.readdirSync(path.join(root, 'talk'))[0]), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    const nums = ['waitMs', 'screenMs', 'picMs'].every(k => typeof lat[k] === 'number' && typeof lines[0][k] === 'number');
    return { ok: nums && PREP_CODES.includes(lat.prep) && lines[0].prep === 'used' && lines[1].prep === null && !all.some(t => /gizlikelime/.test(t)) && !JSON.stringify(r.talk.latency()).includes('gizlikelime'), note: JSON.stringify({ waitMs: lat.waitMs, screenMs: lat.screenMs, picMs: lat.picMs, prep: lat.prep }) };
  });

  await check('Çubuk: ilk tuşta hemen, sonra en çok saniyede bir, en yeni sözle; gönderince bekleyen iptal; kalemde ve konuşan kapalıyken yok', () => {
    const src = fs.readFileSync(path.join(ROOT, 'app', 'public', 'bar.js'), 'utf8').match(/const SIGN_MS = [\s\S]*?\nfunction sign\([\s\S]*?\n}\n/)[0];
    const c = { t: 5000, sent: [], timer: null, talk: { enabled: true }, pen: { on: false } };
    const sign = new Function('talk', 'pen', 'store', 'currentBrain', 'api', 'Date', 'setTimeout', 'clearTimeout', `${src}\nreturn sign;`)(
      c.talk, c.pen, { get: (k, d) => d }, () => 'claude-code', (url, o) => { c.sent.push([c.t, JSON.parse(o.body)]); return Promise.resolve(); }, { now: () => c.t },
      (fn, ms) => { c.timer = { fn, at: c.t + ms }; return c.timer; }, () => { c.timer = null; });
    const go = ms => { c.t += ms; if (c.timer && c.t >= c.timer.at) { const f = c.timer.fn; c.timer = null; f(); } };
    for (const w of ['ş', 'şu', 'şu n', 'şu ne', 'şu ne a']) { sign(w); go(300); }
    const typed = c.sent.map(([t, b]) => `${t}:${b.text}`).join(' ');
    sign('şu ne acaba', { now: true });
    const atOnce = c.sent.at(-1)[1].text === 'şu ne acaba' && c.sent.at(-1)[1].source === 'bar';
    const n = c.sent.length;
    c.pen.on = true; go(2000); sign('x');
    c.pen.on = false; c.talk.enabled = false; sign('y');
    return { ok: typed === '5000:ş 6200:şu ne' && atOnce && c.sent.length === n, note: typed };
  });
} finally {
  await sleep(50);
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('\nCümle sunucuya ulaşınca pilot.turn\'e kadar (uydurma gecikmeler: ön pencere 25, okuma 250, resim 500, imleç 90 ms):');
for (const r of table) console.log(`  ${r.name.padEnd(30)} önce ${String(r.before).padStart(4)} ms   sonra ${String(r.after).padStart(4)} ms   (${r.prep})`);
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
