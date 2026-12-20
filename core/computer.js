// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// What Handry knows about this Mac ("bilgisayarı öğrensin"): the installed apps
// with their Turkish and English names, the System Settings panes, the user's
// folders (the standard ones and the first two levels of Desktop, Documents,
// Downloads), the projects they work on (VS Code and Claude Code), recent
// files, Chrome bookmarks and the sites most visited in Handry's own Chrome,
// and the menu items of apps Handry has read. Built in the background, kept in
// ~/.jevis/computer.json and refreshed every few hours, so "X'i aç" resolves
// by lookup in milliseconds, without Jev or Claude.
// Nothing here asks for a macOS permission: the folders the system protects
// (Desktop, Documents, Downloads) are listed through Spotlight, which asks
// nobody; what can't be read is skipped. Nothing leaves the Mac.
// It also gives the speech recognizer the words to expect (vocabulary.json,
// read by Listener.swift) and a "sounds like" match for misheard names.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HOME, config, expandHome } from './config.js';
import { fold } from './nojev.js';

const run = promisify(execFile);
const VERSION = 2;
const FILE = () => path.join(HOME, 'computer.json');
const VOCAB = () => path.join(HOME, 'vocabulary.json');
/** The user's home for the index (tests point it at a made-up one). */
const USER = () => process.env.JEVIS_INDEX_HOME || os.homedir();
const TEST = () => Boolean(process.env.JEVIS_INDEX_HOME);
const settings = () => ({ enabled: true, refreshHours: 6, browser: true, ...(config().computer || {}) });

// ---------------------------------------------------------------------------------------------------------------
// Sounds like: what speech recognition writes for a name it didn't know

/**
 * A spelling-free key: "Sissifulle" and "sesi fulle" → "sisifule" / "sesifule"; "Claude" and "klod" → "klod".
 * Letters that sound alike are made the same, doubled letters one, spaces and endings after an apostrophe go.
 */
export function soundKey(text) {
  let s = fold(text).replace(/\s+/g, '');
  s = s.replace(/ph/g, 'f').replace(/th/g, 't').replace(/ck/g, 'k').replace(/q/g, 'k').replace(/w/g, 'v').replace(/x/g, 'ks')
    .replace(/c(?=[aoulrkt]|$)/g, 'k').replace(/au|ou|oa|ow/g, 'o').replace(/ee|ea|ie/g, 'i').replace(/oo/g, 'u')
    .replace(/z/g, 's').replace(/y(?=[^aeiou]|$)/g, 'i').replace(/(?<=[^aeiou])e$/, '')
    .replace(/(.)\1+/g, '$1');
  return s;
}

function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** 0…1: how alike two things sound (1 = the same sound key). */
export function soundsLike(a, b) {
  const x = soundKey(a), y = soundKey(b);
  if (!x || !y) return 0;
  return 1 - editDistance(x, y) / Math.max(x.length, y.length);
}

// ---------------------------------------------------------------------------------------------------------------
// What is built in: names people say for apps, the standard folders, the Settings panes

