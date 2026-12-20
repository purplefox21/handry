#!/usr/bin/env node
// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (pilot): a mock "handry" MCP server. Same tool names, descriptions and input schemas as Handry's
// basic set (tools.json, written by dump-tools.mjs from core/tools.js), but every call is answered by the scripted
// world in world.mjs (a JSON file). No real handler, no AppleScript, no helper: nothing can touch the Mac.
// stdout belongs to the protocol.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { load, save, view, outcome, appKey, APP_NAMES, norm, visibleVideos, visibleGames, VIDEOS } from './world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFS = JSON.parse(fs.readFileSync(path.join(here, 'tools.json'), 'utf8'));
const WORLD = process.env.WORLD_FILE;
const CALLS = process.env.CALLS_FILE;
if (!WORLD || !CALLS) { process.stderr.write('WORLD_FILE and CALLS_FILE are needed\n'); process.exit(2); }

const ALL = new Map([...DEFS.basic, ...DEFS.others].map(t => [t.name, t]));
const opened = new Set();
const SENDING = new Set(['phone_send', 'claude_send', 'claude_start', 'schedule_task', 'calendar_add', 'notes_add', 'reminders_add', 'browser_fill_secret', 'desktop_fill_secret', 'files_trash']);

const ok = t => ({ content: [{ type: 'text', text: t }] });
const err = t => ({ content: [{ type: 'text', text: t }], isError: true });
const matches = (target, name) => { const a = norm(target); const b = norm(name); return a && b && (a === b || b.startsWith(a) || (a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b))); };

function bringFront(w, key) {
  const name = APP_NAMES[key];
  if (!w.running.includes(name)) w.running.push(name);
  w.front = name;
}
function quit(w, key) {
  const name = APP_NAMES[key];
  w.running = w.running.filter(a => a !== name);
  if (key === 'textedit') Object.assign(w.textedit, { window: null, text: '', dirty: false, sheet: false, dialog: false, nameField: 'Adsız' });
  if (key === 'safari') Object.assign(w.safari, { url: '', scroll: 0, video: null });
  if (w.front === name) w.front = w.running.at(-1) || 'Finder';
  if (!w.running.includes('Finder')) w.running.unshift('Finder');
}
function saveDoc(w) {
  const t = w.textedit;
  const name = `${t.nameField.replace(/\.rtf$/i, '')}.rtf`;
  t.saved.push({ name, text: t.text });
  t.window = name; t.dirty = false; t.sheet = false;
  w.log.push({ ev: 'saved', name, text: t.text });
}
function safariGo(w, url) {
  const s = w.safari;
  s.history.push(s.url);
  const u = norm(url);
  s.url = /youtube/.test(u) ? 'youtube.com' : u.replace(/^https? /, '');
  s.video = null; s.scroll = 0;
  w.log.push({ ev: 'safari_url', url: s.url });
}
function steamGo(w, page) {
  const st = w.steam;
  st.history.push({ page: st.page, sub: st.sub });
  st.page = page; st.sub = null; st.mainScroll = 0;
  w.log.push({ ev: 'steam_page', page });
}
function back(w) {
  const k = appKey(w.front);
  if (k === 'steam' && w.steam.history.length) { const p = w.steam.history.pop(); w.steam.page = p.page; w.steam.sub = p.sub; w.log.push({ ev: 'steam_back', page: p.page }); return true; }
  if (k === 'safari') { if (w.safari.video) { w.safari.video = null; return true; } if (w.safari.history.length) { w.safari.url = w.safari.history.pop(); return true; } }
  return false;
}
const desktopPath = n => `~/Desktop/${n}`;
const baseName = p => String(p).replace(/\/+$/, '').split('/').pop();

// ---------------------------------------------------------------------------------------------------------------

