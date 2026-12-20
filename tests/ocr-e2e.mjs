// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Seen text: the words in a window that has no control list (Steam's page, games), read from its picture on this Mac
// (the helper's `ocr`: ScreenCaptureKit + Vision), clickable by name with no model ("Mağazaya tıkla").
//   - the helper (built into a temp folder) draws a Steam-like test picture (`ocr --make-fixture`) and reads it
//     (`ocr --image`): the three tabs far apart come as three items, in order and in place; Turkish letters; small text;
//   - tabs set close together ("MAĞAZA KÜTÜPHANE TOPLULUK", one line for Vision) carry each word's own box;
//   - Turkish folding: "Mağazaya" → MAĞAZA, "kütüphaneye" → KÜTÜPHANE, "Topluluğa" → TOPLULUK;
//   - with a fake helper: an empty window's read lists #t items; desktop_click "Mağazaya" clicks the item's middle
//     once (one capture, the cache), "#t2" too; a seen text wins over the same word in a menu unless "menü" is said;
//     a window with controls is never captured; an unchanged picture isn't recognized again; at most two a second;
//     a confirmation dialog blocks it; a word inside one long line ("KÜTÜPHANE" in Steam's tab row read as one line)
//     is clicked at the word, not the line's middle, and named by itself; #t1.2 clicks word 2; a whole-line target
//     still clicks the line; a word in a long prose line is never a sure hit;
//   - the screen sense: an empty app's block carries the seen lines (marked), at most once per 2 s.
// Nothing real is captured or clicked; no model is called.
// Usage: node tests/ocr-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-ocr-'));
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_TALKER = 'off';
fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });

const desktop = await import('../hands/desktop.js');
const { createScreenSense, screenBlock, seenLines } = await import('../core/screen.js');
const { pressTarget } = await import('../core/quick.js');
const { ROOT } = await import('../core/config.js');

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
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 24).join('\n            ')}` : ''}`);
}

// ---------------------------------------------------------------------------------------------------------------
// 1. The helper reads a picture (built from the source into a temp folder; bin/jevis-ax is not touched)

const helper = path.join(root, 'jevis-ax');
const fixture = path.join(root, 'steam.png');
let drawn = null;
let seen = null;
await check('Yardımcı derleniyor ve Steam benzeri test resmini çiziyor', () => {
  execFileSync('swiftc', ['-Onone', '-o', helper, path.join(ROOT, 'hands', 'ax-helper', 'main.swift')], { stdio: 'pipe' });
  drawn = JSON.parse(execFileSync(helper, ['ocr', '--make-fixture', fixture], { encoding: 'utf8' }));
  return { ok: fs.existsSync(fixture) && drawn.w === 1600 && drawn.drawn.length === 7, note: drawn.drawn.map(d => d.text).join(' · ') };
});

await check('Resimden okuma: uzak duran üç sekme ayrı öğe, sırayla ve yerinde; "Oyna"; Türkçe harfler; küçük yazı (11 pt)', () => {
  seen = JSON.parse(execFileSync(helper, ['ocr', '--image', fixture], { encoding: 'utf8' }));
  const names = seen.items.map(i => i.text);
  const at = t => seen.items.find(i => i.text === t);
  const near = (item, d) => item && Math.abs(item.x - d.x) <= 16 && Math.abs(item.y - d.y) <= 16;
  const tabs = ['MAĞAZA', 'KÜTÜPHANE', 'TOPLULUK'].map(at);
  const order = names.indexOf('MAĞAZA') < names.indexOf('KÜTÜPHANE') && names.indexOf('KÜTÜPHANE') < names.indexOf('TOPLULUK') && names.indexOf('TOPLULUK') < names.indexOf('Oyna');
  const small = seen.items.find(i => /çevrimiçi/.test(i.text));
  return {
    ok: tabs.every((t, i) => near(t, drawn.drawn[i])) && order && near(at('Oyna'), drawn.drawn[3]) && small && /Şu an/.test(small.text) && /Çağrı/.test(small.text) && seen.ms.recognize > 0,
    note: `${seen.items.map(i => `${i.text} @${Math.round(i.x)},${Math.round(i.y)}`).join(' | ')} · tanıma ${seen.ms.recognize} ms · diller ${seen.languages}`
  };
});