// Spoken names next to the ones the apps carry (bundle id → extra names).
const APP_ALIASES = {
  'com.microsoft.VSCode': ['vs code', 'vscode', 'visual studio code', 'visual studio', 'vsco', 'vi es kod', 'kod editörü'],
  'com.google.Chrome': ['chrome', 'krom', 'google chrome', 'gugıl krom'],
  'com.apple.Safari': ['safari', 'safarı', 'sefari'],
  'com.apple.systempreferences': ['ayarlar', 'sistem ayarları', 'sistem tercihleri', 'settings', 'system settings', 'system preferences', 'tercihler'],
  'com.spotify.client': ['spotify', 'spotifay', 'spotifai', 'spoti'],
  'com.apple.finder': ['finder', 'faynder', 'dosyalar'],
  'com.apple.Terminal': ['terminal', 'komut satırı'],
  'com.anthropic.claudefordesktop': ['claude', 'klod', 'clod', 'cloud', 'claude uygulaması', 'claude app'],
  'net.whatsapp.WhatsApp': ['whatsapp', 'vatsap', 'whatsap', 'vatsapp'],
  'com.apple.mail': ['mail', 'posta', 'eposta', 'e posta', 'mail uygulaması'],
  'com.apple.MobileSMS': ['mesajlar', 'messages', 'imessage', 'mesaj uygulaması'],
  'com.apple.iCal': ['takvim', 'calendar'],
  'com.apple.Notes': ['notlar', 'notes', 'not uygulaması'],
  'com.apple.reminders': ['anımsatıcılar', 'hatırlatıcılar', 'reminders'],
  'com.apple.Music': ['apple music', 'müzik uygulaması', 'music app'],
  'com.apple.Photos': ['fotoğraflar', 'photos'],
  'com.apple.Preview': ['önizleme', 'preview'],
  'com.apple.TextEdit': ['metin düzenleyici', 'textedit', 'text edit'],
  'com.apple.calculator': ['hesap makinesi', 'calculator', 'hesap makinası'],
  'com.apple.ActivityMonitor': ['etkinlik monitörü', 'activity monitor', 'görev yöneticisi', 'task manager'],
  'com.apple.AppStore': ['app store', 'appstore', 'uygulama mağazası'],
  'com.apple.Maps': ['haritalar', 'harita', 'maps'],
  'com.apple.FaceTime': ['facetime', 'feystaym'],
  'com.apple.dt.Xcode': ['xcode', 'ekskod', 'x code'],
  'com.apple.Passwords': ['parolalar', 'şifreler', 'passwords'],
  'com.apple.weather': ['hava durumu uygulaması', 'weather'],
  'com.apple.clock': ['saat uygulaması', 'clock'],
  'com.apple.shortcuts': ['kestirmeler', 'shortcuts'],
  'com.apple.VoiceMemos': ['sesli notlar', 'voice memos'],
  'com.apple.Home': ['ev uygulaması', 'home app'],
  'com.apple.findmy': ['bul', 'find my', 'nerede'],
  'com.apple.iWork.Pages': ['pages'], 'com.apple.iWork.Numbers': ['numbers'], 'com.apple.iWork.Keynote': ['keynote'],
  'com.tinyspeck.slackmacgap': ['slack', 'slak'], 'com.hnc.Discord': ['discord', 'diskord'], 'notion.id': ['notion', 'noşın'],
  'com.figma.Desktop': ['figma'], 'us.zoom.xos': ['zoom'], 'com.valvesoftware.steam': ['steam', 'stim'], 'org.blenderfoundation.blender': ['blender'],
  'com.operasoftware.Opera': ['opera'], 'com.google.android.studio': ['android studio'], 'com.docker.docker': ['docker']
};

// Folders everyone has, by their Turkish and English names (path from the home folder, or absolute).
const STANDARD_FOLDERS = [
  { id: 'desktop', path: '~/Desktop', names: ['masaüstü', 'masa üstü', 'desktop'] },
  { id: 'documents', path: '~/Documents', names: ['belgeler', 'dökümanlar', 'dokümanlar', 'documents'] },
  { id: 'downloads', path: '~/Downloads', names: ['indirilenler', 'indirmeler', 'indirdiklerim', 'downloads'] },
  { id: 'pictures', path: '~/Pictures', names: ['resimler', 'pictures'] },
  { id: 'movies', path: '~/Movies', names: ['filmler', 'videolar', 'movies', 'videos'] },
  // "Müzik'i aç" is the Music app; the folder only with "klasör" said ("müzik klasörünü aç")
  { id: 'music', path: '~/Music', names: ['müzik', 'music', 'müzik klasörü', 'music folder'], folderOnly: true },
  { id: 'home', path: '~', names: ['ev klasörü', 'ana klasör', 'kişisel klasör', 'kullanıcı klasörü', 'home', 'home folder'] },
  { id: 'applications', path: '/Applications', names: ['uygulamalar', 'applications'] },
  { id: 'icloud', path: '~/Library/Mobile Documents/com~apple~CloudDocs', names: ['icloud drive', 'icloud', 'aykılavd'] },
];