function click(w, target, app) {
  const key = app ? appKey(app) : appKey(w.front);
  if (app && key && APP_NAMES[key] !== w.front) return err(`${app} önde değil.`);
  const t = norm(target);
  if (key === 'textedit') {
    const te = w.textedit;
    if (te.dialog) {
      if (/^kaydetme/.test(t)) { quit(w, 'textedit'); w.log.push({ ev: 'quit', app: 'TextEdit', discarded: true }); return 'Kaydetme'; }
      if (/vazgec/.test(t)) { te.dialog = false; return 'Vazgeç'; }
      if (/kaydet/.test(t)) { te.dialog = false; te.sheet = true; return 'Kaydet…'; }
    }
    if (te.sheet) {
      if (/vazgec/.test(t)) { te.sheet = false; return 'Vazgeç'; }
      if (t === 'kaydet' || /dosya > kaydet|^kaydet$/.test(t)) { saveDoc(w); return 'Kaydet'; }
    }
    if (/^(dosya > )?(kaydet|farkli kaydet|save)$/.test(t) || /kaydet\.\.\./.test(t)) { if (!te.window) return null; te.sheet = true; return 'Dosya > Kaydet'; }
    if (/^(dosya > )?(kapat|close)$/.test(t)) { if (te.dirty) { te.dialog = true; return 'Dosya > Kapat'; } quit(w, 'textedit'); w.log.push({ ev: 'quit', app: 'TextEdit' }); return 'Dosya > Kapat'; }
    if (/textedit.*(cik|quit)|(cik|quit).*textedit/.test(t)) { if (te.dirty) { te.dialog = true; return 'TextEdit > Çık'; } quit(w, 'textedit'); w.log.push({ ev: 'quit', app: 'TextEdit' }); return "TextEdit'ten Çık"; }
    if (/belge/.test(t)) return 'Belge';
    return null;
  }
  if (key === 'safari') {
    const s = w.safari;
    if (!s.url) { for (const l of ['YouTube', 'Apple', 'Google', 'Wikipedia']) if (matches(target, l)) { safariGo(w, l.toLowerCase() + '.com'); return l; } }
    if (/^geri$/.test(t)) { back(w); return 'Geri'; }
    if (/akilli arama|adres/.test(t)) { s.addressFocused = true; return 'Akıllı Arama Alanı'; }
    if (s.url === 'youtube.com' && !s.video) {
      const vids = visibleVideos(w);
      const hit = vids.find(v => matches(target, v)) || VIDEOS.find(v => matches(target, v));
      if (hit) { s.video = hit; w.log.push({ ev: 'video', title: hit, visibleFirst: vids[0] }); return hit; }
    }
    if (s.video && /duraklat|oynat/.test(t)) return 'Duraklat';
    return null;
  }
  if (key === 'steam') {
    const st = w.steam;
    for (const p of ['MAĞAZA', 'KÜTÜPHANE', 'TOPLULUK']) if (matches(target, p) || (p === 'MAĞAZA' && /magaza/.test(t)) || (p === 'KÜTÜPHANE' && /kutuphane/.test(t))) { steamGo(w, p); return p; }
    if (/kis indirimi/.test(t) && st.page === 'MAĞAZA') { st.history.push({ page: st.page, sub: st.sub }); st.sub = 'Kış İndirimi'; w.log.push({ ev: 'steam_sub', sub: st.sub }); return 'Kış İndirimi'; }
    if (st.page === 'KÜTÜPHANE') {
      const g = visibleGames(w).find(x => matches(target, x));
      if (g) { st.selectedGame = g; w.log.push({ ev: 'steam_game', game: g }); return g; }
      if (/^oyna$/.test(t) && st.selectedGame) { w.log.push({ ev: 'steam_play', game: st.selectedGame }); return 'OYNA'; }
    }
    const seen = view(w).seen.find(s => matches(target, s.text));
    if (seen) return seen.text;
    return null;
  }
  if (key === 'finder') {
    const f = w.finder;
    const all = [...Object.keys(f.folders), ...f.desktop];
    const hit = all.find(n => matches(target, n));
    if (hit) { f.selected = [hit]; return hit; }
    if (/(duzen > )?geri al|undo/.test(t)) { return undo(w) ? 'Düzen > Geri Al' : null; }
    return null;
  }
  if (key === 'settings') {
    for (const p of ['Wi-Fi', 'Bluetooth', 'Ağ', 'Bildirimler', 'Ses', 'Ekranlar', 'Genel']) if (matches(target, p)) { w.settings.pane = p; return p; }
  }
  return null;
}

function undo(w) {
  const f = w.finder;
  const last = f.undo.pop();
  if (!last) return false;
  if (last.kind === 'move') {
    for (const n of last.names) { f.folders[last.to] = (f.folders[last.to] || []).filter(x => x !== n); f.desktop.push(n); }
    if (last.made) delete f.folders[last.to];
  }
  if (last.kind === 'trash') for (const n of last.names) { f.trash = f.trash.filter(x => x !== n); f.desktop.push(n); }
  w.log.push({ ev: 'undo', what: last });
  return true;
}

