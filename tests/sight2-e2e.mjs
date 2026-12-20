// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// S17, the picture balance and numbered candidates (core/sight.js, core/screen.js › visualWhy / pointsAt, core/talk.js ›
// pilotPath / chooseCandidate, core/candidates.js, core/tools.js › numbered, core/quick.js › sightRule, core/usage.js).
// Stand-ins only: a made-up pilot, pictures, screen, overlay and job starter in a throwaway Handry home. No model, no
// picture of the real screen, nothing drawn on it, no click, no sound.
//   - auto's reason table (each reason, and words that don't point), off / always / auto in the talk, an unchanged
//     picture skipped, 'new' once per window (and on a new session), 'miss' after a tool that didn't find a name;
//   - the voice rules and what they must not catch, sight.json over the config and the one run's setting over both;
//   - the routing record: img 0/1 and imgWhy as a code only;
//   - candidates: marks for LOW_CONFIDENCE (fake overlay), the file and its expiry, the tool's answer, the number /
//     ordinal answer clicking the right #id without the model and clearing the marks, left/right only with two, stale or
//     renumbered or another app → the pilot, the pilot's candidates line, no candidates → as before.
// Usage: node tests/sight2-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-sight2-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'on';
process.env.JEVIS_TEST_APP_RUNNING = '0';
for (const k of ['JEVIS_PILOT', 'JEVIS_PILOT_SCRIPT', 'JEVIS_TALKER_SCRIPT', 'JEVIS_PILOT_SIGHT', 'JEVIS_ACT']) delete process.env[k];
const CONFIG = path.join(root, 'config.json');
fs.writeFileSync(CONFIG, JSON.stringify({ voice: { mode: { conversationSeconds: 60, waitSeconds: 0.3 } }, pilot: { firstEventSec: 3 } }));

const { resetConfig, saveState } = await import('../core/config.js');
const { createTalk } = await import('../core/talk.js');
const { createTalker } = await import('../core/talker.js');
const { visualWhy, pointsAt, windowKey } = await import('../core/screen.js');
const { messageText } = await import('../core/pilot.js');
const sight = await import('../core/sight.js');
const cand = await import('../core/candidates.js');
const { quickStep } = await import('../core/quick.js');
const usage = await import('../core/usage.js');
const { numbered } = await import('../core/tools.js');
const { JevisError } = await import('../core/errors.js');
resetConfig();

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

const BIG = { X: 0, Y: 30, Width: 1200, Height: 800 };
const snap = (app, extra = {}) => ({ app, bundleId: '', window: '', lines: [], read: true, bounds: BIG, ...extra });
const RICH = ['[button] İptal', '[button] Kaydet', '[text area] — Adsız', '[pop-up] Yazı tipi', '[checkbox] Kalın',
  '"Toplantı notları: bütçe, takvim ve sorumlular bu hafta netleşecek."', '"Ali tasarımı cuma gününe kadar bitirecek; Ayşe testleri yazacak."',
  '"Bir sonraki toplantı salı saat on dörtte, ikinci katta yapılacak."', '"Notlar ortak klasöre kaydedilecek."'];
const PIC = (tag = 'A', app = 'TextEdit') => ({ base64: Buffer.from(`jpeg-${tag}`).toString('base64'), mimeType: 'image/jpeg', width: 1000, height: 667, app, window: app, mapping: { area: { x: 0, y: 0, w: 1, h: 1 }, image: { w: 1, h: 1 } } });