// System Settings panes (macOS 13+), opened with x-apple.systempreferences:<id>. Only those this Mac has are kept.
const PANES = [
  ['com.apple.wifi-settings-extension', 'Wi-Fi', 'Wi-Fi', ['wifi', 'wi fi', 'kablosuz', 'vayfay']],
  ['com.apple.BluetoothSettings', 'Bluetooth', 'Bluetooth', ['bluetooth', 'blutut', 'blutuf']],
  ['com.apple.Network-Settings.extension', 'Ağ', 'Network', ['ağ', 'network', 'internet ayarları']],
  ['com.apple.NetworkExtensionSettingsUI.NESettingsUIExtension', 'VPN', 'VPN', ['vpn']],
  ['com.apple.Notifications-Settings.extension', 'Bildirimler', 'Notifications', ['bildirimler', 'bildirim', 'notifications']],
  ['com.apple.Sound-Settings.extension', 'Ses', 'Sound', ['ses', 'sound']],
  ['com.apple.Focus-Settings.extension', 'Odak', 'Focus', ['odak', 'focus', 'rahatsız etmeyin']],
  ['com.apple.Screen-Time-Settings.extension', 'Ekran Süresi', 'Screen Time', ['ekran süresi', 'screen time']],
  ['com.apple.systempreferences.GeneralSettings', 'Genel', 'General', ['genel', 'general'], true],
  ['com.apple.Appearance-Settings.extension', 'Görünüm', 'Appearance', ['görünüm', 'appearance']],
  ['com.apple.Accessibility-Settings.extension', 'Erişilebilirlik', 'Accessibility', ['erişilebilirlik', 'accessibility']],
  ['com.apple.ControlCenter-Settings.extension', 'Denetim Merkezi', 'Control Center', ['denetim merkezi', 'control center', 'menü çubuğu', 'menu bar']],
  ['com.apple.Siri-Settings.extension', 'Siri', 'Siri', ['siri', 'apple intelligence']],
  ['com.apple.Spotlight-Settings.extension', 'Spotlight', 'Spotlight', ['spotlight']],
  ['com.apple.settings.PrivacySecurity.extension', 'Gizlilik ve Güvenlik', 'Privacy & Security', ['gizlilik', 'güvenlik', 'gizlilik ve güvenlik', 'privacy', 'security', 'izinler']],
  ['com.apple.Desktop-Settings.extension', 'Masaüstü ve Dock', 'Desktop & Dock', ['dock', 'masaüstü ve dock', 'desktop and dock']],
  ['com.apple.Displays-Settings.extension', 'Ekranlar', 'Displays', ['ekranlar', 'ekran', 'monitör', 'displays', 'display']],
  ['com.apple.Wallpaper-Settings.extension', 'Duvar Kâğıdı', 'Wallpaper', ['duvar kağıdı', 'duvar kâğıdı', 'arka plan', 'wallpaper']],
  ['com.apple.Battery-Settings.extension', 'Pil', 'Battery', ['pil', 'batarya', 'şarj', 'enerji', 'battery']],
  ['com.apple.Lock-Screen-Settings.extension', 'Kilit Ekranı', 'Lock Screen', ['kilit ekranı', 'lock screen']],
  ['com.apple.Touch-ID-Settings.extension', 'Touch ID ve Parola', 'Touch ID & Password', ['touch id', 'parmak izi', 'touch id ve parola']],
  ['com.apple.Users-Groups-Settings.extension', 'Kullanıcılar ve Gruplar', 'Users & Groups', ['kullanıcılar', 'kullanıcılar ve gruplar', 'users', 'users and groups']],
  ['com.apple.Internet-Accounts-Settings.extension', 'İnternet Hesapları', 'Internet Accounts', ['internet hesapları', 'hesaplar', 'internet accounts']],
  ['com.apple.Game-Center-Settings.extension', 'Game Center', 'Game Center', ['game center']],
  ['com.apple.WalletSettingsExtension', 'Cüzdan ve Apple Pay', 'Wallet & Apple Pay', ['cüzdan', 'apple pay', 'wallet']],
  ['com.apple.Keyboard-Settings.extension', 'Klavye', 'Keyboard', ['klavye', 'keyboard']],
  ['com.apple.Mouse-Settings.extension', 'Fare', 'Mouse', ['fare', 'mouse']],
  ['com.apple.Trackpad-Settings.extension', 'İzleme Dörtgeni', 'Trackpad', ['izleme dörtgeni', 'trackpad', 'dokunmatik yüzey']],
  ['com.apple.Print-Scan-Settings.extension', 'Yazıcılar ve Tarayıcılar', 'Printers & Scanners', ['yazıcılar', 'yazıcı', 'tarayıcılar', 'printers', 'printer']],
  ['com.apple.Software-Update-Settings.extension', 'Yazılım Güncelleme', 'Software Update', ['yazılım güncelleme', 'güncelleme', 'güncellemeler', 'software update', 'update']],
  ['com.apple.settings.Storage', 'Depolama', 'Storage', ['depolama', 'disk alanı', 'storage']],
  ['com.apple.Sharing-Settings.extension', 'Paylaşma', 'Sharing', ['paylaşma', 'paylaşım', 'sharing']],
  ['com.apple.AirDrop-Handoff-Settings.extension', 'AirDrop ve Handoff', 'AirDrop & Handoff', ['airdrop', 'handoff', 'er drop']],
  ['com.apple.Date-Time-Settings.extension', 'Tarih ve Saat', 'Date & Time', ['tarih ve saat', 'saat ayarları', 'tarih', 'date and time']],
  ['com.apple.Localization-Settings.extension', 'Dil ve Bölge', 'Language & Region', ['dil ve bölge', 'dil', 'bölge', 'language', 'language and region']],
  ['com.apple.LoginItems-Settings.extension', 'Giriş Öğeleri', 'Login Items', ['giriş öğeleri', 'açılış öğeleri', 'başlangıç öğeleri', 'login items']],
  ['com.apple.systempreferences.AppleIDSettings', 'Apple Hesabı', 'Apple Account', ['apple hesabı', 'apple id', 'apple account', 'icloud ayarları']],
  ['com.apple.Time-Machine-Settings.extension', 'Time Machine', 'Time Machine', ['time machine', 'yedekleme']],
  ['com.apple.Family-Settings.extension', 'Aile', 'Family', ['aile', 'family']],
  ['com.apple.HeadphoneSettings', 'Kulaklık', 'Headphones', ['kulaklık', 'headphones']],
  ['com.apple.Startup-Disk-Settings.extension', 'Başlangıç Diski', 'Startup Disk', ['başlangıç diski', 'startup disk']],
  ['com.apple.SystemProfiler.AboutExtension', 'Hakkında', 'About', ['hakkında', 'bu mac hakkında', 'about', 'about this mac']],
  ['com.apple.Transfer-Reset-Settings.extension', 'Aktar veya Sıfırla', 'Transfer or Reset', ['aktar veya sıfırla', 'sıfırla', 'transfer or reset']]
];