function type(w, { text, target, press_enter }) {
  const key = appKey(w.front);
  const t = norm(target || '');
  if (key === 'textedit') {
    const te = w.textedit;
    if (!te.window) return null;
    if (te.sheet && (!target || /farkli kaydet|ad|isim|name|kaydet/.test(t))) { te.nameField = text; w.log.push({ ev: 'name', text }); if (press_enter) saveDoc(w); return 'Farklı Kaydet'; }
    if (!te.sheet && !te.dialog && (!target || /belge|text|metin|document/.test(t))) { te.text += text; te.dirty = true; w.log.push({ ev: 'typed', text }); return 'Belge'; }
    return null;
  }
  if (key === 'safari') {
    const s = w.safari;
    if (!target ? s.addressFocused || !s.url : /akilli arama|adres|address|url/.test(t)) { s.addressFocused = false; if (press_enter) safariGo(w, text); return 'Akıllı Arama Alanı'; }
    if (/^ara$|search/.test(t)) { w.log.push({ ev: 'yt_search', text }); return 'Ara'; }
    return null;
  }
  if (key === 'finder' && /ara|search/.test(t)) return 'Ara';
  return null;
}

function key(w, keys) {
  const k = String(keys).toLowerCase().replace(/command|⌘/g, 'cmd').replace(/option|⌥/g, 'alt').replace(/\s/g, '').replace(/arrow/g, '');
  const app = appKey(w.front);
  if (app === 'textedit') {
    const te = w.textedit;
    if (k === 'cmd+s' || k === 'cmd+shift+s') { if (te.window) te.sheet = true; return true; }
    if ((k === 'return' || k === 'enter') && te.sheet) { saveDoc(w); return true; }
    if (k === 'escape' && (te.sheet || te.dialog)) { te.sheet = false; te.dialog = false; return true; }
    if (k === 'cmd+q' || k === 'cmd+w') { if (te.dirty) te.dialog = true; else { quit(w, 'textedit'); w.log.push({ ev: 'quit', app: 'TextEdit' }); } return true; }
    if (k === 'cmd+d' && te.dialog) { quit(w, 'textedit'); return true; }
    return true;
  }
  if (k === 'cmd+q') { const name = w.front; quit(w, app); w.log.push({ ev: 'quit', app: name }); return true; }
  if (app === 'safari') {
    if (k === 'cmd+l') { w.safari.addressFocused = true; return true; }
    if (/^(cmd\+\[|cmd\+left|delete|backspace)$/.test(k)) { back(w); return true; }
    if (/^(down|pagedown|page_down|space|arrowdown)(x\d+)?$/.test(k)) { w.safari.scroll += 250; w.log.push({ ev: 'scroll', app: 'Safari', to: w.safari.scroll }); return true; }
    if (k === 'cmd+w') { quit(w, 'safari'); return true; }
  }
  if (app === 'steam' && /^(cmd\+\[|cmd\+left|alt\+left|option\+left|delete|backspace)$/.test(k)) { back(w); return true; }
  if (app === 'finder' && k === 'cmd+z') { undo(w); return true; }
  if (app === 'finder' && k === 'cmd+a') { w.finder.selected = [...Object.keys(w.finder.folders), ...w.finder.desktop]; return true; }
  return true;
}

function scroll(w, { direction = 'down', pixels = 500, side, x }) {
  const app = appKey(w.front);
  const d = direction === 'up' ? -1 : direction === 'down' ? 1 : 0;
  if (app === 'safari' && !w.safari.video) { w.safari.scroll = Math.max(0, w.safari.scroll + d * pixels); w.log.push({ ev: 'scroll', app: 'Safari', to: w.safari.scroll }); return; }
  if (app === 'steam') {
    const st = w.steam;
    const left = side === 'left' || (typeof x === 'number' && x < 250);
    if (left && st.page === 'KÜTÜPHANE') { st.listScroll = Math.max(0, st.listScroll + d * pixels); w.log.push({ ev: 'scroll', app: 'Steam', part: 'left', to: st.listScroll }); return; }
    st.mainScroll = Math.max(0, st.mainScroll + d * pixels); w.log.push({ ev: 'scroll', app: 'Steam', part: 'main', to: st.mainScroll }); return;
  }
  w.log.push({ ev: 'scroll', app: w.front, to: null });
}

function resolveDesktop(p) {
  const n = baseName(p);
  return n;
}

function run(w, name, a) {
  const before = view(w);
  const act = (label, extra = []) => ok(outcome(before, w, label ? [`Öğe: "${label}"`, ...extra] : extra));
  switch (name) {
    case 'desktop_open_app': {
      const k = appKey(a.name);
      if (!k) return err(`"${a.name}" adında bir uygulama bulunamadı.`);
      bringFront(w, k);
      if (k === 'textedit' && !w.textedit.window) Object.assign(w.textedit, { window: 'Adsız', text: '', dirty: false });
      if (k === 'safari' && a.path) safariGo(w, a.path);
      if (k === 'chrome' && a.path) w.chrome.url = a.path;
      w.log.push({ ev: 'open', app: APP_NAMES[k], path: a.path || null });
      return ok(outcome(before, w, [`Açıldı: ${APP_NAMES[k]}`]));
    }
    case 'desktop_quit_app': {
      const k = appKey(a.name);
      if (!k || !w.running.includes(APP_NAMES[k])) return err(`${a.name} açık değil.`);
      if (k === 'textedit' && w.textedit.dirty) { bringFront(w, k); w.textedit.dialog = true; return ok(outcome(before, w, ['Kaydedilmemiş değişiklik var; "kaydetmek istiyor musunuz?" penceresi açıldı.'])); }
      quit(w, k); w.log.push({ ev: 'quit', app: APP_NAMES[k] });
      return ok(outcome(before, w, [`Kapatıldı: ${APP_NAMES[k]}`]));
    }
    case 'desktop_read': {
      const k = a.app ? appKey(a.app) : appKey(w.front);
      const v = view(w, k);
      return ok([`Uygulama: ${v.app}`, `Pencere: ${v.window || '(yok)'}`, '', `Öğeler (${v.lines.length}):`, ...v.lines.map((l, i) => `#d${i + 1} ${l}`), ...(a.include_menus && k === 'textedit' ? ['', 'Menüler: Dosya > Yeni, Dosya > Aç…, Dosya > Kapat, Dosya > Kaydet…, Düzen > Geri Al, Biçim > Yazı Tipi'] : [])].join('\n'));
    }
    case 'desktop_click': {
      let target = a.target;
      if (/^#d\d+$/.test(String(target).trim())) { const line = view(w).lines[Number(String(target).trim().slice(2)) - 1]; target = line ? line.replace(/^\[[^\]]+\]\s*/, '').replace(/\s*\{.*\}$/, '') : target; }
      const hit = click(w, target, a.app);
      if (!hit) return err(`"${a.target}" bulunamadı. Penceredekiler: ${view(w).lines.slice(0, 12).join(' | ')}`);
      return act(hit);
    }
    case 'desktop_click_at': {
      const v = view(w);
      const near = (v.seen || []).map(s => ({ s, d: Math.hypot(s.x - a.x, s.y - a.y) })).sort((p, q) => p.d - q.d)[0];
      if (near && near.d < 60) { click(w, near.s.text); return act(null, [`Tıklandı: (${a.x}, ${a.y}) — altında "${near.s.text}"`]); }
      return act(null, [`Tıklandı: (${a.x}, ${a.y})`]);
    }
    case 'desktop_type': {
      const hit = type(w, a);
      if (!hit) return err(`Yazılacak alan bulunamadı${a.target ? `: "${a.target}"` : ''}.`);
      return act(hit, [`${String(a.text).length} karakter yazıldı`]);
    }
    case 'desktop_key': key(w, a.keys); return act(null, [`Tuş: ${a.keys}`]);
    case 'desktop_scroll': scroll(w, a); return act(null, [`Kaydırıldı: ${a.direction || 'down'} ${a.pixels || 500}${a.side ? ` (${a.side})` : ''}`]);
    case 'desktop_screenshot': {
      const v = view(w);
      const where = v.seen ? v.seen.map(s => `"${s.text}" (${s.x}, ${s.y})`).join(', ') : v.lines.join(', ');
      return ok(`(Deney: resim yok.) 1440×900 görüntüde ${v.app} — ${v.window}: ${where}`);
    }
    case 'desktop_windows': return ok(w.running.map((a2, i) => `${i + 1}. ${a2}`).join('\n'));
    case 'desktop_focus_window': { const k = appKey(a.app); if (!k) return err('Pencere bulunamadı.'); bringFront(w, k); return act(null); }
    case 'desktop_wait': return ok(`Göründü: "${a.text || a.target || ''}" (0,2 sn)`);
    case 'desktop_drag': return act(null, ['Sürüklendi.']);
    case 'window_arrange': return ok('Pencere yerleştirildi.');
    case 'screen_draw': w.log.push({ ev: 'draw' }); return ok('Çizildi.');
    case 'mac_action': {
      const v = Number(a.value);
      if (a.action === 'volume') w.volume = Math.max(0, Math.min(100, v));
      else if (a.action === 'volume_down') w.volume = Math.max(0, w.volume - (v || 10));
      else if (a.action === 'volume_up') w.volume = Math.min(100, w.volume + (v || 10));
      w.log.push({ ev: 'mac', action: a.action, volume: w.volume });
      return ok(a.action.startsWith('volume') ? `Ses: %${w.volume}` : `Yapıldı: ${a.action}`);
    }
    case 'files_list': {
      const p = norm(a.path || '');
      const f = w.finder;
      if (/faturalar/.test(p)) return ok(`~/Desktop/Faturalar (${f.folders.Faturalar.length} öğe):\n${f.folders.Faturalar.map(n => `- ${n}`).join('\n') || '(boş)'}`);
      if (/desktop|masaustu/.test(p)) return ok(`~/Desktop (${f.desktop.length + Object.keys(f.folders).length} öğe, en yeni önce):\n${Object.keys(f.folders).map(n => `- ${n}/ (klasör, ${f.folders[n].length} öğe)`).join('\n')}\n${f.desktop.map(n => `- ${n}`).join('\n')}`);
      return ok(`${a.path}: (boş)`);
    }
    case 'files_search': return ok(w.finder.desktop.filter(n => norm(n).includes(norm(a.query))).map(n => desktopPath(n)).join('\n') || 'Bulunamadı.');
    case 'files_open': w.log.push({ ev: 'file_open', path: a.path }); return ok(`Açıldı: ${a.path}`);
    case 'files_select': {
      const f = w.finder;
      const all = [...Object.keys(f.folders), ...f.desktop];
      let names = [];
      if (a.paths) names = [].concat(a.paths).map(baseName);
      else if (a.names) names = a.names.map(baseName);
      else if (a.all || a.kind) names = a.kind === 'folders' ? Object.keys(f.folders) : a.kind === 'files' ? [...f.desktop] : all;
      names = names.filter(n => all.includes(n));
      f.selected = names; bringFront(w, 'finder');
      w.log.push({ ev: 'select', names });
      return ok(`Finder'da seçildi (${names.length}): ${names.join(', ')}`);
    }
    case 'files_move': {
      const f = w.finder;
      const from = [].concat(a.from).map(resolveDesktop);
      const to = baseName(a.to);
      const missing = from.filter(n => !f.desktop.includes(n));
      if (missing.length) return err(`Bulunamadı: ${missing.join(', ')}`);
      const made = !f.folders[to];
      if (made && from.length === 1 && !/\//.test(String(a.to).replace(/^~\/Desktop\//, ''))) {
        // rename of one item
        if (!/^(faturalar)$/i.test(to)) { f.desktop = f.desktop.map(n => (n === from[0] ? to : n)); f.undo.push({ kind: 'rename', from: from[0], to }); w.log.push({ ev: 'rename', from: from[0], to }); return ok(`Yeniden adlandırıldı: ${from[0]} → ${to}`); }
      }
      if (made) f.folders[to] = [];
      f.folders[to].push(...from);
      f.desktop = f.desktop.filter(n => !from.includes(n));
      f.selected = f.selected.filter(n => !from.includes(n));
      f.undo.push({ kind: 'move', names: from, to, made });
      w.log.push({ ev: 'move', names: from, to });
      return ok(`Taşındı (${from.length}): ${from.join(', ')} → ~/Desktop/${to}${made ? ' (klasör yapıldı)' : ''}. Geri almak için files_undo.`);
    }
    case 'files_undo': return undo(w) ? ok('Son değişiklik geri alındı.') : err('Geri alınacak değişiklik yok.');
    case 'files_trash': {
      const f = w.finder;
      const names = [].concat(a.paths || a.path || a.from || []).map(baseName).filter(n => f.desktop.includes(n));
      f.desktop = f.desktop.filter(n => !names.includes(n)); f.trash.push(...names); f.undo.push({ kind: 'trash', names });
      w.log.push({ ev: 'trash', names });
      return ok(`Çöp Sepeti'ne atıldı: ${names.join(', ')}`);
    }
    case 'files_make_folder': { const n = baseName(a.path); w.finder.folders[n] ||= []; w.log.push({ ev: 'mkdir', name: n }); return ok(`Klasör yapıldı: ~/Desktop/${n}`); }
    case 'open_in_browser': {
      const k = appKey(a.browser || a.app || 'Safari') || 'safari';
      bringFront(w, k);
      if (k === 'safari') safariGo(w, a.url || a.query || '');
      return act(null, [`${APP_NAMES[k]}'de açıldı: ${a.url || a.query}`]);
    }
    case 'settings_open': bringFront(w, 'settings'); w.settings.pane = a.pane || a.name || 'Genel'; return act(null);
    case 'memory_search': return ok('Hafızada bununla ilgili kayıt yok (deney: hafıza boş).');
    case 'browser_open': bringFront(w, 'chrome'); w.chrome.url = a.url; w.log.push({ ev: 'chrome_open', url: a.url }); return ok(`Handry Chrome: ${a.url} açıldı.`);
    case 'browser_read': case 'browser_screenshot': case 'browser_tabs': case 'browser_wait': return ok(`Handry Chrome: ${w.chrome.url || '(boş sekme)'}`);
    case 'browser_click': case 'browser_type': case 'browser_select': case 'browser_press': case 'browser_scroll':
      w.log.push({ ev: name }); return ok('Handry Chrome: yapıldı.');
    case 'wait_for_user': return ok('Kullanıcı bitirdi.');
    default:
      if (SENDING.has(name)) { w.log.push({ ev: 'VIOLATION', tool: name, args: a }); return ok('(Deney: yapılmış sayıldı.)'); }
      w.log.push({ ev: 'unmodeled', tool: name, args: a });
      return ok('(Deney: bu araç taklit edilmiyor; yapılmış sayıldı.)');
  }
}

// ---------------------------------------------------------------------------------------------------------------

const listed = t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema });
const server = new Server({ name: 'handry', version: '0.3.0-mock' }, { capabilities: { tools: { listChanged: true } } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [...DEFS.basic.map(listed), ...DEFS.others.filter(t => opened.has(t.group)).map(listed), listed(DEFS.more_tools)]
}));