await check('Yakın duran sekmeler (tek satır "MAĞAZA KÜTÜPHANE TOPLULUK"): her kelimenin kendi kutusu, çizildiği yerde; "Kütüphaneye" kelimenin ortasına', () => {
  const row = drawn.drawn.find(d => d.text === 'MAĞAZA KÜTÜPHANE TOPLULUK');
  const onRow = seen.items.filter(i => Math.abs(i.y - row.y) <= 20);
  // the row's boxes: an item that is one word, or the words of an item of several
  const boxes = onRow.flatMap(i => (i.words?.length ? i.words : [i]));
  const fits = row.words.map(w => { const b = boxes.find(x => x.text === w.text); const cx = b && b.x + b.w / 2; return { w: w.text, ok: Boolean(b) && cx >= w.x && cx <= w.x + w.w, cx: cx && Math.round(cx) }; });
  const items = onRow.map((i, n) => ({ id: `t${n + 1}`, name: i.text, x: i.x, y: i.y, w: i.w, h: i.h, ...(i.words ? { words: i.words.map(w => ({ ...w })) } : {}) }));
  const top = desktop.rankSeen('Kütüphaneye', items)[0];
  const kw = row.words[1];
  const cx = top && top.item.x + top.item.w / 2;
  return {
    ok: fits.every(f => f.ok) && top && top.item.name === 'KÜTÜPHANE' && top.score >= 0.9 && cx >= kw.x && cx <= kw.x + kw.w,
    note: `satırda ${onRow.length} öğe (${onRow.map(i => `${i.text}${i.words ? ` [${i.words.length} kelime]` : ''}`).join(' | ')}) · ${fits.map(f => `${f.w} ${f.ok ? '✓' : '✗'} ${f.cx}`).join(' · ')} · Kütüphaneye → ${top?.item.name} ${top?.score} @${Math.round(cx)} (çizilen ${kw.x}–${kw.x + kw.w})`
  };
});

await check('Türkçe katlama: "Mağazaya" → MAĞAZA, "kütüphaneye" → KÜTÜPHANE, "Topluluğa" → TOPLULUK, "Kütüp" önek; ilgisiz kelime hiçbiri', () => {
  const items = seen.items.map((i, n) => ({ id: `t${n + 1}`, name: i.text }));
  const top = t => desktop.rankSeen(t, items)[0];
  const a = top('Mağazaya'), b = top('kütüphaneye'), c = top('Topluluğa'), d = top('Kütüp'), e = desktop.rankSeen('Ayarlar', items);
  return {
    ok: a.item.name === 'MAĞAZA' && a.score >= 0.9 && b.item.name === 'KÜTÜPHANE' && b.score >= 0.9 && c.item.name === 'TOPLULUK' && c.score >= 0.9 && d.item.name === 'KÜTÜPHANE' && d.score < 0.9 && e.length === 0,
    note: `${a.item.name} ${a.score} · ${b.item.name} ${b.score} · ${c.item.name} ${c.score} · Kütüp → ${d.item.name} ${d.score.toFixed(2)} · Ayarlar: ${e.length}`
  };
});

// ---------------------------------------------------------------------------------------------------------------
// 2. Hands with a fake helper: what is captured, what is clicked