// ---------------------------------------------------------------------------------------------------------------
// Building

const NOISE = /(^|\/)(node_modules|\.git|Library|\.cache|DerivedData|Pods|build|dist|\.next|\.venv|venv|__pycache__|\.Trash)(\/|$)|(^|\/)\.[^/]+|\.app(\/|$)|\.photoslibrary|\.musiclibrary/;
const tilde = p => (p === USER() ? '~' : p.startsWith(`${USER()}/`) ? `~/${p.slice(USER().length + 1)}` : p);
const absolute = p => (p === '~' ? USER() : p.startsWith('~/') ? path.join(USER(), p.slice(2)) : p);

async function quiet(cmd, args, opts = {}) {
  try { return (await run(cmd, args, { timeout: 15000, maxBuffer: 64 * 1024 * 1024, ...opts })).stdout; } catch { return ''; }
}

function appDirs() {
  if (process.env.JEVIS_APP_DIRS) return process.env.JEVIS_APP_DIRS.split(':').filter(Boolean);
  return ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', path.join(USER(), 'Applications'), '/System/Library/CoreServices/Finder.app/..'];
}

/** "(\n a,\n "b c"\n)" (mdls) → ['a', 'b c'] */
const mdList = v => String(v || '').replace(/^\(|\)$/g, '').split(',').map(x => x.trim().replace(/^"|"$/g, '').replace(/\\U([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))).filter(Boolean);

async function buildApps() {
  const paths = [];
  for (const dir of appDirs()) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const f of names) if (f.endsWith('.app') && (!dir.includes('CoreServices') || f === 'Finder.app')) paths.push(path.join(path.resolve(dir), f));
  }
  const unique = [...new Set(paths)];
  // Spotlight gives the name the Mac shows (in its language) and the other names it knows, for every app at once.
  const attrs = ['kMDItemCFBundleIdentifier', 'kMDItemDisplayName', 'kMDItemAlternateNames'];
  const meta = {};
  if (!TEST() && unique.length) {
    for (const attr of attrs) {
      const out = await quiet('mdls', ['-raw', '-nullMarker', '', '-name', attr, ...unique]);
      out.split('\0').forEach((v, i) => { if (i < unique.length) (meta[unique[i]] ||= {})[attr] = v; });
    }
  }
  const apps = [];
  for (const p of unique) {
    const file = path.basename(p, '.app');
    const m = meta[p] || {};
    let bundleId = m.kMDItemCFBundleIdentifier || '';
    if (!bundleId) {
      try { bundleId = fs.readFileSync(path.join(p, 'Contents', 'Info.plist'), 'utf-8').match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/)?.[1] || ''; } catch {}
    }
    const display = String(m.kMDItemDisplayName || file).replace(/\.app$/, '');
    const alternates = mdList(m.kMDItemAlternateNames).map(n => n.replace(/\.app$/, '')).filter(n => /^[\p{L}\p{N} .&'’-]{2,40}$/u.test(n));
    const names = [...new Set([file, display, ...alternates, ...(APP_ALIASES[bundleId] || [])])];
    apps.push({ name: file, display, bundleId, path: p, names });
  }
  return apps.sort((a, b) => a.name.localeCompare(b.name));
}

