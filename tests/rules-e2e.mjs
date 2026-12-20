// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Sure rules from the user's voice session of 17 December 2026, decisions only:
//   1. "Okay kütüphanelere bir tıkla bakalım": a press with spoken filler around it (and what is never a press);
//   2. a spoken name with plural and case endings fits the control's name ("kütüphanelere" → KÜTÜPHANE), another
//      word with a short tail does not ("Kaydet" ≠ "Kaydetme", "Sil" ≠ "Silgi");
//   3. "pencereleri kapat": every window of the front app (⌥⌘W), never looped, never a trigger;
//   4. "Google Chrome'dan 2024 oyununu aç": a Google search in that browser, not YouTube because a YouTube video
//      happened to be in front;
//   5. (17 December, afternoon) "Bim IT tracker var ya ona tıkla": the pointing words around the name are dropped;
//      "Kaydı aşağı kaydır kay" is "aşağı kaydır".
// A made-up Mac in a throwaway home, no Jev (JEVIS_JEV=off), stand-in tools: nothing is opened, clicked or pressed.
// Usage: node tests/rules-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-rules-'));
const HOMEDIR = path.join(root, 'home');
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_INDEX_HOME = HOMEDIR;
process.env.JEVIS_APP_DIRS = path.join(root, 'Applications');
process.env.JEVIS_CLAUDE_PROJECTS_DIR = path.join(HOMEDIR, '.claude', 'projects');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';

const mk = p => fs.mkdirSync(p, { recursive: true });
const APPS = [['Steam', 'com.valvesoftware.steam'], ['Safari', 'com.apple.Safari'], ['Google Chrome', 'com.google.Chrome'], ['Finder', 'com.apple.finder'],
  ['Spotify', 'com.spotify.client'], ['System Settings', 'com.apple.systempreferences'], ['Calculator', 'com.apple.calculator']];
for (const [name, id] of APPS) {
  mk(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents'));
  fs.writeFileSync(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents', 'Info.plist'), `<?xml version="1.0"?><plist><dict><key>CFBundleIdentifier</key>\n<string>${id}</string></dict></plist>`);
}
for (const d of ['Desktop/gezi', 'Documents', 'Downloads']) mk(path.join(HOMEDIR, d));

const computer = await import('../core/computer.js');
const quick = await import('../core/quick.js');
const router = await import('../core/router.js');
const nojev = await import('../core/nojev.js');
const { seenScore } = await import('../hands/desktop.js');

let passed = 0;
let total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 30).join('\n            ')}` : ''}`);
}

const STEAM = { app: 'Steam', bundleId: 'com.valvesoftware.steam', pid: 3, window: 'Steam' };
const CHROME_YT = { app: 'Google Chrome', bundleId: 'com.google.Chrome', pid: 4, window: 'Enis Kirazoğlu GTA videosu - YouTube - Google Chrome' };

/** Stand-in tools: every call is written down; an opened app comes to the front (a browser keeps its page). */
function fakeTools(front) {
  const t = { calls: [], front };
  t.callTool = async (name, args) => {
    t.calls.push({ name, args });
    if (name === 'desktop_open_app') t.front = args.name === t.front?.app ? t.front : { app: args.name, bundleId: APPS.find(([n]) => n === args.name)?.[1] || 'x', pid: 9, window: '' };
    return { content: [{ type: 'text', text: `ok ${name}` }] };
  };
  t.frontmost = async () => t.front;
  return t;
}
async function run(text, front) {
  const tools = fakeTools(front);
  router.useFakes(tools);
  try { return { out: await router.tryFast(text, () => {}), calls: tools.calls }; } finally { router.useFakes(null); }
}
const q = text => quick.quickStep(text, {});