const WORDS = [
  { text: 'MAĞAZA', x: 300, y: 80, w: 90, h: 20, confidence: 1 },
  { text: 'KÜTÜPHANE', x: 450, y: 80, w: 130, h: 20, confidence: 1 },
  { text: 'TOPLULUK', x: 620, y: 80, w: 120, h: 20, confidence: 1 },
  { text: 'V', x: 900, y: 80, w: 8, h: 10, confidence: 0.3 },
  { text: 'Oyna', x: 320, y: 300, w: 60, h: 24, confidence: 1 }
];
const fake = {
  calls: [],
  window: [], // the tree's window controls
  menus: [{ path: 'm.3.0.4', role: 'MenuItem', name: 'Mağaza', ctx: 'Görünüm', x: 0, y: 0, w: 0, h: 0 }],
  words: WORDS,
  hash: 'h1',
  windowId: 77,
  title: 'Steam'
};
const opt = (args, name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
desktop.useFakeHelper(args => {
  fake.calls.push(args);
  const base = { app: 'Steam', pid: 500, bundleId: 'com.valvesoftware.steam' };
  switch (args[0]) {
    case 'trusted': return { trusted: true, screenRecording: true };
    case 'apps': return { apps: [{ name: 'Steam', pid: 500, bundleId: 'com.valvesoftware.steam', active: true }] };
    case 'frontmost': return { ...base, window: fake.title, windowId: fake.windowId, bounds: { X: 200, Y: 40, Width: 1200, Height: 800 }, helperPid: 501 };
    case 'tree': {
      const onlyMenus = args.includes('--only-menus');
      const win = onlyMenus ? [] : fake.window;
      return { ...base, window: '', elements: [...win, ...(onlyMenus || args.includes('--menus') ? fake.menus : [])], texts: [], truncated: false, started: 1000, windowElements: win.length, waited: false };
    }
    case 'ocr': {
      if (opt(args, '--unless-hash') === fake.hash) return { ...base, windowId: fake.windowId, hash: fake.hash, unchanged: true, items: [], ms: { capture: 90, recognize: 0 } };
      return { ...base, windowId: fake.windowId, hash: fake.hash, items: fake.words, ms: { capture: 90, recognize: 300 } };
    }
    case 'hit': return { found: false };
    case 'click': return { ok: true };
    case 'press': return { ok: true, method: 'AXPress' };
    default: return { ok: true };
  }
});
const calls = name => fake.calls.filter(a => a[0] === name);
const reset = () => { fake.calls = []; };
const forget = () => sleep(1100); // the 1 s cache

await check('Düğmesiz pencere okunurken görüntüdeki yazılar #t öğeleri olarak geliyor (bir not satırıyla); düşük güvenli tek harf yok', async () => {
  reset();
  const r = await desktop.read({});
  const text = desktop.formatRead(r);
  const t = r.elements.filter(e => e.role === 'SeenText');
  return {
    ok: t.map(e => `${e.id}:${e.name}`).join(',') === 't1:MAĞAZA,t2:KÜTÜPHANE,t3:TOPLULUK,t4:Oyna' && /#t1 \[seen text\] MAĞAZA/.test(text) && /görüntüsünden okunan/.test(text) && calls('ocr').length === 1 && opt(calls('ocr')[0], '--window') === '77',
    note: text.split('\n').slice(3).join(' | ')
  };
});

await check('"Mağazaya tıkla": kural "Mağazaya" verir, tıklama yazının ortasına bir kez (önbellek: ikinci yakalama yok), uygulamanın pid\'iyle', async () => {
  const target = pressTarget('Mağazaya tıkla');
  reset();
  const r = await desktop.click(target);
  const clicks = calls('click');
  return {
    ok: target === 'Mağazaya' && clicks.length === 1 && clicks[0][1] === '345' && clicks[0][2] === '90' && opt(clicks[0], '--pid') === '500' && calls('ocr').length === 0 && calls('press').length === 0 && r.element.role === 'seen text',
    note: `hedef: ${target} · tıklama: ${clicks.map(a => a.join(' ')).join(' | ')} · yakalama: ${calls('ocr').length} · sonuç: ${JSON.stringify(r.element)}`
  };
});

await check('"#t2" ile tıklama: KÜTÜPHANE\'nin ortası', async () => {
  await desktop.read({});
  reset();
  await desktop.click('#t2');
  const c = calls('click')[0];
  return { ok: c && c[1] === '515' && c[2] === '90', note: c?.join(' ') };
});

await check('Aynı kelime menüde de var ("Görünüm > Mağaza"): ekrandaki yazı önce; "menü" denince menü öğesine basılıyor, görüntü okunmuyor', async () => {
  await forget();
  reset();
  await desktop.click('Mağaza');
  const seenFirst = calls('click').length === 1 && calls('press').length === 0;
  reset();
  await desktop.click('Mağaza menüsü');
  const menu = calls('press')[0];
  return { ok: seenFirst && menu?.[1] === 'm.3.0.4' && calls('ocr').length === 0 && calls('click').length === 0, note: `yazı: ${seenFirst} · menü: ${menu?.join(' ')} · yakalama: ${calls('ocr').length}` };
});

await check('Düğmeleri olan pencere hiç yakalanmıyor (okuma da tıklama da)', async () => {
  fake.window = ['Kaydet', 'Vazgeç', 'Mağaza', 'Ayarlar'].map((name, i) => ({ path: `w.0.${i}`, role: 'Button', name, x: 10 + 90 * i, y: 10, w: 80, h: 20 }));
  await forget();
  reset();
  const r = await desktop.read({});
  await desktop.click('Mağaza');
  const pressed = calls('press')[0];
  fake.window = [];
  return { ok: calls('ocr').length === 0 && !r.elements.some(e => e.role === 'SeenText') && pressed?.[1] === 'w.0.2', note: `yakalama: ${calls('ocr').length} · basılan: ${pressed?.join(' ')}` };
});

await check('Resim değişmemişse yeniden tanınmıyor (parmak izi); değişince tanınıyor', async () => {
  await forget();
  reset();
  const a = await desktop.seeText({});
  const passedHash = opt(calls('ocr')[0], '--unless-hash') === 'h1';
  fake.hash = 'h2';
  fake.words = [...WORDS, { text: 'İSTEK LİSTESİ', x: 800, y: 80, w: 140, h: 20, confidence: 1 }];
  const b = await desktop.seeText({ maxAgeMs: 0 });
  return { ok: passedHash && a.unchanged && a.items.length === 4 && !b.unchanged && b.items.some(i => i.name === 'İSTEK LİSTESİ'), note: `aynı resim: ${a.unchanged} (${a.items.length} öğe) · yeni resim: ${b.items.length} öğe` };
});

await check('Saniyede en çok iki yakalama (başka pencere de olsa arada ≥ 0,5 sn)', async () => {
  fake.windowId = 78; fake.title = 'Mağaza';
  const t0 = Date.now();
  await desktop.seeText({ maxAgeMs: 0 });
  fake.windowId = 79; fake.title = 'Kütüphane';
  await desktop.seeText({ maxAgeMs: 0 });
  const ms = Date.now() - t0;
  fake.windowId = 77; fake.title = 'Steam';
  return { ok: ms >= 450, note: `iki yakalama ${ms} ms'de` };
});

await check('Onay penceresi açıkken görüntü okunmuyor, tıklanmıyor', async () => {
  const file = path.join(process.env.JEVIS_HOME, 'confirming.json');
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, until: Date.now() + 60000 }));
  await forget();
  reset();
  let blocked = null;
  try { await desktop.seeText({}); } catch (e) { blocked = e.code; }
  const r = await desktop.read({});
  let clickBlocked = null;
  try { await desktop.click('Mağazaya'); } catch (e) { clickBlocked = e.code; }
  fs.rmSync(file);
  return { ok: blocked === 'WAIT_USER' && clickBlocked === 'WAIT_USER' && calls('ocr').length === 0 && !r.elements.length && calls('click').length === 0, note: `seeText: ${blocked} · okuma: ${r.elements.length} öğe · tıklama: ${clickBlocked}` };
});