function buildPanes() {
  const dir = '/System/Library/ExtensionKit/Extensions';
  let present = null;
  if (!TEST()) {
    try {
      present = new Set(fs.readdirSync(dir).filter(f => f.endsWith('.appex')).map(f => {
        try { return fs.readFileSync(path.join(dir, f, 'Contents', 'Info.plist'), 'utf-8').match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/)?.[1]; } catch { return null; }
      }).filter(Boolean));
      if (!present.size) present = null; // binary plists: keep them all
    } catch {}
  }
  return PANES.filter(([id, , , , builtIn]) => builtIn || !present || present.has(id))
    .map(([id, tr, en, names]) => ({ id, tr, en, names: [...new Set([tr, en, ...names])] }));
}

/** Folders down to `depth` under root. The protected ones (Desktop, Documents, Downloads) go through Spotlight. */
async function foldersUnder(root, depth = 2) {
  const out = [];
  const protectedDir = !TEST() && /^(Desktop|Documents|Downloads)$/.test(path.relative(USER(), root));
  if (protectedDir) {
    const stdout = await quiet('mdfind', ['-onlyin', root, 'kMDItemContentType == "public.folder"'], { timeout: 30000 });
    for (const p of stdout.split('\n')) {
      if (!p.startsWith(`${root}/`)) continue;
      const rel = p.slice(root.length + 1);
      if (rel.split('/').length > depth || NOISE.test(rel)) continue;
      out.push(p);
    }
    return out;
  }
  const walk = (dir, level) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || NOISE.test(e.name)) continue;
      const p = path.join(dir, e.name);
      out.push(p);
      if (level < depth) walk(p, level + 1);
    }
  };
  walk(root, 1);
  return out;
}

async function buildFolders() {
  const out = [];
  // the home folder's own folders (the home itself isn't protected; the names are read, nothing inside them)
  let top = [];
  try { top = fs.readdirSync(USER(), { withFileTypes: true }).filter(e => e.isDirectory() && !NOISE.test(e.name) && !/^(Desktop|Documents|Downloads|Library|Applications|Public|Movies|Music|Pictures)$/.test(e.name)).map(e => path.join(USER(), e.name)); } catch {}
  for (const p of top) out.push(p);
  for (const sub of ['Desktop', 'Documents', 'Downloads']) out.push(...await foldersUnder(path.join(USER(), sub), 2));
  return [...new Set(out)].slice(0, 1500).map(p => ({ name: path.basename(p), path: tilde(p) }));
}

/** Projects the user works on: VS Code's opened folders and Claude Code's sessions (paths only; nothing inside them is read). */
function buildProjects() {
  const found = new Map();
  const add = (p, used, from) => {
    if (!p || !p.startsWith(`${USER()}/`) || p.includes('/.jevis') || NOISE.test(tilde(p).slice(2))) return;
    const e = found.get(p) || { name: path.basename(p), path: tilde(p), used: 0, from: [] };
    e.used = Math.max(e.used, used || 0);
    if (!e.from.includes(from)) e.from.push(from);
    found.set(p, e);
  };
  const storage = path.join(USER(), 'Library', 'Application Support', 'Code', 'User', 'workspaceStorage');
  let dirs = [];
  try { dirs = fs.readdirSync(storage); } catch {}
  for (const d of dirs) {
    try {
      const { folder } = JSON.parse(fs.readFileSync(path.join(storage, d, 'workspace.json'), 'utf-8'));
      if (folder?.startsWith('file://')) add(decodeURIComponent(new URL(folder).pathname).normalize('NFC'), fs.statSync(path.join(storage, d)).mtimeMs, 'VS Code');
    } catch {}
  }
  const claude = process.env.JEVIS_CLAUDE_PROJECTS_DIR || path.join(USER(), '.claude', 'projects');
  let logs = [];
  try { logs = fs.readdirSync(claude); } catch {}
  for (const d of logs) {
    const dir = path.join(claude, d);
    let files = [];
    try { files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).map(f => path.join(dir, f)); } catch { continue; }
    const newest = files.map(f => { try { return [f, fs.statSync(f).mtimeMs]; } catch { return [f, 0]; } }).sort((a, b) => b[1] - a[1])[0];
    if (!newest) continue;
    try {
      const fd = fs.openSync(newest[0], 'r');
      const buf = Buffer.alloc(64 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const m = buf.subarray(0, n).toString('utf-8').match(/"cwd":("(?:[^"\\]|\\.)*")/);
      if (m) add(JSON.parse(m[1]).normalize('NFC'), newest[1], 'Claude Code');
    } catch {}
  }
  return [...found.values()].sort((a, b) => b.used - a.used).slice(0, 80);
}

