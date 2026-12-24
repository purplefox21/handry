// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// S16-A, the pilot's sight and a smaller context (core/screen.js › visualWhy / createSight / pointerLine, core/talk.js ›
// pilotPath, core/pilot.js › userContent). Stand-ins only: made-up screenshots, pointer, pilot, talker; a fake `claude`
// (tests/fixtures/fake-claude.mjs) for the image block. Throwaway Handry home; no model, no picture of the real
// screen, no mouse, no tools.
//   - the "is this window a picture" table and the "do the words ask about seeing" table;
//   - createSight: watch mode's kept picture when fresh and of the same window, a fresh one otherwise (≤ 1000 px, its
//     place not saved), none after the time limit or with a confirmation dialog open;
//   - the pointer line, and none when the pointer is slow;
//   - in the talk: a picture with the first turn for a visual window, none for a text window, "[Görüntü aynı]" for the
//     same picture next turn (its pixels still the last screenshot's); the unchanged screen block as one line, whole
//     again every 5th turn and on a new session; the ignore sign for words in the conversation (not typed, not cold),
//     at most once per 10 s;
//   - the image block reaching the fake claude through stream-json.
// Usage: node tests/sight-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-sight-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'on';
for (const k of ['JEVIS_PILOT', 'JEVIS_PILOT_SCRIPT', 'JEVIS_TALKER_SCRIPT', 'JEVIS_PILOT_SIGHT', 'JEVIS_ACT']) delete process.env[k];
// a long conversation window: unnamed words a moment after an exchange are "explicit"
fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ voice: { mode: { conversationSeconds: 60, waitSeconds: 0.3 } }, pilot: { firstEventSec: 3 } }));

const { resetConfig } = await import('../core/config.js');
const { createTalk } = await import('../core/talk.js');
const { createTalker } = await import('../core/talker.js');
const { visualWhy, asksToSee, createSight, pointerLine, pointerWithin } = await import('../core/screen.js');
const { stripMarks } = await import('../guard/untrusted.js');
const { createPilot, settings, userContent, messageText } = await import('../core/pilot.js');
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
const PIC = (tag = 'A') => ({ base64: Buffer.from(`jpeg-${tag}`).toString('base64'), mimeType: 'image/jpeg', width: 1000, height: 667, app: 'Photo Booth', window: 'Photo Booth', path: '' });