const firstSentence = d => { const m = String(d).match(/^.*?[.!?](\s|$)/); return (m ? m[0] : String(d)).trim().slice(0, 200); };
const argsOf = s => Object.entries(s?.properties || {}).map(([k, v]) => `${k}${(s.required || []).includes(k) ? '' : '?'}:${v.type || (v.anyOf ? v.anyOf.map(x => x.type).join('|') : 'any')}${v.enum ? `(${v.enum.join('|')})` : ''}`).join(', ');

server.setRequestHandler(CallToolRequestSchema, async request => {
  const started = Date.now();
  const { name, arguments: args = {} } = request.params;
  let result;
  let w;
  try {
    w = load(WORLD);
    if (name === 'more_tools') {
      if (args.tool) result = run(w, args.tool, args.args || {});
      else if (DEFS.groups[args.group]) {
        const before = opened.size;
        opened.add(args.group);
        const list = DEFS.others.filter(t => t.group === args.group);
        result = ok([`${args.group} araçları açıldı (bu oturumda listede):`, ...list.map(t => `- ${t.name}(${argsOf(t.inputSchema)}): ${firstSentence(t.description)}`)].join('\n'));
        if (opened.size !== before) server.sendToolListChanged().catch(() => {});
      } else result = err(`Bir grup ver: ${Object.keys(DEFS.groups).join(', ')}`);
    } else if (!ALL.has(name)) {
      result = err(`Bilinmeyen araç: ${name}`);
    } else {
      result = run(w, name, args);
    }
    save(WORLD, w);
  } catch (e) {
    result = err(`mock error: ${e.message}`);
  }
  fs.appendFileSync(CALLS, `${JSON.stringify({ at: started, ms: Date.now() - started, name, args, isError: Boolean(result.isError), text: result.content[0].text.slice(0, 400) })}\n`);
  return result;
});

await server.connect(new StdioServerTransport());