async function buildRecentFiles() {
  if (TEST()) return [];
  const stdout = await quiet('mdfind', ['-onlyin', USER(), 'kMDItemLastUsedDate >= $time.today(-30) && kMDItemContentType != "public.folder" && kMDItemContentType != "com.apple.application-bundle"'], { timeout: 20000 });
  return stdout.split('\n').filter(p => p && !NOISE.test(tilde(p).slice(2))).slice(0, 300).map(p => ({ name: path.basename(p), path: tilde(p) }));
}

/** Chrome bookmarks (the user's Chrome and Handry's own) and the sites most visited in Handry's Chrome. */
async function buildWeb() {
  if (!settings().browser) return { bookmarks: [], sites: [] };
  const bookmarks = [];
  const profiles = [];
  const chromeDir = path.join(USER(), 'Library', 'Application Support', 'Google', 'Chrome');
  try { for (const d of fs.readdirSync(chromeDir)) if (d === 'Default' || /^Profile \d+$/.test(d)) profiles.push(path.join(chromeDir, d)); } catch {}
  const own = expandHome(config().browser?.profileDir || '~/.jevis/chrome-profile');
  profiles.push(path.join(TEST() ? path.join(HOME, 'chrome-profile') : own, 'Default'));
  const walk = node => {
    if (!node || bookmarks.length >= 300) return;
    if (node.type === 'url' && /^https?:/.test(node.url) && node.name) bookmarks.push({ name: String(node.name).slice(0, 80), url: node.url });
    for (const c of node.children || []) walk(c);
  };
  for (const p of profiles) {
    try { const b = JSON.parse(fs.readFileSync(path.join(p, 'Bookmarks'), 'utf-8')); for (const root of Object.values(b.roots || {})) walk(root); } catch {}
  }
  // most visited in Handry's own Chrome (a copy of its history: Chrome keeps the file locked)
  const sites = [];
  const history = path.join(TEST() ? path.join(HOME, 'chrome-profile') : own, 'Default', 'History');
  if (fs.existsSync(history)) {
    const copy = path.join(HOME, 'tmp', `history-${process.pid}.db`);
    try {
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.copyFileSync(history, copy);
      const rows = JSON.parse(await quiet('sqlite3', ['-json', copy, 'SELECT url, title, visit_count AS n FROM urls ORDER BY visit_count DESC LIMIT 400']) || '[]');
      const byHost = new Map();
      for (const r of rows) {
        let host;
        try { host = new URL(r.url).host.replace(/^www\./, ''); } catch { continue; }
        if (!host || /^(localhost|127\.)/.test(host) || /accounts\.|login|signin|auth/.test(host)) continue;
        const e = byHost.get(host) || { name: host.split('.').slice(-2, -1)[0] || host, host, url: `https://${host}`, n: 0, title: '' };
        e.n += r.n || 0;
        if (!e.title && r.title) e.title = String(r.title).slice(0, 60);
        byHost.set(host, e);
      }
      sites.push(...[...byHost.values()].sort((a, b) => b.n - a.n).slice(0, 60).map(({ name, host, url, title }) => ({ name, host, url, title })));
    } catch {} finally { fs.rmSync(copy, { force: true }); }
  }
  return { bookmarks, sites };
}

let building = null;
let cache = null;

/** Builds the whole index now (in the background normally) and saves it. */
export async function buildIndex({ reason = 'start' } = {}) {
  if (building) return building;
  if (!indexEnabled()) return null;
  building = (async () => {
    const started = Date.now();
    const old = readFile();
    const [apps, folders, recent, web] = await Promise.all([buildApps(), buildFolders(), buildRecentFiles(), buildWeb()]);
    const index = {
      version: VERSION,
      builtAt: new Date().toISOString(),
      ms: 0,
      reason,
      apps,
      panes: buildPanes(),
      standard: STANDARD_FOLDERS.map(f => ({ ...f, path: f.path })),
      folders,
      projects: buildProjects(),
      recent,
      bookmarks: web.bookmarks,
      sites: web.sites,
      menus: old?.menus || {}
    };
    index.ms = Date.now() - started;
    save(index);
    return index;
  })().finally(() => { building = null; });
  return building;
}