try {
  // ---------------------------------------------------------------------------------------------------------------
  // Pure tables

  await check('Görsel pencere tablosu: bilinen uygulamalar, tarayıcıda video/oyun başlığı, okunabilir düğmesiz ya da az düğmeli büyük pencere; metin penceresi değil', () => {
    const TEXTEDIT = ['[button] İptal', '[button] Kaydet', '[text area] — Adsız', '[pop-up] Yazı tipi', '[checkbox] Kalın', '"Merhaba"'];
    // (S17: a text window as a real read has it: its text too; the six short lines above are 'thin' in a 1200×800 window)
    const RICH = [...TEXTEDIT, '"Toplantı notları: bütçe, takvim ve sorumlular bu hafta netleşecek."', '"Ali tasarımı cuma gününe kadar bitirecek; Ayşe testleri yazacak."', '"Bir sonraki toplantı salı saat on dörtte, ikinci katta yapılacak."', '"Notlar ortak klasöre kaydedilecek."'];
    const table = [
      [snap('Photo Booth', { bundleId: 'com.apple.PhotoBooth', lines: ['[button] Fotoğraf Çek', '[button] Efektler', '[button] Görüntüle', '[button] Bir', '[button] İki'] }), '', 'app'],
      [snap('QuickTime Player'), '', 'app'],
      [snap('Fotoğraflar'), '', 'app'],
      [snap('Önizleme', { bundleId: 'com.apple.Preview' }), '', 'app'],
      [snap('VLC'), '', 'app'],
      [snap('IINA'), '', 'app'],
      [snap('Safari', { window: 'Rick Astley - Never Gonna Give You Up - YouTube', lines: TEXTEDIT }), '', 'title'],
      [snap('Google Chrome', { window: '2048', lines: TEXTEDIT }), '', 'title'],
      [snap('Safari', { window: 'Chess.com - Play Chess Online', lines: TEXTEDIT }), '', 'title'],
      [snap('Safari', { window: 'Gelen Kutusu - Gmail', lines: RICH }), '', ''],
      [snap('Steam', { emptyApp: true, lines: ['[seen text] MAĞAZA', '[seen text] KÜTÜPHANE'] }), '', 'empty'],
      [snap('Hades', { lines: [] }), '', 'few'],
      [snap('Hades', { lines: [], bounds: { X: 0, Y: 0, Width: 200, Height: 120 } }), '', ''],
      [snap('TextEdit', { lines: RICH }), '', ''],
      [snap('TextEdit', { lines: TEXTEDIT }), '', 'thin'],
      [snap('TextEdit', { lines: TEXTEDIT }), 'ne görüyorsun', 'asked'],
      [snap('TextEdit', { lines: TEXTEDIT }), 'Handry şunu görüyor musun', 'asked'],
      [snap('Finder', { read: false, lines: [] }), '', ''],
      [{}, 'kimi görüyorsun', 'asked'],
      [snap('Visual Studio Code', { lines: RICH }), 'sesi biraz kıs', '']
    ];
    const bad = table.filter(([s, t, want]) => visualWhy(s, t) !== want).map(([s, t, want]) => `${s.app || '-'} "${t}" → ${visualWhy(s, t) || '∅'} (beklenen ${want || '∅'})`);
    return { ok: !bad.length, note: bad.join('\n') || `${table.length} satır` };
  });

  await check('Görmeyi soran sözler: "görüyor musun", "ne görüyorsun", "kimi", "bu ne", "şuna bak", "see", "look"; sıradan komutlar değil', () => {
    const yes = ['Handry beni görüyor musun', 'ne görüyorsun', 'kimi görüyorsun şu an', 'bu ne', 'şu kim', 'şuna bak', 'ekrana bir bak', 'can you see me', 'what do you see', 'look at this', "what's this", 'kamerada kim var'];
    const no = ['sesi biraz kıs', "Safari'yi aç", 'bunu kaydet', 'mağazaya tıkla', 'bakalım ne olacak', 'yarın ne yapıyoruz'];
    const bad = [...yes.filter(t => !asksToSee(t)).map(t => `evet bekleniyordu: ${t}`), ...no.filter(t => asksToSee(t)).map(t => `hayır bekleniyordu: ${t}`)];
    return { ok: !bad.length, note: bad.join('\n') };
  });

  await check('İmleç satırı: uygulama › düğme; pencere; boş yer; şifre alanının değeri yazılmaz; bilinmiyorsa boş', () => {
    const sm = x => stripMarks(x); // (S20-G) the line comes marked as data
    const a = sm(pointerLine({ x: 640, y: 412.4, window: { app: 'Safari', title: '2048' }, control: { role: 'Button', name: 'Oyunu Başlatın' } }));
    const b = sm(pointerLine({ x: 10, y: 20, window: { app: 'Photo Booth', title: 'Photo Booth' }, control: null }));
    const c = sm(pointerLine({ x: 5, y: 5, window: null, control: null }));
    const d = sm(pointerLine({ x: 5, y: 5, window: { app: 'Mail', title: '' }, control: { role: 'TextField', subrole: 'SecureTextField', name: '', value: 'gizli123' } }));
    const ok = a === '[İmleç (640, 412): Safari — "2048" › "Oyunu Başlatın" düğmesinin üstünde]' && b === '[İmleç (10, 20): Photo Booth penceresinin üstünde]'
      && /masaüstünde/.test(c) && !/gizli/.test(d) && pointerLine(null) === '';
    return { ok, note: [a, b, c, d].join('\n') };
  });

  await check('pointerWithin: 150 ms içinde gelmeyen imleç yok sayılır', async () => {
    const t0 = Date.now();
    const slow = await pointerWithin(() => sleep(400).then(() => ({ x: 1, y: 2 })), 150);
    const ms = Date.now() - t0;
    const fast = await pointerWithin(async () => ({ x: 1, y: 2, window: null }), 150);
    return { ok: slow === null && ms < 300 && fast?.x === 1, note: `${ms} ms` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // createSight

  const sightRig = ({ reuse = null, shotMs = 5, dialog = false } = {}) => {
    const r = { shots: [], reuses: 0 };
    r.look = createSight({
      screenshot: async opts => { r.shots.push(opts); await sleep(shotMs); return { ...PIC('fresh'), mapping: { at: Date.now(), app: 'Photo Booth', pid: 9, windowId: 7, area: { x: 0, y: 30, w: 1200, h: 800 }, image: { w: 1000, h: 667 } } }; },
      reuse: (f, o) => { r.reuses++; r.reuseArgs = o; return reuse ? reuse(f) : null; },
      frontmost: async () => ({ app: 'Photo Booth', windowId: 7, bounds: BIG }),
      dialogOpen: () => (typeof dialog === 'function' ? dialog() : dialog)
    });
    return r;
  };

  await check('createSight: izleme resmi taze ve aynı pencereyse o kullanılır (yeni çekim yok)', async () => {
    const r = sightRig({ reuse: f => (f.windowId === 7 ? { ...PIC('kept'), at: Date.now() - 400 } : null) });
    const p = await r.look();
    return { ok: p?.reused === true && r.shots.length === 0 && r.reuseArgs?.maxAgeMs === 1500 && Buffer.from(p.base64, 'base64').toString() === 'jpeg-kept', note: JSON.stringify({ reused: p?.reused, shots: r.shots.length }) };
  });

  await check('createSight: izleme resmi yoksa (eski ya da başka pencere) yeni çekim: en çok 1000 px, yeri kaydedilmeden (remember: false), mapping ile', async () => {
    const r = sightRig();
    const p = await r.look();
    return { ok: p?.reused === false && r.shots.length === 1 && r.shots[0].max === 1000 && r.shots[0].remember === false && p.mapping?.image?.w === 1000, note: JSON.stringify(r.shots) };
  });

  await check('createSight: 900 ms içinde gelmeyen resim yok (metinle gider); onay penceresi açıkken hiç çekilmez', async () => {
    const r = sightRig({ shotMs: 1300 });
    const t0 = Date.now();
    const p = await r.look();
    const ms = Date.now() - t0;
    const d = sightRig({ dialog: true });
    const q = await d.look();
    return { ok: p === null && ms >= 850 && ms < 1150 && q === null && d.shots.length === 0 && d.reuses === 0, note: `${ms} ms · onayda çekim ${d.shots.length}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // The talk with a made-up pilot that knows its session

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
  /** A pilot that answers by the words: "ignore" in them → IGNORE, anything else → "-". gen / turns like core/pilot.js. */
  function fakePilot() {
    const p = { calls: [], gen: 1, turns: 0, model: 'claude-sonnet-5-5', alive: true };
    p.available = () => ({ ok: true });
    p.warm = () => true;
    p.keepWarmWhile = () => {};
    p.stop = () => {};
    p.add = () => false;
    p.interrupt = async () => false;
    p.sessionInfo = () => (p.alive ? { gen: p.gen, turns: p.turns } : null);
    p.turn = async message => {
      p.calls.push(message);
      await sleep(2);
      p.turns++;
      p.alive = true;
      const ignore = /IGNOREME/.test(messageText(message).split('\n').at(-1));
      return { say: '', ignore, work: null, note: '', tools: [], firstMs: 2, firstToolMs: null, ms: 3, rounds: 1, interrupted: false, added: 0 };
    };
    return p;
  }

  const TEXT_BLOCK = 'TextEdit — "Adsız"\n[button] İptal\n[button] Kaydet\n[text area] — Adsız\n[pop-up] Yazı tipi\n"Toplantı notları: bütçe, takvim ve sorumlular bu hafta netleşecek."\n"Ali tasarımı cuma gününe kadar bitirecek; Ayşe testleri yazacak."\n"Bir sonraki toplantı salı saat on dörtte, ikinci katta yapılacak."';
  const PB_BLOCK = 'Photo Booth — "Photo Booth"\n[button] Fotoğraf Çek';
  function rig({ screen = 'pb', pointerMs = 0, picture = () => PIC('A'), clock = null } = {}) {
    const r = { pilot: fakePilot(), events: [], remembered: [], sights: 0, screen, talkerCalls: [], speaker: fakeSpeaker() };
    r.block = () => (r.screen === 'pb' ? PB_BLOCK : r.screen === 'pb2' ? `${PB_BLOCK}\n"3, 2, 1"` : TEXT_BLOCK);
    r.snapOf = () => (r.screen.startsWith('pb') ? snap('Photo Booth', { bundleId: 'com.apple.PhotoBooth', window: 'Photo Booth', lines: r.block().split('\n').slice(1) }) : snap('TextEdit', { window: 'Adsız', lines: TEXT_BLOCK.split('\n').slice(1) }));
    const transport = async (message, { onDelta }) => { r.talkerCalls.push(message); onDelta('IGNORE'); return { firstMs: 1, ms: 2 }; };
    r.talk = createTalk({
      talker: createTalker({ transport }),
      speaker: r.speaker,
      pilot: r.pilot,
      pilotActing: () => true,
      startJob: () => ({ done: Promise.resolve({ type: 'done', text: 'ok' }), abort: () => {} }),
      context: async ({ full } = {}) => ({ screen: r.snapOf().app, snap: r.snapOf(), ...(full ? { screenFull: r.block(), screenAgeMs: 300, screenCheckedMs: 100, screenRead: true } : {}) }),
      dialogOpen: () => false,
      sight: async () => { r.sights++; return picture(); },
      rememberShot: m => r.remembered.push(m),
      pointer: async () => { if (pointerMs) await sleep(pointerMs); return { x: 300, y: 200, window: { app: r.snapOf().app, title: '' }, control: { role: 'Button', name: 'Fotoğraf Çek' } }; },
      ...(clock ? { now: clock } : {})
    });
    r.type = text => r.talk.handle({ text, source: 'bar' }, ev => r.events.push(ev));
    r.hear = text => r.talk.handle({ text, source: 'voice', open: true, confidence: 0.9 }, ev => r.events.push(ev));
    r.last = () => r.pilot.calls.at(-1);
    return r;
  }
  const PICTURE_PIC = { ...PIC('A'), mapping: { at: Date.now(), area: { x: 0, y: 30, w: 1200, h: 800 }, image: { w: 1000, h: 667 } } };

  await check('Görsel pencere (Photo Booth): ilk turda resim ekte (images + "[Görüntü: …]" satırı, piksel notu), yeri son ekran görüntüsü olur; imleç satırı blokta', async () => {
    const r = rig({ picture: () => PICTURE_PIC });
    await r.type('kaç kişi var');
    const m = r.last();
    const text = messageText(m);
    const ok = typeof m === 'object' && m.images?.length === 1 && m.images[0].mimeType === 'image/jpeg' && /\[Görüntü: Photo Booth/.test(text) && /desktop_click_at ve screen_draw/.test(text)
      && r.remembered.length === 1 && /\[İmleç \(300, 200\): Photo Booth › "Fotoğraf Çek" düğmesinin üstünde\]/.test(text) && /Ekranda şu an/.test(text);
    return { ok, note: text.split('\n').filter(l => /Görüntü|İmleç/.test(l)).join('\n') };
  });

  await check('Metin penceresi (TextEdit): ilk turda pencere yeni diye bir kez resim (S17); sonra resim yok, sight sorulmuyor, mesaj düz yazı; "ne görüyorsun" denirse resim gelir', async () => {
    const r = rig({ screen: 'text', picture: () => PIC('T') });
    await r.type('merhaba');
    const first = typeof r.last() === 'object' && /ilk kez görüyorsun/.test(messageText(r.last())) && r.sights === 1;
    await r.type('bunu kaydet');
    const plain = typeof r.last() === 'string' && r.sights === 1;
    await r.type('ne görüyorsun');
    const asked = /sözler görmeyi soruyor/.test(messageText(r.last())) && r.sights === 2;
    return { ok: first && plain && asked, note: `ilk ${first}, düz ${plain}, sorunca ${asked}, sight ${r.sights}` };
  });

  await check('Aynı resim üst üste: ikinci turda resim yok, "[Görüntü aynı …]"; değişen resim yine ekte; resimsiz turdan sonra yine ekte', async () => {
    let tag = 'A';
    const r = rig({ picture: () => ({ ...PIC(tag), mapping: { area: { x: 0, y: 0, w: 1, h: 1 }, image: { w: 1, h: 1 } } }) });
    await r.type('kaç kişi var');
    const first = r.last().images?.length === 1;
    await r.type('şimdi kaç kişi');
    const second = typeof r.last() === 'string' && /\[Görüntü aynı/.test(r.last());
    tag = 'B';
    await r.type('ya şimdi');
    const third = r.last().images?.length === 1;
    // (S17) another window: a picture because it is new to the session; the next turn there has no reason: none
    r.screen = 'text';
    tag = 'C';
    await r.type('bunu kaydet');
    const fourth = r.last().images?.length === 1;
    await r.type('bunu da kaydet');
    const none = typeof r.last() === 'string';
    r.screen = 'pb';
    await r.type('tekrar bak');
    const sixth = r.last().images?.length === 1;
    return { ok: first && second && third && fourth && none && sixth && r.remembered.length === 5, note: JSON.stringify({ first, second, third, fourth, none, sixth, remembered: r.remembered.length }) };
  });

  await check('İmleç yavaşsa (500 ms) satır yok ve tur beklemiyor', async () => {
    const r = rig({ screen: 'text', pointerMs: 500 });
    const t0 = Date.now();
    await r.type('bunu kaydet');
    const ms = Date.now() - t0;
    return { ok: !/İmleç/.test(messageText(r.last())) && ms < 450, note: `${ms} ms` };
  });

  await check('Değişmeyen ekran bloğu tek satır ("[Ekran aynı: …]"); en geç her 5. turda ve yeni oturumda yine tam; değişince tam', async () => {
    const r = rig({ screen: 'text' });
    const kinds = [];
    const kind = () => (/\[Ekran aynı: TextEdit — Adsız; değişen yok\]/.test(messageText(r.last())) ? 'S' : /Ekranda şu an/.test(messageText(r.last())) ? 'F' : '?');
    for (let i = 0; i < 7; i++) { await r.type(`bunu kaydet ${i}`); kinds.push(kind()); }
    // a rotation (a new session process): whole again, then short
    r.pilot.gen++;
    r.pilot.turns = 0;
    await r.type('bunu kaydet r1'); kinds.push(kind());
    await r.type('bunu kaydet r2'); kinds.push(kind());
    // no session running (idle stop): whole
    r.pilot.alive = false;
    await r.type('bunu kaydet r3'); kinds.push(kind());
    // the screen changed: whole
    r.screen = 'pb';
    await r.type('bunu kaydet r4'); kinds.push(kind());
    const want = 'FSSSSFSFSFF';
    return { ok: kinds.join('') === want, note: `${kinds.join('')} (beklenen ${want})` };
  });

  await check('IGNORE işareti: sohbet içinde adsız söz → çubukta "Duydum; bana söylenmedi sandım." (söylenmez), 10 sn\'de bir; yazılan → "anlayamadım"; soğuk adsız söz sessiz', async () => {
    let offset = 0;
    const r = rig({ screen: 'text', clock: () => Date.now() + offset });
    const signs = () => r.events.filter(e => e.sign === 'ignored');
    // cold unnamed speech (no conversation yet): the doorkeeper says IGNORE, nothing shows
    await r.hear('akşam ne yesek IGNOREME bence');
    const cold = signs().length === 0 && r.pilot.calls.length === 0;
    // a conversation starts (typed), then unnamed words inside it the pilot ignores
    await r.type('merhaba');
    await r.hear('bu sana değildi IGNOREME');
    const one = signs().length === 1 && signs()[0].phase === 'note' && signs()[0].text === 'Duydum; bana söylenmedi sandım.';
    await r.hear('bu da sana değildi IGNOREME');
    const limited = signs().length === 1;
    offset += 11000;
    await r.type('selam');
    await r.hear('yine sana değil IGNOREME');
    const again = signs().length === 2;
    // typed and ignored: the old "anlayamadım" line, no sign
    offset += 11000;
    await r.type('IGNOREME');
    const typed = signs().length === 2 && r.events.some(e => e.type === 'done' && e.kind === 'unclear');
    const quiet = !r.speaker.said.some(t => /Duydum/.test(t));
    return { ok: cold && one && limited && again && typed && quiet, note: JSON.stringify({ cold, one, limited, again, typed, signs: signs().length }) };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // core/pilot.js: the image block through stream-json

  await check('userContent / messageText: { text, images } → image blokları + yazı; düz yazı aynen', () => {
    const c = userContent({ text: 'Duyulan: "ne görüyorsun"', images: [{ base64: 'QUJD', mimeType: 'image/jpeg' }] });
    const ok = Array.isArray(c) && c[0].type === 'image' && c[0].source.type === 'base64' && c[0].source.media_type === 'image/jpeg' && c[0].source.data === 'QUJD'
      && c[1].type === 'text' && userContent('selam') === 'selam' && userContent({ text: 'x', images: [] }) === 'x' && messageText(c) === 'Duyulan: "ne görüyorsun"';
    return { ok, note: JSON.stringify(c).slice(0, 200) };
  });

  await check('Ayar: pilot.sight varsayılan auto (S17), JEVIS_PILOT_SIGHT=off kapatır; maxContextTokens 70000', () => {
    const on = settings().sight;
    process.env.JEVIS_PILOT_SIGHT = 'off';
    const off = settings().sight;
    delete process.env.JEVIS_PILOT_SIGHT;
    return { ok: on === 'auto' && off === 'off' && settings().maxContextTokens === 70000, note: `${on} / ${off} / ${settings().maxContextTokens}` };
  });

  await check('Sahte claude: resimli mesaj stream-json image bloğu olarak gidiyor, söz satırı eşleşiyor, tohum yazının başında', async () => {
    const FAKE = path.join(ROOT, 'tests', 'fixtures', 'fake-claude.mjs');
    fs.chmodSync(FAKE, 0o755);
    const LOG = path.join(root, 'fake.jsonl');
    const MCP = path.join(root, 'mcp.json');
    fs.writeFileSync(MCP, '{"mcpServers":{}}');
    process.env.FAKE_CLAUDE_LOG = LOG;
    process.env.FAKE_CLAUDE_SCRIPT = JSON.stringify([['ne görüyorsun', [{ say: 'Bir kişi görüyorum.' }]]]);
    process.env.JEVIS_PILOT = 'on';
    const pilot = createPilot({ transport: null, bin: FAKE, mcpConfig: MCP, seed: () => '[Önceki konuşma: TOHUM]' });
    try {
      const jpeg = Buffer.alloc(2048, 7).toString('base64');
      const out = await pilot.turn({ text: '[Nasıl geldi: çubuğa yazıldı]\nYazılan: "ne görüyorsun"', images: [{ base64: jpeg, mimeType: 'image/jpeg' }] });
      const info = pilot.sessionInfo();
      const lines = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(l => l.msg);
      const m = lines[0];
      const ok = out.say === 'Bir kişi görüyorum.' && m?.images?.length === 1 && m.images[0].media_type === 'image/jpeg' && m.images[0].bytes === 2048 && /^\[Önceki konuşma: TOHUM\]/.test(m.msg)
        && info?.gen === 1 && info.turns === 1;
      return { ok, note: `"${out.say}" · ${JSON.stringify(m?.images)} · ${JSON.stringify(info)}` };
    } finally {
      pilot.stop();
      delete process.env.JEVIS_PILOT;
    }
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