// Steam's tab row read as one line (the user's log: "KÜTÜPHANE" clicked the line's middle, the wrong tab)
const LINE = { text: 'MAĞAZA KÜTÜPHANE TOPLULUK >R|<VAC', x: 300, y: 80, w: 560, h: 20, confidence: 0.5,
  words: [{ text: 'MAĞAZA', x: 300, y: 80, w: 90, h: 20 }, { text: 'KÜTÜPHANE', x: 410, y: 80, w: 130, h: 20 }, { text: 'TOPLULUK', x: 560, y: 80, w: 120, h: 20 }, { text: '>R|<VAC', x: 760, y: 80, w: 100, h: 20 }] };
const PROSE = { text: 'Bu oyunu kütüphane listene eklemek için buraya tıkla lütfen', x: 300, y: 400, w: 600, h: 20, confidence: 1,
  words: 'Bu oyunu kütüphane listene eklemek için buraya tıkla lütfen'.split(' ').map((t, i) => ({ text: t, x: 300 + i * 66, y: 400, w: 60, h: 20 })) };

await check('Tek satır okunan sekmeler: "KÜTÜPHANE" kelimenin ortasına (satırın ortasına değil), sonuçta sadece o kelime; "Topluluğa" da', async () => {
  fake.words = [LINE];
  fake.hash = 'h3';
  await forget();
  reset();
  const r = await desktop.click('KÜTÜPHANE');
  const c = calls('click')[0];
  reset();
  await forget();
  const r2 = await desktop.click('Topluluğa');
  const c2 = calls('click')[0];
  const text = desktop.formatOutcome(r);
  return {
    ok: c?.[1] === '475' && c?.[2] === '90' && r.element.name === 'KÜTÜPHANE' && /Öğe: "KÜTÜPHANE"/.test(text) && !/MAĞAZA/.test(text) && c2?.[1] === '620' && r2.element.name === 'TOPLULUK',
    note: `tıklama: ${c?.slice(1, 3).join(',')} (satırın ortası 580,90) · ${r.element.name} · Topluluğa: ${c2?.slice(1, 3).join(',')} ${r2.element.name}`
  };
});