function readFile() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE(), 'utf-8'));
    return j.version === VERSION ? j : null;
  } catch { return null; }
}

function save(index) {
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(`${FILE()}.tmp`, JSON.stringify(index));
  fs.renameSync(`${FILE()}.tmp`, FILE());
  cache = { index, at: Date.now(), keys: null };
  writeVocabulary(index);
}

/** The index as it is now (never waits): built and refreshed in the background when missing or old. */
export function getIndex({ build = true } = {}) {
  if (settings().enabled === false) return null;
  if (!cache) {
    const index = readFile();
    cache = { index, at: Date.now(), keys: null };
  }
  const age = cache.index ? Date.now() - Date.parse(cache.index.builtAt) : Infinity;
  if (build && age > settings().refreshHours * 3600e3 && !building) buildIndex({ reason: cache.index ? 'refresh' : 'first' }).catch(() => {});
  return cache.index;
}

/** Is the index on (config computer.enabled)? */
export const indexEnabled = () => settings().enabled !== false;

/** Forgets what was loaded (tests, and after the user cleared it). */
export function resetIndex() { cache = null; }

/** Deletes everything Handry learned about this Mac (it is built again from scratch). */
export function forgetIndex() {
  for (const f of [FILE(), VOCAB()]) fs.rmSync(f, { force: true });
  cache = null;
}

/** Menu items of an app Handry read anyway (desktop_read with menus): kept for its name lookups. */
export function rememberMenus(app, bundleId, items) {
  const index = getIndex({ build: false });
  if (!index || !bundleId || !items?.length) return;
  index.menus[bundleId] = { app, at: new Date().toISOString(), items: [...new Set(items)].slice(0, 300) };
  try { save(index); } catch {}
}

// ---------------------------------------------------------------------------------------------------------------
// Looking up

/** Turkish case endings without an apostrophe, folded ("spotifyi", "safariyi", "ayarlarini", "makinesini"). */
const ENDINGS = ['larini', 'lerini', 'lari', 'leri', 'sini', 'sunu', 'ini', 'unu', 'ina', 'une', 'inda', 'unde', 'nin', 'nun', 'ni', 'nu', 'yi', 'yu', 'ya', 'ye', 'na', 'ne',
  'da', 'de', 'ta', 'te', 'dan', 'den', 'tan', 'ten', 'in', 'un', 'si', 'su', 'i', 'u', 'a', 'e', 'yla', 'yle', 'la', 'le'];
/** The said words with one ending taken off the last word, every way it can be read. */
function stems(q) {
  const parts = q.split(' ');
  const last = parts.at(-1);
  const out = new Set();
  for (const e of ENDINGS) if (last.length - e.length >= 3 && last.endsWith(e)) out.add([...parts.slice(0, -1), last.slice(0, -e.length)].join(' '));
  return [...out];
}

/** Every key an entry is found by: its names folded, with and without spaces. */
function keysOf(names) {
  const out = new Set();
  for (const n of names) {
    const f = fold(n);
    if (!f) continue;
    out.add(f);
    out.add(f.replace(/\s+/g, ''));
  }
  return [...out];
}

/** All things that can be opened, with their keys (built once per index). */
function entries() {
  const index = getIndex();
  if (!index) return [];
  if (cache.keys) return cache.keys;
  const list = [];
  for (const a of index.apps) list.push({ kind: 'app', name: a.name, label: a.display, target: a.name, bundleId: a.bundleId, keys: keysOf(a.names) });
  for (const p of index.panes) list.push({ kind: 'pane', name: p.tr, label: `${p.tr} / ${p.en}`, target: p.id, keys: keysOf(p.names) });
  for (const f of index.standard) list.push({ kind: 'folder', name: f.names[0], label: f.names[0], target: f.path, standard: f.id, folderOnly: f.folderOnly, keys: keysOf(f.names) });
  for (const p of index.projects) list.push({ kind: 'project', name: p.name, label: p.name, target: p.path, used: p.used, keys: keysOf([p.name]) });
  for (const f of index.folders) list.push({ kind: 'folder', name: f.name, label: f.name, target: f.path, keys: keysOf([f.name]) });
  for (const f of index.recent || []) list.push({ kind: 'file', name: f.name, label: f.name, target: f.path, keys: keysOf([f.name, f.name.replace(/\.[a-z0-9]{1,5}$/i, '')]) });
  for (const b of index.bookmarks || []) list.push({ kind: 'site', name: b.name, label: b.name, target: b.url, keys: keysOf([b.name]) });
  for (const s of index.sites || []) list.push({ kind: 'site', name: s.name, label: s.host, target: s.url, keys: keysOf([s.name, s.host]) });
  cache.keys = list;
  return list;
}

