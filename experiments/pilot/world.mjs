// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (pilot): a small scripted Mac. The mock MCP server changes it when a tool is called; the runner reads it
// to build the "[Ekranda şu an …]" block and to check what a turn did. Nothing here touches the real Mac: it is plain
// data in a JSON file (WORLD_FILE).
import fs from 'node:fs';

export const norm = s => String(s ?? '').toLocaleLowerCase('tr').replace(/[ıİ]/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
  .replace(/^#?d\d+\s*/, '').replace(/["'“”‘’`]/g, '').replace(/[^\p{L}\p{N}>._ -]/gu, ' ').replace(/\s+/g, ' ').trim();

const VIDEOS = [
  'Lo-fi müzik: çalışırken dinlemelik 3 saat',
  'İstanbul sokak lezzetleri turu',
  'JavaScript dersleri #1: değişkenler',
  'Kapadokya balon turu 4K',
  'Evde ekmek nasıl yapılır',
  'Formula 1 sezon özeti',
  'Gitar için 5 kolay akor',
  'Uzay belgeseli: Mars yolculuğu',
  'Sabah yogası 15 dakika',
  'En iyi 10 indie oyun',
  'Python ile veri analizi',
  'Karadeniz yaylaları belgeseli'
];
const STEAM_GAMES = ['Counter-Strike 2', 'Dota 2', 'Portal 2', 'Stardew Valley', 'Terraria', 'Hollow Knight', 'Celeste', 'Hades', 'Factorio', 'RimWorld', 'Valheim', 'Among Us'];
const STEAM_PAGES = { 'MAĞAZA': ['Öne Çıkanlar ve Önerilenler', 'Kış İndirimi', 'Özel Teklifler', 'Yeni ve Dikkat Çekenler', 'Sepet (0)'], 'KÜTÜPHANE': ['ANA SAYFA', 'OYUNLAR', 'Son Oynananlar'], 'TOPLULUK': ['Ana Sayfa', 'Tartışmalar', 'Atölye', 'Pazar'] };

export function freshWorld() {
  return {
    front: 'Finder',
    running: ['Finder'],
    volume: 50,
    finder: {
      window: 'Masaüstü',
      desktop: ['Fatura_Ocak.pdf', 'Fatura_Şubat.pdf', 'Sözleşme_taslak.pdf', 'tatil.jpg', 'alışveriş.txt', 'sunum.key'],
      folders: { Faturalar: [] },
      selected: [],
      trash: [],
      undo: []
    },
    textedit: { window: null, text: '', dirty: false, sheet: false, nameField: 'Adsız', saved: [], dialog: false },
    safari: { url: '', scroll: 0, video: null, history: [] },
    chrome: { url: '' },
    steam: { page: 'KÜTÜPHANE', sub: null, history: [], listScroll: 0, mainScroll: 0, selectedGame: null },
    settings: { pane: 'Genel' },
    log: []
  };
}

export const load = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export const save = (file, w) => fs.writeFileSync(file, JSON.stringify(w, null, 2));

// ---------------------------------------------------------------------------------------------------------------
// What each app shows: { app, window, lines: ['[role] name {state}'…], seen: [{ text, x, y }] }

const APPS = {
  finder: ['finder', 'bulucu'],
  textedit: ['textedit', 'metin duzenleyici', 'text edit'],
  safari: ['safari'],
  steam: ['steam'],
  settings: ['sistem ayarlari', 'system settings', 'ayarlar', 'settings'],
  chrome: ['google chrome', 'chrome']
};
export const APP_NAMES = { finder: 'Finder', textedit: 'TextEdit', safari: 'Safari', steam: 'Steam', settings: 'Sistem Ayarları', chrome: 'Google Chrome' };
export function appKey(name) {
  const n = norm(name);
  for (const [k, names] of Object.entries(APPS)) if (names.some(x => n === x || n.includes(x))) return k;
  return null;
}

function visibleVideos(w) {
  const start = Math.min(VIDEOS.length - 4, Math.floor(w.safari.scroll / 250));
  return VIDEOS.slice(start, start + 4);
}
function visibleGames(w) {
  const start = Math.min(STEAM_GAMES.length - 6, Math.floor(w.steam.listScroll / 150));
  return STEAM_GAMES.slice(start, start + 6);
}

export function view(w, key = appKey(w.front)) {
  const app = APP_NAMES[key];
  if (key === 'finder') {
    const f = w.finder;
    return {
      app, window: f.window,
      lines: [
        '[button] Geri', '[button] İleri', '[search field] Ara',
        ...Object.keys(f.folders).map(n => `[row] ${n} {klasör${f.selected.includes(n) ? ', selected' : ''}}`),
        ...f.desktop.map(n => `[row] ${n}${f.selected.includes(n) ? ' {selected}' : ''}`),
        `"${f.desktop.length + Object.keys(f.folders).length} öğe"`
      ]
    };
  }
  if (key === 'textedit') {
    const t = w.textedit;
    if (!t.window) return { app, window: '', lines: ['"Açık belge yok"'] };
    const st = [t.text ? `"${t.text.slice(0, 40)}"` : '', t.sheet || t.dialog ? '' : 'focused'].filter(Boolean);
    const lines = [`[text area] Belge${st.length ? ` {${st.join(', ')}}` : ''}`];
    if (t.sheet) lines.push('[sheet] Kaydet', `[text field] Farklı Kaydet {"${t.nameField}", focused}`, '[text field] Etiketler', '[pop-up button] Konum {"Belgeler"}', '[pop-up button] Dosya Biçimi {"Zengin Metin Belgesi"}', '[button] Vazgeç', '[button] Kaydet');
    if (t.dialog) lines.push(`[sheet] "${t.window}" belgesinde yaptığınız değişiklikleri kaydetmek istiyor musunuz?`, '[button] Kaydetme', '[button] Vazgeç', '[button] Kaydet…');
    return { app, window: `${t.window}${t.dirty ? ' — Düzenlendi' : ''}`, lines };
  }
  if (key === 'safari') {
    const s = w.safari;
    const base = [`[text field] Akıllı Arama Alanı${s.url ? ` {"${s.url}"}` : ''}`, '[button] Geri', '[button] İleri', '[button] Yeni Sekme'];
    if (!s.url) return { app, window: 'Başlangıç Sayfası', lines: [...base, '"Favoriler"', '[link] Apple', '[link] Google', '[link] YouTube', '[link] Wikipedia'] };
    if (s.video) return { app, window: `${s.video} - YouTube`, lines: [...base, '[button] Duraklat (k) {playing}', '[button] Tam ekran (f)', '[button] Abone ol', `"${s.video}"`, '"1,2 B görüntüleme"', '[link] Sıradaki: Gitar için 5 kolay akor'] };
    return { app, window: 'YouTube', lines: [...base, '[search field] Ara', '[button] Ana Sayfa', '[button] Shorts', '[button] Abonelikler', ...visibleVideos(w).map(v => `[link] ${v}`)] };
  }
  if (key === 'chrome') return { app, window: w.chrome.url || 'Yeni Sekme', lines: [`[text field] Adres ve arama çubuğu {"${w.chrome.url}"}`] };
  if (key === 'steam') {
    const st = w.steam;
    const top = ['MAĞAZA', 'KÜTÜPHANE', 'TOPLULUK', 'OYUNCU'];
    let items = [...STEAM_PAGES[st.page]];
    if (st.page === 'KÜTÜPHANE') items = [...items, ...visibleGames(w).map(g => (g === st.selectedGame ? `${g} (seçili)` : g))];
    if (st.page === 'KÜTÜPHANE' && st.selectedGame) items.push(st.selectedGame.toUpperCase(), 'OYNA');
    if (st.sub === 'Kış İndirimi') items = ['Kış İndirimi', '%75\'e varan indirim', 'Hades %60', 'Celeste %75', 'Factorio %20', 'Tümünü gör'];
    const seen = [...top.map((t, i) => ({ text: t, x: 120 + i * 110, y: 40 })), ...items.map((t, i) => ({ text: t, x: st.page === 'KÜTÜPHANE' && i >= 3 ? 90 : 420, y: 120 + i * 36 }))];
    return { app, window: 'Steam', lines: seen.map(s => `[seen text] ${s.text}`), seen };
  }
  if (key === 'settings') return { app, window: w.settings.pane, lines: ['[search field] Ara', '[row] Wi-Fi', '[row] Bluetooth', '[row] Ağ', '[row] Bildirimler', '[row] Ses', '[row] Ekranlar', '[row] Genel'] };
  return { app: w.front, window: '', lines: [] };
}

/** The block a turn carries (same words as core/screen.js › screenBlock). */
export function screenBlock(w) {
  const v = view(w);
  const head = `${v.app}${v.window ? ` — "${v.window}"` : ''}`;
  const seenNote = v.seen ? '\n[seen text] satırları ekranda görülen yazılar (bu uygulama düğme listesi vermiyor): desktop_click o yazıyla tıklar.' : '';
  return `[Ekranda şu an (0,4 sn önce okundu): ${head}\n${v.lines.join('\n')}\nBunlar adlar, #id değil: desktop_click / desktop_type'a bu adla ver. Aradığın burada yoksa ya da ekran bundan farklıysa önce desktop_read.${seenNote}]`;
}

/** Real action tools answer with the front window and what changed in it (hands/desktop.js › formatOutcome). */
export function outcome(before, w, extra = []) {
  const now = view(w);
  const parts = [...extra, `Önde: ${now.app}${now.window ? ` — ${now.window}` : ''}`];
  if (!before || before.app !== now.app) {
    parts.push(`Pencerede şimdi (${now.lines.length} öğe):`, ...now.lines);
  } else {
    const was = new Set(before.lines);
    const is = new Set(now.lines);
    const plus = now.lines.filter(l => !was.has(l)).map(l => `+ ${l}`);
    const minus = before.lines.filter(l => !is.has(l)).map(l => `− ${l}`);
    parts.push(...(plus.length || minus.length ? ['Değişenler (+ yeni, − giden, ~ değişen):', ...plus, ...minus] : ['Pencerede hiçbir şey değişmedi (aynı öğeler ve metinler).']));
  }
  return parts.join('\n');
}

export { VIDEOS, STEAM_GAMES, visibleVideos, visibleGames };