try {
  // ---------------------------------------------------------------------------------------------------------------
  // Pure: reasons, pointing words, the mode

  await check('auto nedenleri: asked, deictic, app, title, miss, new (oturumun ilk turu da), empty, few, thin; zengin metin penceresi ∅', () => {
    const te = snap('TextEdit', { window: 'Notlar', lines: RICH });
    const key = windowKey(te);
    const table = [
      [te, 'ne görüyorsun', null, 'asked'],
      [te, 'şu dosyayı aç', null, 'deictic'],
      [te, 'ayarlar nerede', null, 'deictic'],
      [te, 'hangisi indirilenler', null, 'deictic'],
      [te, 'soldakine tıkla', null, 'deictic'],
      [te, 'where is the save button', null, 'deictic'],
      [te, 'click that one', null, 'deictic'],
      [snap('Photo Booth', { bundleId: 'com.apple.PhotoBooth' }), 'fotoğraf çek', { lastWindow: null }, 'app'],
      [snap('Safari', { window: 'Lofi - YouTube', lines: RICH }), 'sesi kıs', { lastWindow: null }, 'title'],
      [te, 'ayarlara tıkla', { lastWindow: key, miss: true }, 'miss'],
      [te, 'kaydet', { lastWindow: null }, 'new'],
      [te, 'kaydet', { lastWindow: 'safari|' }, 'new'],
      [te, 'kaydet', { lastWindow: key }, ''],
      [te, 'kaydet', null, ''],
      [snap('Steam', { emptyApp: true, lines: ['[seen text] MAĞAZA'] }), 'x', { lastWindow: 'steam|' }, 'empty'],
      [snap('Hades', { lines: [] }), 'x', { lastWindow: 'hades|' }, 'few'],
      [snap('TextEdit', { window: 'Notlar', lines: RICH.slice(0, 6) }), 'kaydet', { lastWindow: key }, 'thin'],
      [snap('TextEdit', { window: 'Notlar', lines: RICH.slice(0, 6), bounds: { X: 0, Y: 0, Width: 500, Height: 400 } }), 'kaydet', { lastWindow: key }, ''],
      [snap('Finder', { read: false }), 'kaydet', { lastWindow: 'finder|' }, ''],
      [{}, 'kaydet', { lastWindow: null }, '']
    ];
    const bad = table.filter(([s, t, seen, want]) => visualWhy(s, t, seen) !== want).map(([s, t, seen, want]) => `${s.app || '-'} "${t}" ${JSON.stringify(seen)} → ${visualWhy(s, t, seen) || '∅'} (beklenen ${want || '∅'})`);
    return { ok: !bad.length, note: bad.join('\n') || `${table.length} satır` };
  });

  await check('Göstermeyen sözler deictic değil: "bu arada", "şu an", "bunu unutma", "bu akşam", "nerede kalmıştık", "that\'s it", "so that"…', () => {
    const no = ['bu arada sesi kıs', 'şu an ne çalıyor', 'bunu unutma: kahve severim', 'bunu kaydet', 'bu akşam ne yapıyoruz', 'dün nerede kalmıştık', "that's it thanks", 'so that works', 'merhaba nasılsın', 'sesi kıs', 'bu yüzden kapat', 'şu ana kadar iyi', 'which apps are open'];
    const yes = ['şu', 'bu dosyayı aç', 'şurada ne var', 'buradaki düğme', 'sağdakini seç', 'üstteki menü', 'alttaki satır', 'ortadakine bas', 'neresi bu', 'ekrandaki yazı', 'this one', 'on the left', 'which', 'over there'];
    const bad = [...no.filter(pointsAt).map(t => `göstermiyor bekleniyordu: ${t}`), ...yes.filter(t => !pointsAt(t)).map(t => `gösteriyor bekleniyordu: ${t}`)];
    return { ok: !bad.length, note: bad.join('\n') };
  });

  await check('Mod: varsayılan auto; config true/false → auto/off; sight.json config\'i yener; JEVIS_PILOT_SIGHT ikisini de', () => {
    const r = [];
    r.push(sight.sightMode());
    fs.writeFileSync(CONFIG, JSON.stringify({ pilot: { sight: false } })); resetConfig();
    r.push(sight.sightMode());
    fs.writeFileSync(CONFIG, JSON.stringify({ pilot: { sight: 'always' } })); resetConfig();
    r.push(sight.sightMode());
    sight.setSightMode('off');
    r.push(sight.sightMode());
    process.env.JEVIS_PILOT_SIGHT = 'always';
    r.push(sight.sightMode());
    delete process.env.JEVIS_PILOT_SIGHT;
    sight.setSightMode('auto');
    r.push(sight.sightMode());
    fs.rmSync(path.join(root, 'sight.json'), { force: true });
    fs.writeFileSync(CONFIG, JSON.stringify({ voice: { mode: { conversationSeconds: 60, waitSeconds: 0.3 } }, pilot: { firstEventSec: 3 } })); resetConfig();
    r.push(sight.sightMode());
    const want = ['auto', 'off', 'always', 'off', 'always', 'auto', 'auto'];
    return { ok: JSON.stringify(r) === JSON.stringify(want) && sight.normSight(true) === 'auto' && sight.normSight('x') === null, note: `${r.join(' ')} (beklenen ${want.join(' ')})` };
  });

  await check('Ses kuralları: her zaman / gerekince / resimsiz (ve İngilizceleri); izleme, video, "ekrana bak", sessiz mod çakışmıyor', () => {
    const want = {
      'her zaman ekrana bak': 'always', 'hep resimle bak': 'always', 'bundan sonra her zaman ekrana bak': 'always', 'always look at the screen': 'always',
      'gerekince bak': 'auto', 'otomatik bak': 'auto', 'gerektiğinde ekrana bak': 'auto', 'look when needed': 'auto',
      'resimsiz çalış': 'off', 'görüntüsüz devam et': 'off', 'work without pictures': 'off'
    };
    const others = { 'ekranı izle': 'watch', 'izleme hızı oto': 'watch', 'dakikada 60 bak': 'watch', 'sessiz mod aç': 'silent', 'şu videoyu izle': null, 'ekrana bak': null, 'ekrana bir bak': null, 'her zaman sesi kıs': null };
    const bad = [];
    for (const [t, m] of Object.entries(want)) { const q = quickStep(t); if (q?.route !== 'sight' || q.args.mode !== m) bad.push(`${t} → ${JSON.stringify(q)}`); }
    for (const [t, r] of Object.entries(others)) { const q = quickStep(t); if ((q?.route ?? null) !== r && !(r === null && q?.route !== 'sight')) bad.push(`${t} → ${JSON.stringify(q)} (beklenen ${r})`); }
    return { ok: !bad.length, note: bad.join('\n') };
  });

  await check('Kullanım kaydı: img 0/1 ve imgWhy sabit koddan; söz değil (diskte)', async () => {
    usage.recordTalkRoute({ t: Date.now(), kind: 'pilot', path: 'pilot', img: 1, imgWhy: 'deictic' });
    usage.recordTalkRoute({ t: Date.now(), kind: 'pilot', path: 'pilot', img: 0, imgWhy: 'kaydet düğmesi nerede' });
    await sleep(80);
    const dir = path.join(root, 'talk');
    const lines = fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
    const [a, b] = lines.slice(-2);
    const keys = lines.every(l => Object.keys(l).every(k => usage.TALK_KEYS.includes(k)));
    return { ok: a.img === 1 && a.imgWhy === 'deictic' && b.img === 0 && b.imgWhy === null && keys, note: JSON.stringify([a, b]) };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // The talk with a made-up pilot

  function fakeSpeaker() {
    const sp = { said: [] };
    sp.say = text => { sp.said.push(String(text)); };
    sp.stream = () => { let buf = ''; return { push: d => { buf += d; }, end: () => { if (buf.trim()) sp.said.push(buf.trim()); buf = ''; }, cancel: () => { buf = ''; } }; };
    sp.speaking = () => false;
    sp.hush = () => false;
    sp.recent = () => '';
    sp.lastSpokeAt = () => 0;
    sp.on = () => {};
    return sp;
  }
  function fakePilot() {
    const p = { calls: [], gen: 1, turns: 0, model: 'claude-sonnet-5-5', next: null };
    p.available = () => ({ ok: true });
    p.warm = () => true;
    p.keepWarmWhile = () => {};
    p.stop = () => {};
    p.add = () => false;
    p.interrupt = async () => false;
    p.sessionInfo = () => ({ gen: p.gen, turns: p.turns });
    p.turn = async (message, h = {}) => {
      p.calls.push(message);
      await sleep(2);
      p.turns++;
      const act = p.next;
      p.next = null;
      if (act === 'miss') {
        h.onTool?.({ name: 'mcp__handry__desktop_click', args: { target: 'Ayarlar' } });
        h.onToolResult?.({ name: 'mcp__handry__desktop_click', text: '"Ayarlar" Steam içinde bulunamadı (pencere ve menüler).', isError: true });
      }
      return { say: '', ignore: false, work: null, note: '', tools: [], firstMs: 2, firstToolMs: null, ms: 3, rounds: 1, interrupted: false, added: 0 };
    };
    return p;
  }
  const BLOCK = { finder: `Finder — "Ana"\n${RICH.join('\n')}`, te: `TextEdit — "Notlar"\n${RICH.join('\n')}`, safari: `Safari — "Haberler"\n${RICH.join('\n')}`, pb: 'Photo Booth — "Photo Booth"\n[button] Fotoğraf Çek' };
  const SNAP = { finder: () => snap('Finder', { window: 'Ana', lines: RICH }), te: () => snap('TextEdit', { window: 'Notlar', lines: RICH }), safari: () => snap('Safari', { window: 'Haberler', lines: RICH }), pb: () => snap('Photo Booth', { bundleId: 'com.apple.PhotoBooth', window: 'Photo Booth', lines: ['[button] Fotoğraf Çek'] }) };
  const fakeOverlay = () => { const o = { drawn: [], cleared: [], n: 0 }; o.draw = async d => { o.drawn.push(d); return `s${++o.n}`; }; o.clear = ids => { o.cleared.push(ids); }; return o; };

  function rig({ mode = 'auto', clock = null, picture = null, jobs = null } = {}) {
    const r = { pilot: fakePilot(), events: [], sights: 0, screen: 'te', routes: [], jobs: [], speaker: fakeSpeaker(), mode, tag: 'A', overlay: fakeOverlay() };
    const transport = async (message, { onDelta }) => { onDelta('IGNORE'); return { firstMs: 1, ms: 2 }; };
    r.talk = createTalk({
      talker: createTalker({ transport }),
      speaker: r.speaker,
      pilot: r.pilot,
      pilotActing: () => true,
      startJob: opts => { r.jobs.push(opts); return { done: Promise.resolve({ type: 'done', text: '"B" basıldı.', fast: true }), abort: () => {} }; },
      context: async ({ full } = {}) => ({ screen: SNAP[r.screen]().app, snap: SNAP[r.screen](), ...(full ? { screenFull: BLOCK[r.screen], screenAgeMs: 300, screenCheckedMs: 100, screenRead: true } : {}) }),
      dialogOpen: () => false,
      sight: async () => { r.sights++; return picture ? picture(r) : PIC(r.tag, SNAP[r.screen]().app); },
      sightMode: () => r.mode,
      rememberShot: () => {},
      talkLog: line => r.routes.push(line),
      candidates: { ...cand, clearCandidates: () => cand.clearCandidates({ overlay: r.overlay }) },
      ...(clock ? { now: clock } : {})
    });
    r.type = text => r.talk.handle({ text, source: 'bar' }, ev => r.events.push(ev));
    r.hear = (text, confidence = 0.9) => r.talk.handle({ text, source: 'voice', open: true, confidence }, ev => r.events.push(ev));
    r.last = () => r.pilot.calls.at(-1);
    r.img = () => (typeof r.last() === 'object' && r.last()?.images?.length ? 1 : 0);
    r.route = () => r.routes.at(-1);
    return r;
  }

  await check('auto: yeni pencere bir kez (pencere başına), aynı pencerede resim yok; geri dönünce yine; yeni oturumda yine; kayıtta img/imgWhy', async () => {
    const r = rig();
    const seq = [];
    const step = async (screen, text, tag) => { r.screen = screen; r.tag = tag; await r.type(text); seq.push(`${r.img()}${r.route().imgWhy || '-'}`); };
    await step('te', 'kaydet', 'A');      // first turn of the session: new
    await step('te', 'kaydet yine', 'A'); // same window: none
    await step('safari', 'kaydet', 'B');  // another window: new
    await step('safari', 'kaydet', 'B');  // none
    await step('te', 'kaydet', 'C');      // back: new again
    r.pilot.gen++; r.pilot.turns = 0;     // a new session
    await step('te', 'kaydet', 'C');      // new (the new session hasn't seen it)
    const want = ['1new', '0-', '1new', '0-', '1new', '1new'];
    return { ok: JSON.stringify(seq) === JSON.stringify(want), note: `${seq.join(' ')} (beklenen ${want.join(' ')})` };
  });

  await check('miss: araç adı bulamayınca sonraki turda resim (imgWhy miss), ondan sonra yok', async () => {
    const r = rig();
    await r.type('merhaba'); // new
    r.pilot.next = 'miss';
    await r.type('ayarlara tıkla');
    const during = r.img();
    r.tag = 'B';
    await r.type('dişli simgesi');
    const after = `${r.img()}${r.route().imgWhy}`;
    r.tag = 'C';
    await r.type('tamam');
    const then = `${r.img()}${r.route().imgWhy || '-'}`;
    return { ok: during === 0 && after === '1miss' && then === '0-', note: `${during} ${after} ${then}` };
  });

  await check('off: sorulsa da resim yok, sight hiç çağrılmıyor; always: her tur resim, aynı resim atlanır ("[Görüntü aynı]")', async () => {
    const off = rig({ mode: 'off' });
    await off.type('ne görüyorsun');
    await off.type('şu ne');
    const noPic = off.sights === 0 && off.img() === 0 && off.route().img === 0;
    const al = rig({ mode: 'always' });
    await al.type('kaydet');      // new (the reason is named when one holds)
    const a1 = `${al.img()}${al.route().imgWhy}`;
    await al.type('kaydet yine'); // same picture: skipped
    const a2 = `${al.img()}${al.route().imgWhy}${/\[Görüntü aynı/.test(messageText(al.last())) ? '=' : ''}`;
    al.tag = 'B';
    await al.type('bir daha');    // changed picture: attached, reason always
    const a3 = `${al.img()}${al.route().imgWhy}`;
    return { ok: noPic && a1 === '1new' && a2 === '0always=' && a3 === '1always', note: `off ${noPic} · ${a1} ${a2} ${a3}` };
  });

  await check('auto: "şunu görüyor musun"/"nerede" resmi hemen ister (asked/deictic); düz komut yok', async () => {
    const r = rig();
    await r.type('merhaba');
    await r.type('kaydet');
    const plain = r.img() === 0;
    r.tag = 'B';
    await r.type('ayarlar nerede');
    const d = `${r.img()}${r.route().imgWhy}`;
    r.tag = 'C';
    await r.type('kaydet düğmesini görüyor musun');
    const a = `${r.img()}${r.route().imgWhy}`;
    return { ok: plain && d === '1deictic' && a === '1asked', note: `${plain} ${d} ${a}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Numbered candidates

  const ALTS = [
    { id: 'd3', label: '[button] İndirilenler', p: 41, name: 'İndirilenler', frame: { x: 100, y: 200, w: 80, h: 24 } },
    { id: 'd9', label: '[row] İndirilenler', p: 38, name: 'İndirilenler', frame: { x: 400, y: 205, w: 120, h: 24 } },
    { id: 'd12', label: '[menu item] İndirilenler', p: 10, name: 'İndirilenler', frame: null }
  ];
  const lowErr = (alts = ALTS) => new JevisError('LOW_CONFIDENCE', 'Jev "indirilenler" için emin değil (%41). Adaylardan birini #id ile seçin.', { alternatives: alts, app: 'Finder', pid: 77 });
  const STATE_IDS = { d3: { name: 'İndirilenler', frame: ALTS[0].frame }, d9: { name: 'İndirilenler', frame: ALTS[1].frame }, d5: { name: 'Belgeler', frame: { x: 700, y: 210, w: 90, h: 24 } } };
  const setState = (ids = STATE_IDS) => saveState({ desktop: { pid: 77, app: 'Finder', window: 'Ana', texts: [], ids } });
  const file = () => path.join(root, 'candidates.json');

  await check('LOW_CONFIDENCE → yeri olan adaylara 1, 2 kutusu (sahte çizim), candidates.json, aracın cevabına "Marked … 1, 2"; yeri olmayan numara almaz', async () => {
    const o = fakeOverlay();
    const err = await numbered(lowErr(), { overlay: o, dialogOpen: () => false });
    const c = JSON.parse(fs.readFileSync(file(), 'utf8'));
    const ok = o.drawn.length === 2 && o.drawn[0].shape === 'box' && o.drawn[0].note === '1' && o.drawn[1].note === '2' && o.drawn[0].rect.x === 100 && o.drawn[0].color === 'violet'
      && c.app === 'Finder' && c.pid === 77 && c.items.map(i => `${i.n}=${i.id}`).join(',') === '1=d3,2=d9' && c.items[0].drawn === 's1'
      && /Adaylar:/.test(err.message) && /Ekranda 1, 2 diye numaralandı \(1 = #d3, 2 = #d9\)/.test(err.message) && err.code === 'LOW_CONFIDENCE';
    return { ok, note: err.message };
  });

  await check('İşaret yok: onay kartı açıkken, ayar kapalıyken (overlay.numberCandidates false), ikiden az yerli aday, LOW_CONFIDENCE değilse; hata aynen', async () => {
    cand.clearCandidates({ overlay: fakeOverlay() });
    const o = fakeOverlay();
    const e1 = await numbered(lowErr(), { overlay: o, dialogOpen: () => true });
    const e2 = await numbered(lowErr([ALTS[0], ALTS[2]]), { overlay: o, dialogOpen: () => false });
    const e3 = await numbered(new JevisError('NOT_FOUND', 'yok', { alternatives: ALTS }), { overlay: o, dialogOpen: () => false });
    fs.writeFileSync(CONFIG, JSON.stringify({ overlay: { numberCandidates: false } })); resetConfig();
    const e4 = await numbered(lowErr(), { overlay: o, dialogOpen: () => false });
    fs.writeFileSync(CONFIG, JSON.stringify({ voice: { mode: { conversationSeconds: 60, waitSeconds: 0.3 } }, pilot: { firstEventSec: 3 } })); resetConfig();
    const ok = o.drawn.length === 0 && !fs.existsSync(file()) && [e1, e2, e4].every(e => !/numaralandı/.test(e.message) && e.alternatives?.length) && e3.code === 'NOT_FOUND';
    return { ok, note: `çizim ${o.drawn.length}` };
  });

  await check('Süre ve temizlik: 30 sn sonra eski; dropCandidates (aracın sonraki tıklaması) çizimleri siler ve dosyayı kaldırır', async () => {
    const o = fakeOverlay();
    await cand.markCandidates(lowErr(), { overlay: o });
    const fresh = Boolean(cand.freshCandidates());
    const stale = cand.freshCandidates({ now: () => Date.now() + 31000 }) === null;
    const dropped = cand.dropCandidates({ overlay: o });
    const again = cand.dropCandidates({ overlay: o });
    return { ok: fresh && stale && dropped && !again && !fs.existsSync(file()) && JSON.stringify(o.cleared) === '[["s1","s2"]]', note: JSON.stringify(o.cleared) };
  });

  await check('Sıra cevapları: "iki", "2", "ikincisi", "ikinciye tıkla", "the second", "number two", "sonuncusu"; "soldaki" sadece iki yan yana adayda', () => {
    const two = [{ n: 1, id: 'd3', frame: ALTS[0].frame }, { n: 2, id: 'd9', frame: ALTS[1].frame }];
    const three = [...two, { n: 3, id: 'd5', frame: STATE_IDS.d5.frame }];
    const stacked = [{ n: 1, id: 'a', frame: { x: 100, y: 100, w: 80, h: 20 } }, { n: 2, id: 'b', frame: { x: 104, y: 300, w: 80, h: 20 } }];
    const table = [
      ['iki', two, 'd9'], ['2', two, 'd9'], ['ikincisi', two, 'd9'], ['ikinciye tıkla', two, 'd9'], ['the second one', two, 'd9'], ['number two', two, 'd9'],
      ['bir', two, 'd3'], ['birincisi', two, 'd3'], ['ilkine bas', two, 'd3'], ['sonuncusu', three, 'd5'], ['üç', three, 'd5'], ['üç', two, null],
      ['soldaki', two, 'd3'], ['sağdakine tıkla', two, 'd9'], ['the left one', two, 'd3'], ['soldaki', three, null], ['soldaki', stacked, null],
      ['bir saniye', two, null], ['ikisi de', two, null], ['kaydet', two, null], ['evet', two, null]
    ];
    const bad = table.filter(([t, items, want]) => (cand.pickCandidate(t, items)?.id ?? null) !== want).map(([t, items, want]) => `${t} (${items.length}) → ${cand.pickCandidate(t, items)?.id ?? null} (beklenen ${want})`);
    return { ok: !bad.length, note: bad.join('\n') };
  });

  await check('Numarayla cevap: doğru #id hızlı yoldan (model yok), işaretler silinir, sesli modda başarı sessiz; sohbet içinde adsız da', async () => {
    const r = rig();
    r.screen = 'finder';
    setState();
    await cand.markCandidates(lowErr(), { overlay: r.overlay });
    await r.type('ikincisi');
    const j = r.jobs.at(-1);
    const typed = r.pilot.calls.length === 0 && j?.fast === true && j.decision?.steps?.[0]?.decision?.args?.target === '#d9' && j.decision.steps[0].decision.route === 'press_named'
      && /İndirilenler/.test(j.command) && !fs.existsSync(file()) && JSON.stringify(r.overlay.cleared.at(-1)) === '["s1","s2"]';
    // voice, unnamed, inside the conversation (the typed turn a moment ago), low recognition confidence
    await cand.markCandidates(lowErr(), { overlay: r.overlay });
    await r.hear('bir', 0.2);
    const heard = r.jobs.at(-1)?.decision?.steps?.[0]?.decision?.args?.target === '#d3' && r.pilot.calls.length === 0 && r.speaker.said.length === 0;
    return { ok: typed && heard, note: JSON.stringify({ typed, heard, jobs: r.jobs.length, said: r.speaker.said }) };
  });

  await check('Eski / başka uygulama / yeniden numaralanmış adaylar → tek akıl; taze adaylarla başka söz → tek akılda "[Ekranda numaralı adaylar …]" satırı', async () => {
    let offset = 0;
    const r = rig({ clock: () => Date.now() + offset });
    setState();
    // another app in front (TextEdit, the candidates are Finder's): the pilot, no candidates line
    await cand.markCandidates(lowErr(), { overlay: r.overlay });
    await r.type('iki');
    const otherApp = r.jobs.length === 0 && r.pilot.calls.length === 1 && !/numaralı adaylar/.test(messageText(r.last()));
    // Finder in front: words other than a number → the pilot with the line
    r.screen = 'finder';
    await r.type('hangisi daha yeni');
    const line = /\[Ekranda numaralı adaylar: 1 = "İndirilenler", 2 = "İndirilenler"\]/.test(messageText(r.last())) && r.jobs.length === 0;
    // renumbered since (a read gave #d9 to something else): the pilot
    setState({ ...STATE_IDS, d9: { name: 'Masaüstü' } });
    await r.type('iki');
    const renumbered = r.jobs.length === 0 && r.pilot.calls.length === 3;
    setState();
    // 31 s later: stale → the pilot, no line
    offset = 31000;
    await r.type('iki');
    const stale = r.jobs.length === 0 && r.pilot.calls.length === 4 && !/numaralı adaylar/.test(messageText(r.last()));
    return { ok: otherApp && line && renumbered && stale, note: JSON.stringify({ otherApp, line, renumbered, stale }) };
  });

  await check('Taze aday yokken "ikincisine tıkla" eskisi gibi (sıra sözü ad değil: kural yakalamaz, tek akla gider), satır yok', async () => {
    cand.clearCandidates({ overlay: fakeOverlay() });
    const r = rig();
    await r.type('ikincisine tıkla');
    const q = quickStep('ikincisine tıkla');
    return { ok: q === null && r.jobs.length === 0 && r.pilot.calls.length === 1 && !/numaralı adaylar/.test(messageText(r.last())), note: JSON.stringify(q) };
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