const KIND_ORDER = { app: 6, pane: 4, project: 5, folder: 3, file: 2, site: 1 };
// a standard folder ("İndirilenler") wins over another folder that happens to have the same name
const rank = e => (e.standard ? 4.5 : KIND_ORDER[e.kind]);

/**
 * The things `said` names ("spotify", "indirilenler", "jev", "bluetooth"): best first, each
 * { kind, name, target, score } (1 = said exactly). kinds limits what is looked at.
 */
export function lookup(said, { kinds = null, sound = true } = {}) {
  const q = fold(said);
  if (!q) return [];
  const qJoined = q.replace(/\s+/g, '');
  const qStems = new Set(stems(q).flatMap(x => [x, x.replace(/\s+/g, '')]));
  const out = [];
  for (const e of entries()) {
    if (kinds && !kinds.includes(e.kind)) continue;
    if (e.folderOnly && !kinds?.includes('folder')) continue;
    let score = 0;
    for (const k of e.keys) {
      if (k === q || k === qJoined) score = Math.max(score, 1);
      else if (qStems.has(k)) score = Math.max(score, 0.95);
      else if (k.length >= 4 && (q.startsWith(k) && q.length - k.length <= 4 && !q.slice(k.length).includes(' '))) score = Math.max(score, 0.9);
      else if (sound && k.length >= 4 && qJoined.length >= 4) {
        const s = soundsLike(k, qJoined);
        if (s >= 0.78) score = Math.max(score, 0.55 + (s - 0.78) * 1.5);
      }
    }
    if (score > 0) out.push({ kind: e.kind, name: e.name, label: e.label, target: e.target, bundleId: e.bundleId, standard: e.standard, folderOnly: e.folderOnly, used: e.used, score: Math.min(1, score) });
  }
  return out.sort((a, b) => b.score - a.score || rank(b) - rank(a) || (b.used || 0) - (a.used || 0));
}

/** Everything of these kinds as options for Jev to pick from ("İndirilenler (~/Downloads)"), at most `max`. */
export function choices(kinds, max = 240) {
  const out = [];
  for (const e of entries()) {
    if (!kinds.includes(e.kind)) continue;
    const label = e.kind === 'pane' ? `${e.label} (System Settings)` : e.kind === 'app' ? e.label : `${e.label} (${e.target})`;
    if (!out.some(o => o.target === e.target)) out.push({ kind: e.kind, label, target: e.target, name: e.name });
    if (out.length >= max) break;
  }
  return out;
}

/** One clear thing for `said`, or null: the best with nothing else as good (an app beats a folder of the same name). */
export function resolveName(said, opts = {}) {
  const hits = lookup(said, opts);
  const [top, next] = hits;
  if (!top || top.score < (opts.min ?? 0.88)) return null;
  if (next && next.score >= top.score - 0.02 && next.target !== top.target && rank(next) === rank(top)) return null;
  return top;
}

// ---------------------------------------------------------------------------------------------------------------
// For the speech recognizer and the models

/** The words the speech recognizer should expect (Listener.swift reads vocabulary.json; Apple's limit is about 100). */
function writeVocabulary(index) {
  const words = ['Handry', 'Claude', 'Claude Code', 'Claude oturumu', 'VS Code', 'sesi fulle', 'sesi kıs', 'sesi aç', 'sonraki şarkı', 'ekranı kilitle', 'masaüstü'];
  for (const p of index.projects.slice(0, 20)) words.push(p.name);
  for (const a of index.apps.filter(a => !a.path.startsWith('/System/Library')).slice(0, 80)) words.push(a.display);
  const unique = [...new Set(words.filter(w => w && w.length <= 40))].slice(0, 100);
  try { fs.writeFileSync(VOCAB(), JSON.stringify({ words: unique, at: new Date().toISOString() })); } catch {}
}

/** A few lines for the talker's and the brain's prompts: the user's projects and apps (names only). */
export function summary({ projects = 12, apps = 30 } = {}) {
  const index = getIndex();
  if (!index) return '';
  const own = index.apps.filter(a => !a.path.startsWith('/System/')).map(a => a.display);
  const lines = [];
  if (index.projects.length) lines.push(`Projects (VS Code / Claude Code): ${index.projects.slice(0, projects).map(p => `${p.name} (${p.path})`).join(', ')}`);
  if (own.length) lines.push(`Apps the user installed: ${own.slice(0, apps).join(', ')}`);
  return lines.join('\n');
}