try {
  await check('Dizin uydurma Mac\'ten kuruluyor (Steam, Chrome, Safari…)', async () => {
    const index = await computer.buildIndex({ reason: 'test' });
    return { ok: index.apps.length === APPS.length, note: `${index.apps.length} uygulama` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 1. Pressing a named control with spoken filler around it

  await check('1. Dolgu sözlerle basma: "Okay kütüphanelere bir tıkla bakalım" → press_named kütüphanelere; olmayanlar yakalanmaz', async () => {
    const YES = [
      ['Okay kütüphanelere bir tıkla bakalım', 'kütüphanelere'], ['Kütüphaneye tıkla', 'Kütüphaneye'], ['tamam Mağazaya bir tıklasana', 'Mağazaya'],
      ['hadi ayarlara tıkla lütfen', 'ayarlara'], ['peki oyunlara bir bas bakalım', 'oyunlara'], ['okey şu Kütüphane\'ye tıkla', 'Kütüphane'],
      ['kanka şuradaki Kütüphane sekmesine tıkla bakalım', 'Kütüphane'], ['bro Topluluğa tıkla ya', 'Topluluğa'], ['şimdi Mağaza\'ya bir tıkla bakayım', 'Mağaza'],
      ['şuna Kütüphane\'ye bas', 'Kütüphane'],
      // as before
      ['Kaydet\'e bas', 'Kaydet'], ['Export düğmesine bir tıklar mısın', 'Export'], ['Tamam düğmesine bas', 'Tamam'], ['Evet düğmesine bas', 'Evet'],
      ['Tamam tıkla', 'Tamam'], ['Gönder\'e bas', 'Gönder'], ['click Export', 'Export'], ['New Session\'a tıkla', 'New Session'],
      // a name with a number or a place word and another word is still a name; a bare number is a key
      ['2. Bölüm\'e tıkla', '2. Bölüm'], ['İlk Adım düğmesine bas', 'İlk Adım'], ['Sonraki düğmesine bas', 'Sonraki'], ['7\'ye bas', '7'],
      // English fillers right before the verb
      ['okay just click library', 'library'], ['ok click Library please', 'Library'], ['now press Save', 'Save'], ['Now Playing\'e tıkla', 'Now Playing']
    ];
    const NO = [
      'Kütüphaneye tıklama', 'kütüphaneye tıkladın mı', 'neden kütüphaneye tıkladın', 'kütüphaneye tıklar mısın?', 'sonra kütüphaneye tıkla', 'daha sonra Mağaza\'ya bas',
      'yarın sabah kütüphaneye tıkla', 'mesajı gönder tıkla', 'dosyayı sil butonuna bas', 'bunu arkadaşıma paylaş tıkla', 'şuna tıkla', 'bir tıkla bakalım', 'okay bir tıkla',
      'şu düğmeye bas', 'tamam bakalım', 'kütüphaneye bir bakalım',
      // places in a list, not names: the talker / worker (they see the screen)
      'İkincisine tıkla bakalım', 'ilkine tıkla', 'birincisine bas', 'üçüncüsüne tıkla', 'onuncusuna tıkla', 'sonuncusuna tıkla', 'ikinci sonuca tıkla', 'ilk klasöre tıkla',
      'en üsttekine tıkla', 'alttakine tıkla', 'ikinci düğmeye bas', 'click the second one', 'click first result', 'tap the last one',
      'don\'t click library', 'click it', 'okay click it', 'can you click library?', 'okay click', 'why did you click library'
    ];
    const bad = [];
    for (const [s, target] of YES) { const r = q(s); if (r?.route !== 'press_named' || r.args.target !== target) bad.push(`"${s}" → ${JSON.stringify(r)}`); }
    for (const s of NO) { const r = q(s); if (r?.route === 'press_named') bad.push(`yakalanmamalıydı: "${s}" → ${JSON.stringify(r)}`); }
    // "Sağa bas" stays a direction
    if (q('Sağa bas')?.route !== 'direction') bad.push(`"Sağa bas" → ${JSON.stringify(q('Sağa bas'))}`);
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${YES.length} basma, ${NO.length} yakalanmayan` };
  });

  await check('1. Uçtan uca (uydurma araçlar): Steam önde, "Okay kütüphanelere bir tıkla bakalım" → tek desktop_click, modelsiz', async () => {
    const { out, calls } = await run('Okay kütüphanelere bir tıkla bakalım', STEAM);
    return { ok: out.handled && out.via === 'rules' && calls.length === 1 && calls[0].name === 'desktop_click' && calls[0].args.target === 'kütüphanelere', note: `${JSON.stringify(calls)} · ${out.text}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 2. Names with endings

  await check('2. Ad eşleme: çoğul + hal eki aynı ad (≥ 0,9, modelsiz); kısa kuyruklu başka kelime eşleşmez', async () => {
    const FITS = [['kütüphanelere', 'KÜTÜPHANE'], ['kütüphanelere', 'Kütüphane'], ['Kütüphaneye', 'KÜTÜPHANE'], ['ayarlara', 'Ayarlar'], ['oyunlara', 'Oyunlar'],
      ['oyunlara', 'Oyun'], ['Mağazaya', 'MAĞAZA'], ['Topluluğa', 'TOPLULUK'], ['ayarlarından', 'Ayarlar'], ['kütüphanelerde', 'Kütüphane'], ['oyun', 'Oyunlar'],
      ['Profilime', 'Profil'], ['Kitabı', 'Kitap']];
    const NOT = [['Kaydet', 'Kaydetme'], ['Kaydetme', 'Kaydet'], ['Sil', 'Silgi'], ['Silgi', 'Sil'], ['Kaydet', 'Kaydetmeden çık'], ['Oyna', 'Oynat'], ['Ara', 'Araba'],
      ['Kart', 'Kartal'], ['Yayınla', 'Yayınlama']];
    const bad = [];
    for (const [a, b] of FITS) { const s = nojev.nameScore(a, b); if (s < 0.9) bad.push(`${a} ↔ ${b}: ${s}`); }
    for (const [a, b] of NOT) { const s = nojev.nameScore(a, b); if (s >= 0.6) bad.push(`eşleşmemeli: ${a} ↔ ${b}: ${s}`); }
    // the seen-text matcher the desktop hands use today fits the plural forms too
    for (const [a, b] of [['kütüphanelere', 'KÜTÜPHANE'], ['ayarlara', 'Ayarlar'], ['oyunlara', 'Oyunlar'], ['oyunlara', 'Oyun']]) { const s = seenScore(a, b); if (s < 0.9) bad.push(`seenScore ${a} ↔ ${b}: ${s}`); }
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${FITS.length} eşleşen, ${NOT.length} eşleşmeyen` };
  });

  await check('2. Jev\'siz öğe seçimi: "kütüphanelere" KÜTÜPHANE\'yi emin seçer; "Kaydet" tek başına Kaydetme\'yi, "Sil" Silgi\'yi seçmez', async () => {
    const tabs = ['[button] MAĞAZA', '[button] KÜTÜPHANE', '[button] TOPLULUK', '[button] purplefox'];
    const a = nojev.pickElement('Click or press: kütüphanelere', tabs);
    const b = nojev.pickElement('Click or press: Ayarlara', ['[button] Ayarlar', '[button] Yardım', '[button] Çıkış']);
    const c = nojev.pickElement('Click or press: oyunlara', ['[tab] Oyunlar', '[tab] Arkadaşlar', '[tab] Mağaza']);
    const d = nojev.pickElement('Click or press: Kaydet', ['[button] Kaydetme', '[button] İptal']);
    const e = nojev.pickElement('Click or press: Sil', ['[button] Silgi', '[button] Kalem']);
    const f = nojev.pickElement('Click or press: Kaydet', ['[button] Kaydet', '[button] Kaydetme']);
    const sure = p => p.index !== null && p.confidence >= 0.86;
    const ok = sure(a) && a.index === 1 && sure(b) && b.index === 0 && sure(c) && c.index === 0 && !sure(d) && !sure(e) && f.index === 0 && f.confidence >= 0.95;
    return { ok, note: [a, b, c, d, e, f].map(p => `${p.index}@${p.confidence}`).join(' · ') };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 3. Closing every window

  await check('3. "pencereleri kapat" → ⌥⌘W "Pencereler kapatıldı"; tekil ⌘W olduğu gibi; olumsuz ve soru yakalanmaz', async () => {
    const ALL = ['Tamam pencereleri kapat bakayım', 'Tamam şu açık olan pencereleri kapat', 'bütün pencereleri kapat', 'tüm açık pencereleri kapat', 'pencerelerin hepsini kapat', 'close all windows', 'close all the windows', 'close the windows'];
    const ONE = ['pencereyi kapat', 'bu pencereyi kapat', 'şu pencereyi kapat', 'close the window', 'close this window'];
    const NO = ['pencereleri kapatma', 'pencereleri neden kapattın', 'pencereleri 5 dakika sonra kapat'];
    const bad = [];
    for (const s of ALL) { const r = q(s); if (r?.route !== 'window_action' || r.args.keys !== 'cmd+alt+w' || r.args.tr !== 'Pencereler kapatıldı' || r.args.en !== 'Windows closed') bad.push(`"${s}" → ${JSON.stringify(r)}`); }
    for (const s of ONE) { const r = q(s); if (r?.route !== 'window_action' || r.args.keys !== 'cmd+w' || r.args.tr !== 'Pencere kapatıldı') bad.push(`"${s}" → ${JSON.stringify(r)}`); }
    for (const s of NO) { const r = q(s); if (r?.route === 'window_action') bad.push(`yakalanmamalıydı: "${s}" → ${JSON.stringify(r)}`); }
    // Jev's window_how choices are the same as before (no new Jev choice)
    if (quick.windowAction('close_window')?.keys !== 'cmd+w' || quick.windowAction('right_half')?.arrange !== 'sag') bad.push('WINDOW_BY_NAME kaydı');
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${ALL.length} hepsi, ${ONE.length} tekil, ${NO.length} yakalanmayan` };
  });

  await check('3. Uçtan uca: Finder önde, "Tamam pencereleri kapat bakayım" → tek desktop_key cmd+alt+w, "Pencereler kapatıldı."', async () => {
    const { out, calls } = await run('Tamam pencereleri kapat bakayım', { app: 'Finder', bundleId: 'com.apple.finder', pid: 1, window: 'gezi' });
    return { ok: out.handled && out.text === 'Pencereler kapatıldı.' && calls.length === 1 && calls[0].name === 'desktop_key' && calls[0].args.keys === 'cmd+alt+w', note: `${JSON.stringify(calls)} · ${out.text}` };
  });

  await check('3. Hepsini kapatma döngüde tekrarlanmaz, tetikleyici olamaz (tekil ⌘W tetikleyicisi eskisi gibi)', async () => {
    const all = q('pencereleri kapat');
    const loopable = quick.loopable(all.route, all.args);
    const loopRun = await run('dur diyene kadar pencereleri kapat', { app: 'Finder', bundleId: 'com.apple.finder', pid: 1 });
    const trig = await run("her 'temizle' dediğimde pencereleri kapat", { app: 'Finder', bundleId: 'com.apple.finder', pid: 1 });
    const one = await run("her 'kapa' dediğimde pencereyi kapat", { app: 'Finder', bundleId: 'com.apple.finder', pid: 1 });
    const ok = !loopable && !loopRun.calls.length && /Sadece basit komutları/.test(loopRun.out.text || '')
      && !trig.calls.length && /tetikleyici yapamam/.test(trig.out.text || '') && /^Tamam: "kapa"/.test(one.out.text || '');
    return { ok, note: `loopable ${loopable} · döngü: ${loopRun.out.text} · tetik: ${trig.out.text} · tekil: ${one.out.text}` };
  });

  await check('3. "bir daha" hepsini kapatmayı tekrarlamaz (önceki komutu da değil); tekil ⌘W tekrarlanır', async () => {
    const play = async (...texts) => {
      const tools = fakeTools({ app: 'Finder', bundleId: 'com.apple.finder', pid: 1, window: 'gezi' });
      router.useFakes(tools);
      const outs = [];
      try { for (const t of texts) outs.push(await router.tryFast(t, () => {})); } finally { router.useFakes(null); }
      return { outs, keys: tools.calls.map(c => c.args.keys || c.args.action).join(' ') };
    };
    const all = await play('sesi biraz aç', 'pencereleri kapat', 'bir daha');
    const one = await play('pencereyi kapat', 'bir daha');
    const ok = all.keys === 'volume_up cmd+alt+w' && /Tekrarlanacak bir komut yok/.test(all.outs[2].text || '') && one.keys === 'cmd+w cmd+w';
    return { ok, note: `hepsi: ${all.keys} · "${all.outs[2].text}" · tekil: ${one.keys}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 4. A search in the user's browser: Google, YouTube only for watching

  await check('4. "Google Chrome\'dan 2024 oyununu aç" → web_search Chrome\'da (kural); site adı → site; olmayanlar', async () => {
    const YES = [["Tamam Google Chrome'dan 2024 oyununu aç bir tane oynayalım", 'web_search', { query: '2024 oyunu', app: 'Google Chrome' }],
      ["Chrome'da 2048 oyununu aç", 'web_search', { query: '2048 oyunu', app: 'Google Chrome' }], ["Safari'den hava durumunu bul", 'web_search', { query: 'hava durumu', app: 'Safari' }],
      ["Chrome'dan Steam sitesini aç", 'web_search', { query: 'Steam sitesi', app: 'Google Chrome' }], ["Safari'den Tarkan videosunu bul", 'web_search', { query: 'Tarkan videosu', app: 'Safari' }],
      // unsure: one word, or vowels that don't pair, stay as said
      ["Chrome'dan kanunu aç", 'web_search', { query: 'kanunu', app: 'Google Chrome' }],
      // English
      ['open the 2048 game in Chrome', 'web_search', { query: '2048 game', app: 'Google Chrome' }], ['find the 2048 game in Chrome', 'web_search', { query: '2048 game', app: 'Google Chrome' }],
      ['open Trendyol in Safari', 'web_open', { url: 'trendyol.com', app: 'Safari' }], ['open YouTube in Safari', 'web_open', { app: 'Safari' }],
      ['open a new tab in Chrome', 'window_action', { keys: 'cmd+t' }], ["Chrome'da yeni ayarları bul", 'web_search', { query: 'yeni ayarları', app: 'Google Chrome' }],
      ["Safari'den Trendyol'u aç", 'web_open', { app: 'Safari' }], ["Safari'den YouTube'u aç", 'web_open', { app: 'Safari' }], ["Google Chrome'da YouTube'u aç", 'web_open', { app: 'Google Chrome' }]];
    const NO = ["Chrome'dan şunu aç", "Chrome'da yeni sekme aç", "Chrome'da YouTube'da lofi aç", "Chrome'dan 2048 oyununu açma", 'Chrome\'u aç', 'open it in Chrome', 'open this in Safari', 'search lofi on YouTube in Chrome', 'find Google Maps tab in Chrome', 'open the window in Safari'];
    const bad = [];
    for (const [s, route, args] of YES) { const r = router.sureDecision(s); if (r?.route !== route || Object.entries(args).some(([k, v]) => r.args?.[k] !== v)) bad.push(`"${s}" → ${JSON.stringify(r && { route: r.route, args: r.args })}`); }
    for (const s of NO) { const r = router.sureDecision(s); if (r?.route === 'web_search' && r.args?.app) bad.push(`yakalanmamalıydı: "${s}" → ${JSON.stringify(r.args)}`); }
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${YES.length} karar, ${NO.length} yakalanmayan` };
  });

  await check('4. YouTube mu Google mı: YouTube sayfası öndeyken oyun/site/indirme/fiyat cümlesi Google, izleme ve ad YouTube; Google adı ya da "YouTube\'dan değil" asla YouTube', async () => {
    const yt = { app: 'Google Chrome', title: 'Enis Kirazoğlu GTA videosu - YouTube - Google Chrome' };
    const other = { app: 'Safari', title: 'Apple' };
    const T = [
      ['2024 oyunu arat', undefined, yt, false], ['2024 oyununu aç', undefined, yt, false], ["Tamam Google Chrome'dan 2024 oyununu aç bir tane oynayalım", undefined, yt, false],
      ["Google'dan aç YouTube'dan değil oyun oynamak istiyorum 2024 oyunu bul ve oynayalım", 0.9, yt, false], ["YouTube'da lofi ara", undefined, other, true],
      ['lofi şarkı arat', undefined, yt, true], ['Enes Kirazoğlu videolarını arat', undefined, yt, true], ['lofi şarkı arat', undefined, other, false],
      ["Google'da lofi şarkı ara", 0.8, yt, false], ["Google'dan değil YouTube'dan lofi ara", undefined, other, true], ['search lofi music', undefined, yt, true],
      ['find the 2048 game, not on YouTube', 0.9, yt, false], ['mac mini fiyatları arat', 0.1, yt, false], ['Enes Kirazoğlu arat', undefined, yt, true],
      ['2048 oyna', undefined, yt, false], ['Enes Kirazoğlu arat', undefined, other, false]
    ];
    const bad = T.filter(([s, j, own, want]) => router.searchesYouTube(s, j, own) !== want).map(([s, j, own, want]) => `"${s}" (Jev ${j}, ${own.title}) → ${!want}, beklenen ${want}`);
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${T.length} cümle` };
  });

  await check('4. Uçtan uca (uydurma araçlar, YouTube videosu önde): tek cümle ve zincir Google\'da arar; izleme cümlesi YouTube\'da', async () => {
    const a = await run("Tamam Google Chrome'dan 2024 oyununu aç bir tane oynayalım", CHROME_YT);
    const b = await run("Google Chrome'u aç ve 2024 oyununu arat", CHROME_YT);
    const c = await run('Enes Kirazoğlu videolarını arat', CHROME_YT);
    const url = r => r.calls.find(x => x.name === 'open_in_browser')?.args.url || '';
    const ok = a.out.handled && /google\.com\/search\?q=2024%20oyunu$/.test(url(a)) && a.calls.at(-1).args.app === 'Google Chrome' && /Google'da arandı \(Google Chrome\)/.test(a.out.text)
      && b.out.handled && /google\.com\/search/.test(url(b)) && b.calls[0].name === 'desktop_open_app'
      && c.out.handled && /youtube\.com\/results/.test(url(c));
    return { ok, note: [a, b, c].map(r => `${r.calls.map(x => `${x.name}(${x.args.url || x.args.name || ''})`).join(' ')} · ${r.out.text}`).join('\n') };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 5. From the session of 17 December, afternoon (S15): pointing words around a name, a stuttered scroll

  await check('5. "Bim IT tracker var ya ona tıkla" → press_named "Bim IT tracker"; "var ya / ona / hani / şu" atılır, sadece onlar kalırsa ad yok', async () => {
    const YES = [['Bim IT tracker var ya ona tıkla', 'Bim IT tracker'], ['Bim IT tracker var ya ona bir tıkla', 'Bim IT tracker'], ['hani şu Kütüphane var ya ona bas', 'Kütüphane'],
      ['şu Beam Eye Tracker var ya ona tıkla', 'Beam Eye Tracker'], ['Mağaza var ya ona tıklasana', 'Mağaza'], ['hani Mağaza\'ya tıkla', 'Mağaza'],
      ['Counter Strike vardı ya onu seç', 'Counter Strike'], ['okey Dota var ya hani ona bir tıkla bakalım', 'Dota'], ['Steam\'e tıkla', 'Steam'], ['Ayarlar şuna tıkla', 'Ayarlar']];
    const NO = ['var ya ona tıkla', 'şu var ya ona tıkla', 'hani ona tıkla', 'ona tıkla', 'Kütüphane var ya ona tıklama', 'Kütüphane var ya ona tıkladın mı', 'sonra Mağaza var ya ona tıkla'];
    const bad = [];
    for (const [s, target] of YES) { const r = q(s); if (r?.route !== 'press_named' || r.args.target !== target) bad.push(`"${s}" → ${JSON.stringify(r)}`); }
    for (const s of NO) { const r = q(s); if (r?.route === 'press_named') bad.push(`yakalanmamalıydı: "${s}" → ${JSON.stringify(r)}`); }
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${YES.length} basma, ${NO.length} yakalanmayan` };
  });

  await check('5. "Kaydı aşağı kaydır kay" → aşağı (kekeleme parçaları kaydır\'ın yanında); olumsuz, soru ve başka içerik yakalanmaz', async () => {
    const YES = [['Kaydı aşağı kaydır kay', 'down'], ['kaydı aşağı kaydır', 'down'], ['ka ka yukarı kaydır', 'up'], ['kay kay aşağı kaydır', 'down'], ['kaydır aşağı kaydır', 'down']];
    const NO = ['Kaydı aşağı kaydırma', 'aşağı kaydırma', 'kaydı aşağı kaydır mı', 'kaydı aşağı kaydırdın mı', 'kaydı sil aşağı kaydır', 'kaydı aşağı', 'kaydı aç', 'kaydı aşağı taşı', 'neden aşağı kaydırdın', 'aşağı kaydırmayın'];
    const bad = [];
    for (const [s, dir] of YES) { const r = q(s); const moves = r?.args?.moves; if (r?.route !== 'direction' || moves?.length !== 1 || moves[0] !== dir) bad.push(`"${s}" → ${JSON.stringify(r)}`); }
    for (const s of NO) { const r = q(s); if (r && ['direction', 'scroll'].includes(r.route)) bad.push(`yakalanmamalıydı: "${s}" → ${JSON.stringify(r)}`); }
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${YES.length} kaydırma, ${NO.length} yakalanmayan` };
  });

  await check('5. Uçtan uca (uydurma araçlar, Steam önde): "Bim IT tracker var ya ona tıkla" → tek desktop_click "Bim IT tracker", modelsiz', async () => {
    const { out, calls } = await run('Bim IT tracker var ya ona tıkla', STEAM);
    return { ok: out.handled && out.via === 'rules' && calls.length === 1 && calls[0].name === 'desktop_click' && calls[0].args.target === 'Bim IT tracker', note: `${JSON.stringify(calls)} · ${out.text}` };
  });
} finally {
  router.useFakes(null);
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