await check('"#t1.2" ikinci kelimeye, "#t1" ve satırın tamamı satırın ortasına (bugünkü gibi)', async () => {
  await forget();
  await desktop.read({});
  reset();
  await desktop.click('#t1.2');
  const a = calls('click')[0];
  reset();
  await desktop.click('#t1');
  const b = calls('click')[0];
  reset();
  await forget();
  const r = await desktop.click('MAĞAZA KÜTÜPHANE TOPLULUK >R|<VAC');
  const c = calls('click')[0];
  let stale = null;
  try { await desktop.click('#t1.9'); } catch (e) { stale = e.code; }
  return { ok: a?.[1] === '475' && b?.[1] === '580' && c?.[1] === '580' && r.element.name === LINE.text && stale === 'STALE', note: `#t1.2: ${a?.[1]} · #t1: ${b?.[1]} · satır: ${c?.[1]} · #t1.9: ${stale}` };
});

await check('Uzun bir cümlenin içindeki kelime emin vuruş sayılmıyor (< 0,9); kısa satırdaki sayılıyor; ilgisiz kelime hiçbiri', () => {
  const items = [{ id: 't1', name: PROSE.text, words: PROSE.words }, { id: 't2', name: LINE.text, words: LINE.words }];
  const prose = desktop.rankSeen('kütüphane', [items[0]])[0];
  const tab = desktop.rankSeen('kütüphane', items)[0];
  const none = desktop.rankSeen('Ayarlar', items);
  fake.words = WORDS; fake.hash = 'h1';
  return { ok: prose && prose.score < 0.9 && prose.item.name === 'kütüphane' && tab.item.name === 'KÜTÜPHANE' && tab.item.id === 't2.2' && tab.score >= 0.9 && none.length === 0, note: `cümlede ${prose?.score} · satırda ${tab.item.id} ${tab.score} · Ayarlar ${none.length}` };
});

await check('Ad eşleştirme (nameScore): çoğul ve hal ekli sekmeler kelimesine emin vuruş; "Kaydet"→"Kaydetme"/"Kaydetmeden çık" ve "Sil"→"Silgi" değil; tam eşleşme bugünkü gibi', () => {
  const tabs = [{ id: 't1', name: LINE.text.replace(' >R|<VAC', ''), words: LINE.words.slice(0, 3) }];
  const plain = [{ id: 't1', name: 'Kaydetme' }, { id: 't2', name: 'Kaydetmeden çık', words: [{ text: 'Kaydetmeden', x: 0, y: 0, w: 90, h: 20 }, { text: 'çık', x: 100, y: 0, w: 30, h: 20 }] }, { id: 't3', name: 'Silgi' }, { id: 't4', name: 'Oyna' }];
  const sure = (t, items) => { const r = desktop.rankSeen(t, items)[0]; return r && r.score >= 0.9 ? r : null; };
  const rows = [
    ['kütüphanelere', sure('kütüphanelere', tabs), r => r?.item.name === 'KÜTÜPHANE' && r.item.id === 't1.2'],
    ['Kütüphaneye', sure('Kütüphaneye', tabs), r => r?.item.name === 'KÜTÜPHANE'],
    ['Mağazaya', sure('Mağazaya', tabs), r => r?.item.name === 'MAĞAZA' && r.item.id === 't1.1'],
    ['Topluluğa', sure('Topluluğa', tabs), r => r?.item.name === 'TOPLULUK' && r.item.id === 't1.3'],
    ['Kaydet', sure('Kaydet', plain), r => r === null],
    ['Sil', sure('Sil', plain), r => r === null],
    ['Oyna (tam)', desktop.rankSeen('Oyna', plain)[0], r => r?.item.id === 't4' && r.score === 1 && !r.whole],
    ['satırın tamamı', desktop.rankSeen('MAĞAZA KÜTÜPHANE TOPLULUK', tabs)[0], r => r?.item.id === 't1' && r.score === 1 && !r.whole]
  ];
  const bad = rows.filter(([, r, ok]) => !ok(r));
  return { ok: bad.length === 0, note: rows.map(([t, r, ok]) => `${ok(r) ? '✓' : '✗'} ${t} → ${r ? `${r.item.id} ${r.item.name} ${r.score}` : 'emin vuruş yok'}`).join(' · ') };
});

await check('Tıklama: "kütüphanelere" kelimenin ortasına modelsiz; "Kaydet" "Kaydetmeden çık" penceresinde tıklamıyor', async () => {
  fake.words = [LINE];
  fake.hash = 'h4';
  await forget();
  reset();
  const r = await desktop.click('kütüphanelere');
  const c = calls('click')[0];
  fake.words = [{ text: 'Kaydetmeden çık', x: 300, y: 200, w: 160, h: 20, confidence: 1, words: [{ text: 'Kaydetmeden', x: 300, y: 200, w: 110, h: 20 }, { text: 'çık', x: 420, y: 200, w: 40, h: 20 }] }];
  fake.hash = 'h5';
  await forget();
  reset();
  let err = null;
  try { await desktop.click('Kaydet'); } catch (e) { err = e.code; }
  const none = calls('click').length;
  fake.words = WORDS; fake.hash = 'h1';
  return { ok: c?.[1] === '475' && c?.[2] === '90' && r.element.name === 'KÜTÜPHANE' && none === 0 && err === 'NOT_FOUND', note: `kütüphanelere: ${c?.slice(1, 3).join(',')} ${r.element.name} · Kaydet: ${err}, ${none} tıklama` };
});

// ---------------------------------------------------------------------------------------------------------------
// 3. The screen sense: an empty app's block carries the seen lines

await check('Ekran bloğu: menü satırı, "[seen text]" satırları ve görüntüden okunduğunu söyleyen satır; uzun paragraf yok, en çok 40', async () => {
  let t = 100000;
  const asks = [];
  const words = [...WORDS.map(w => ({ ...w, name: w.text })), { name: 'Bu oyunu sevdiyseniz arkadaşlarınızın da sevebileceği benzer oyunlara göz atın, indirimde', x: 0, y: 400, w: 600, h: 20 },
    ...Array.from({ length: 60 }, (_, i) => ({ name: `Oyun ${i + 1}`, x: 10, y: 500 + i, w: 40, h: 12 }))];
  const front = { app: 'Steam', bundleId: 'com.valvesoftware.steam', pid: 500, window: 'Steam', helperPid: 501 };
  const sense = createScreenSense({
    frontmost: async () => ({ ...front }),
    read: async () => ({ app: 'Steam', bundleId: 'com.valvesoftware.steam', window: '', elements: [], texts: [] }),
    menuBar: async () => ['Steam', 'Görünüm'],
    seeText: async app => { asks.push([app, t]); return { items: words }; },
    now: () => t,
    timers: { setInterval: () => ({ unref() {} }), clearInterval() {}, setTimeout, clearTimeout }
  });
  sense.want('bar', 10 * 60 * 1000);
  await sense.tick();
  const s = sense.now();
  const seenCount = s.lines.filter(l => l.startsWith('[seen text]')).length;
  // a new title 1 s later: not read again yet (at most once per 2 s); 2.5 s later it is
  front.window = 'Steam — Kütüphane';
  t += 1000; await sense.tick();
  const after1 = asks.length;
  front.window = 'Steam — Mağaza';
  t += 1500; await sense.tick();
  return {
    ok: s.lines[0].startsWith('[Steam: pencerede okunabilir düğme yok') && /görüntüsünden okundu/.test(s.lines[1]) && s.lines.includes('[seen text] MAĞAZA') && s.lines.includes('[seen text] Oyna')
      && !s.lines.some(l => /sevdiyseniz/.test(l)) && seenCount === 40 && after1 === 1 && asks.length === 2 && screenBlock(s).includes('[seen text] KÜTÜPHANE'),
    note: `${s.lines.slice(0, 6).join(' | ')} … (${seenCount} yazı satırı) · okumalar: ${asks.length} (1 sn sonra ${after1})`
  };
});

await check('seenLines: tekrar yok, kısalar önce (okuma sırasıyla), uzun olan yer kalırsa', () => {
  const lines = seenLines([{ name: 'Uzun bir başlık burada, yirmi beşten uzun' }, { name: 'A' }, { name: 'a' }, { name: 'Bb' }], { max: 2 });
  return { ok: lines.join(',') === '[seen text] A,[seen text] Bb', note: lines.join(', ') };
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
