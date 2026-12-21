// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Sadece göster" (show-only) mode (core/show-only.js state, guard/show-only.js rules). With the mode on Handry looks,
// reads, draws, waits and asks, and does nothing to the Mac. Stand-ins only (made-up tools and helper, a made-up front
// app, talker and eye, a made-up clock, a throwaway Handry home and Mac index): no real app, mouse, key, picture of
// the screen, drawing on the real screen or sound; Jev off; no server, no model.
//   - the state file and the rules in both languages (and the sentences that must not turn it on);
//   - the allow-list over EVERY registered tool (each is allowed or refused; arguments that change something refuse;
//     unknown, new and older-prefix tools are refused), and callTool really in front of every tool;
//   - every door: the fast path's routes (sure rules, chains, timers, loops, triggers, profiles, "bir daha"), ACT,
//     recipes, a profile plan, instant words, the watcher's CLICK / KEY / PHOTO, scheduled tasks, a loop already running;
//   - the talk: the mode line in the message, a sure command is not done and reaches the pilot's door instead, the
//     worker's message and prompts carry the rules; the way out ("tamam artık sen yap") works and is nothing while off;
//   - mode off: nothing changes (the same commands call the tools);
//   - the app: the menu item next to Silent Mode, the mark in the menu bar, the file written and read back
//     (compiled into the temp folder only, never dist/, never installed).
// Usage: node tests/show-only-e2e.mjs [--no-swift]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-showonly-'));
const HOMEDIR = path.join(root, 'home');
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_INDEX_HOME = HOMEDIR;
process.env.JEVIS_APP_DIRS = path.join(root, 'Applications');
process.env.JEVIS_CLAUDE_PROJECTS_DIR = path.join(HOMEDIR, '.claude', 'projects');
Object.assign(process.env, { JEVIS_JEV: 'off', JEVIS_LANG: 'tr', JEVIS_NO_CHAT: '1', JEVIS_SCREEN: 'off', JEVIS_TALKER: 'on', JEVIS_TEST_POWER: 'record', JEVIS_TEST_NOTIFY: 'record',
  JEVIS_TEST_CONFIRM: 'deny', JEVIS_TIMER_TICK_MS: '150', JEVIS_CALLER: 'Test · sadece göster' });
delete process.env.JEVIS_NO_TIMERS;
delete process.env.JEVIS_ACT;

const mk = p => fs.mkdirSync(p, { recursive: true });
for (const [name, id] of [['Spotify', 'com.spotify.client'], ['Safari', 'com.apple.Safari'], ['Finder', 'com.apple.finder'], ['Keynote', 'com.apple.iWork.Keynote']]) {
  mk(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents'));
  fs.writeFileSync(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents', 'Info.plist'), `<?xml version="1.0"?><plist><dict><key>CFBundleIdentifier</key>\n<string>${id}</string></dict></plist>`);
}
for (const d of ['Desktop', 'Documents', 'Downloads']) mk(path.join(HOMEDIR, d));
mk(process.env.JEVIS_HOME);

const computer = await import('../core/computer.js');
const quick = await import('../core/quick.js');
const router = await import('../core/router.js');
const loop = await import('../core/loop.js');
const triggers = await import('../core/triggers.js');
const timers = await import('../core/timers.js');
const act = await import('../core/act.js');
const profiles = await import('../core/profiles.js');
const recipes = await import('../core/recipes.js');
const W = await import('../core/watcher.js');
const { createInstant } = await import('../core/instant.js');
const { createTalk } = await import('../core/talk.js');
const { createTalker, talkerPrompt } = await import('../core/talker.js');
const { pilotPrompt } = await import('../core/pilot.js');
const { brainPrompt } = await import('../brain/common.js');
const { runCommand } = await import('../core/runner.js');
const state = await import('../core/show-only.js');
const guard = await import('../guard/show-only.js');
const toolsMod = await import('../core/tools.js');
const desktop = await import('../hands/desktop.js');
await computer.buildIndex({ reason: 'test' });
// whatever goes wrong below, the real helper (the real mouse, keys, windows) is never reached
desktop.useFakeHelper(args => (args[0] === 'trusted' ? { trusted: true } : { ok: true }));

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
const FILE = path.join(process.env.JEVIS_HOME, 'show-only.json');
const on = () => state.setShowOnly(true);
const off = () => state.setShowOnly(false);

// ------------------------------------------------------------------------------------------------------------
// Stand-ins

const FINDER = { app: 'Finder', bundleId: 'com.apple.finder', window: 'Masaüstü', pid: 1 };
const RESOLVE = { app: 'DaVinci Resolve', bundleId: 'com.blackmagic-design.DaVinciResolve', window: 'Proje 1 - Edit', pid: 11 };
/** Stand-in tools for the router's fast path: every call is written down. */
function fakeTools(front = FINDER) {
  const t = { calls: [], front };
  t.callTool = async (name, args) => {
    t.calls.push({ name, args });
    const text = name === 'desktop_apps' ? '▶ Finder (com.apple.finder)\nSafari (com.apple.Safari)' : name === 'mac_action' ? `ok ${args.action} ${args.value ?? ''}` : `ok ${name}`;
    return { content: [{ type: 'text', text }] };
  };
  t.frontmost = async () => t.front;
  t.names = () => t.calls.map(c => c.name).join(' ');
  return t;
}
const overlayFile = path.join(process.env.JEVIS_HOME, 'overlay.json');

// ------------------------------------------------------------------------------------------------------------
await check('Durum dosyası: yoksa ya da bozuksa kapalı; { on, at } yazılır; kapanıp açılınca (yeniden başlatma) aynı kalır', () => {
  const none = state.showOnlyOn();
  fs.writeFileSync(FILE, '{ bozuk');
  const broken = state.showOnlyOn();
  state.setShowOnly(true);
  const file = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const onNow = state.showOnlyOn() && guard.showOnlyOn();
  state.setShowOnly(false);
  const file2 = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  return { ok: !none && !broken && file.on === true && file.at > 0 && onNow && file2.on === false && !state.showOnlyOn() && !fs.readdirSync(process.env.JEVIS_HOME).some(f => f.endsWith('.tmp')), note: JSON.stringify([file, file2]) };
});

// ------------------------------------------------------------------------------------------------------------
await check('Kurallar: açma ve kapatma cümleleri Türkçe ve İngilizce; "artık sen yap" sadece mod açıkken', () => {
  const ON = ['sadece göster', 'Sadece göster modunu aç', 'sadece göster modu aç', 'sadece göster moduna geç', 'sadece göster modunu başlat', 'bana göster, sen yapma', 'bana göster sen yapma', 'göster ama yapma', 'sen yapma bana göster',
    "show me, don't do it", "show me don't do it", "Show me how, but don't do it", "just show me, don't do it", 'show only mode on', 'show only mode', 'turn on show only mode', 'enable show-only mode', 'show only', "don't do it, just show me"];
  const OFF = ['sadece göster modunu kapat', 'sadece göster modunu bitir', 'sadece göster modundan çık', 'sadece göster modu kapansın', 'show only mode off', 'turn off show only mode', 'exit show-only mode', 'disable show only mode'];
  const SOFT = ['tamam artık sen yap', 'Tamam, artık sen yap.', 'artık sen yap', 'sen yap artık', 'yapabilirsin', "you can do it now", 'you can do it', 'okay you can do it now', 'go ahead and do it'];
  // sentences that are requests, or other modes, or plain talk: never this mode
  const NO = ['bana hava durumunu göster', 'show me the file', 'sadece bunu göster', 'göster', 'dosyayı göster', 'show me', 'sadece göster bana dosyayı', 'sesi kıs', 'sessiz mod aç', 'sadece sesi göster', 'just show me the weather', 'sadece göster modu nedir',
    'ekranı izle', 'sen yap', 'oyun modu aç', 'ekranda göster', 'bana ayarları göster', 'show me where the button is'];
  const bad = [];
  off();
  for (const t of ON) { const d = quick.quickStep(t); if (d?.route !== 'show_only' || d.args.on !== true || !d.certain) bad.push(`aç: "${t}" → ${JSON.stringify(d)}`); }
  for (const t of OFF) { const d = quick.quickStep(t); if (d?.route !== 'show_only' || d.args.on !== false) bad.push(`kapat: "${t}" → ${JSON.stringify(d)}`); }
  for (const t of NO) { const d = quick.quickStep(t); if (d?.route === 'show_only') bad.push(`yakalanmamalıydı: "${t}"`); }
  // the plain way out: nothing while the mode is off (it is just talk: an answer to a question, "you do it")
  for (const t of SOFT) { const d = quick.quickStep(t); if (d?.route === 'show_only') bad.push(`kapalıyken: "${t}" → ${JSON.stringify(d)}`); }
  on();
  for (const t of SOFT) { const d = quick.quickStep(t); if (d?.route !== 'show_only' || d.args.on !== false) bad.push(`açıkken: "${t}" → ${JSON.stringify(d)}`); }
  for (const t of NO.filter(x => !['sen yap'].includes(x))) { const d = quick.quickStep(t); if (d?.route === 'show_only') bad.push(`açıkken yakalanmamalıydı: "${t}"`); }
  off();
  // a mode, never a step of a chain or a trigger
  const trig = quick.NOT_TRIGGERABLE.has('show_only') && quick.CHAINABLE.has('show_only');
  return { ok: !bad.length && trig, note: bad.length ? bad.join('\n') : `${ON.length} açma, ${OFF.length} kapatma, ${SOFT.length} "sen yap", ${NO.length} başka` };
});

// ------------------------------------------------------------------------------------------------------------
// The allow-list over every registered tool. The expectation is written out here, on purpose, not read from the module.
const EXPECT_ALLOWED = new Set(['browser_read', 'browser_screenshot', 'browser_verify', 'browser_table', 'browser_tabs', 'browser_wait', 'wait_for_user',
  'desktop_apps', 'desktop_read', 'desktop_look', 'desktop_windows', 'desktop_screenshot', 'desktop_wait', 'screen_marks', 'screen_draw', 'screen_watch',
  'files_list', 'files_search', 'files_recent', 'files_read', 'project_activity', 'memory_search', 'memory_list',
  'scheduled_tasks', 'watch_list', 'claude_sessions', 'reminders_list', 'calendar_events', 'notes_find', 'site_permissions', 'jev_ask',
  'cancel_scheduled', 'watch_stop', 'mac_action']);
const EXPECT_REFUSED = ['browser_open', 'browser_click', 'browser_type', 'browser_fill', 'browser_select', 'browser_check', 'browser_upload', 'browser_fill_secret', 'browser_new_password', 'totp_code',
  'browser_download', 'browser_save_value', 'browser_sessions', 'verification_code', 'login_window', 'human_mode', 'browser_press', 'browser_scroll', 'browser_back', 'browser_solve_captcha',
  'desktop_open_app', 'settings_open', 'desktop_quit_app', 'desktop_click', 'desktop_type', 'desktop_key', 'phone_send', 'desktop_click_at', 'desktop_drag', 'desktop_fill_secret', 'window_arrange',
  'desktop_scroll', 'desktop_focus_window', 'desktop_space', 'files_open', 'open_in_browser', 'files_select', 'files_make_folder', 'files_move', 'files_copy', 'files_trash', 'files_undo',
  'spotify_play', 'music_play', 'notes_add', 'reminders_add', 'calendar_add', 'schedule_task', 'watch_start', 'claude_start', 'claude_send', 'memory_save', 'memory_forget',
  'handry_do', 'handry_teach', 'site_note'];

await check('Güvenli liste: kayıtlı HER araç ya listede ya da reddedilir (araç sayısı, her biri tek tek; listede olmayan ad yok)', () => {
  const names = toolsMod.TOOLS.map(t => t.name);
  const bad = [];
  for (const n of names) {
    const v = guard.toolVerdict(n, {});
    const wantOk = EXPECT_ALLOWED.has(n);
    // (the ones that need arguments to be allowed answer for {} too: browser_tabs lists, desktop_screenshot of the front window; mac_action and screen_watch need the right arguments, below)
    const needsArgs = ['screen_watch', 'mac_action'];
    if (needsArgs.includes(n)) { if (v.ok) bad.push(`${n}: argümansız geçmemeliydi`); continue; }
    if (v.ok !== wantOk) bad.push(`${n}: ${v.ok ? 'geçti' : 'reddedildi'} (beklenen ${wantOk ? 'geçsin' : 'reddedilsin'})`);
  }
  // nothing is in neither of my two lists: a new tool must be decided here
  const unlisted = names.filter(n => !EXPECT_ALLOWED.has(n) && !EXPECT_REFUSED.includes(n));
  const missing = [...EXPECT_ALLOWED, ...EXPECT_REFUSED].filter(n => !names.includes(n));
  const dead = Object.keys(guard.ALLOWED).filter(n => !names.includes(n) && n !== 'more_tools');
  const more = guard.toolVerdict(toolsMod.MORE_TOOLS.name, { group: 'files' }).ok;
  if (unlisted.length) bad.push(`iki listede de yok (yeni araç mı?): ${unlisted.join(', ')}`);
  if (missing.length) bad.push(`kayıtlı olmayan ad: ${missing.join(', ')}`);
  if (dead.length) bad.push(`güvenli listede ölü ad: ${dead.join(', ')}`);
  if (!more) bad.push('more_tools geçmeliydi');
  return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${names.length} araç: ${names.filter(n => EXPECT_ALLOWED.has(n)).length} geçer, ${names.filter(n => !EXPECT_ALLOWED.has(n)).length} reddedilir; more_tools geçer` };
});

await check('Güvenli liste: argümanla değişen araçlar (sekme kapat, izin kaldır, izleme ayarı, ada göre ekran görüntüsü, mac_action); bilinmeyen, yeni ve eski önekli araçlar reddedilir', () => {
  const V = (n, a) => guard.toolVerdict(n, a).ok;
  const bad = [];
  const want = (label, got, exp) => { if (got !== exp) bad.push(`${label}: ${got}`); };
  want('browser_tabs list', V('browser_tabs', { action: 'list' }), true);
  want('browser_tabs {}', V('browser_tabs', {}), true);
  for (const a of ['switch', 'close', 'to_window']) want(`browser_tabs ${a}`, V('browser_tabs', { action: a, tab: '1' }), false);
  want('site_permissions liste', V('site_permissions', {}), true);
  want('site_permissions kaldır', V('site_permissions', { remove: 2 }), false);
  want('screen_watch süreli', V('screen_watch', { seconds: 30, per_minute: 60 }), true);
  want('screen_watch ayar', V('screen_watch', { per_minute: 60, on: true }), false);
  want('desktop_screenshot', V('desktop_screenshot', {}), true);
  want('desktop_screenshot app', V('desktop_screenshot', { app: 'Safari' }), false);
  for (const a of ['now_playing', 'notify']) want(`mac_action ${a}`, V('mac_action', { action: a }), true);
  for (const a of ['volume', 'volume_up', 'mute', 'brightness', 'dark_mode', 'lock_screen', 'sleep', 'restart', 'shutdown', 'screenshot', 'play_pause', 'next_track', 'spotify_search', 'note']) want(`mac_action ${a}`, V('mac_action', { action: a, value: '0' }), false);
  // drawing, waiting, steps
  want('screen_draw steps', V('screen_draw', { steps: [{ desktop: 'Kaydet', note: 'buraya' }], seconds: 60 }), true);
  want('desktop_wait change', V('desktop_wait', { change: true, seconds: 60, region: { x: 0, y: 0, w: 10, h: 10 } }), true);
  want('desktop_wait text', V('desktop_wait', { text: 'Safari', app: 'Safari' }), true);
  // unknown, new, older prefixes, MCP prefixes
  want('yeni araç', V('brand_new_tool', {}), false);
  want('boş ad', V('', {}), false);
  want('jevis_do', V('jevis_do', { command: 'sesi kıs' }), false);
  want('inaro_teach', V('inaro_teach', {}), false);
  want('mcp__handry__desktop_click', V('mcp__handry__desktop_click', {}), false);
  want('mcp__handry__browser_read', V('mcp__handry__browser_read', {}), true);
  want('jevis_desktop_read (eski önek, bilinmeyen)', V('jevis_desktop_read', {}), false);
  // a refused result tells the model what to do (both languages), and a new tool is refused with the same text
  const text = guard.refusalText('desktop_click');
  process.env.JEVIS_LANG = 'en';
  const en = guard.refusalText('desktop_click');
  process.env.JEVIS_LANG = 'tr';
  if (!/Sadece göster/.test(text) || !/screen_draw/.test(text) || !/Show only/i.test(en) || !/screen_draw/.test(en)) bad.push(`ret metni: ${text} | ${en}`);
  return { ok: !bad.length, note: bad.join('\n') };
});

await check('callTool: her aracın önünde (kaynakta tool.run\'dan önce); kapalıyken geçer; açıkken desktop araçları yardımcıya hiç ulaşmaz, okuma ve çizim geçer; ret kayda yazılır', async () => {
  const helper = [];
  desktop.useFakeHelper(args => {
    helper.push(args[0]);
    if (args[0] === 'trusted') return { trusted: true };
    if (args[0] === 'apps') return { apps: [{ name: 'Finder', bundleId: 'com.apple.finder', pid: 100 }] };
    if (args[0] === 'frontmost') return { app: 'Finder', pid: 100, bundleId: 'com.apple.finder', window: 'Belgeler', windowId: 7, bounds: { X: 0, Y: 0, Width: 800, Height: 600 } };
    return { ok: true };
  });
  const src = fs.readFileSync(new URL('../core/tools.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export async function callTool'));
  const before = body.indexOf('showOnlyBlock(name, args)') > 0 && body.indexOf('showOnlyBlock(name, args)') < body.indexOf('tool.run(args)');
  const text = r => r.content.map(c => c.text).join('\n');
  const call = async (n, a) => { helper.length = 0; const r = await toolsMod.callTool(n, a); return { r, helper: [...helper], text: text(r) }; };
  off();
  const open = await call('desktop_key', { keys: 'cmd+k' });
  on();
  const REFUSED = [['desktop_click', { target: 'Kaydet' }], ['desktop_key', { keys: 'cmd+k' }], ['desktop_type', { text: 'merhaba' }], ['desktop_scroll', { direction: 'down' }], ['desktop_open_app', { name: 'Safari' }],
    ['desktop_quit_app', { name: 'Safari' }], ['desktop_click_at', { x: 10, y: 10 }], ['desktop_drag', { from: 'a', to: 'b' }], ['window_arrange', { layout: 'left' }], ['desktop_focus_window', { app: 'Finder' }]];
  const refused = [];
  for (const [n, a] of REFUSED) { const o = await call(n, a); if (!o.r.isError || !/Sadece göster/.test(o.text) || o.helper.length) refused.push(`${n}: ${o.r.isError} ${o.helper.join(',')} ${o.text.slice(0, 40)}`); }
  const apps = await call('desktop_apps', {});
  const draw = await call('screen_draw', { shape: 'note', text: '1. Dock\'taki Safari simgesine bas' });
  const log = fs.readdirSync(path.join(process.env.JEVIS_HOME, 'logs')).map(f => fs.readFileSync(path.join(process.env.JEVIS_HOME, 'logs', f), 'utf8')).join('\n').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const logged = log.some(e => e.tool === 'desktop_click' && e.ok === false && /Sadece göster/.test(e.summary));
  // a job already running: its next action is refused (the mode was switched on between two actions)
  off();
  const a1 = await call('desktop_key', { keys: 'down' });
  on();
  const a2 = await call('desktop_key', { keys: 'down' });
  off();
  const back = await call('desktop_key', { keys: 'down' });
  const drawn = fs.existsSync(overlayFile) && /Safari/.test(fs.readFileSync(overlayFile, 'utf8'));
  return {
    ok: before && !open.r.isError && open.helper.includes('key') && !refused.length && !apps.r.isError && apps.helper.includes('apps') && !draw.r.isError && drawn && logged
      && !a1.r.isError && a2.r.isError && !a2.helper.includes('key') && !back.r.isError && back.helper.includes('key'),
    note: `kaynak sırası ${before} · kapalıyken ${open.helper} · reddedilenler: ${refused.join(' | ') || 'hepsi'} · okuma ${apps.helper} · çizim ${draw.r.isError ? draw.text : 'tamam'} ${drawn} · kayıt ${logged} · iş ortasında ${a1.r.isError}/${a2.r.isError}/${back.r.isError}`
  };
});

// ------------------------------------------------------------------------------------------------------------
// The fast path's routes

const BLOCKED = ['sesi kıs', 'parlaklığı artır', "Safari'yi aç", "Safari'yi kapat", 'aşağı kaydır', 'sağa bas', 'kopyala', 'bir daha', 'ekran görüntüsü al', 'karanlık modu aç', 'sessize al',
  'şunu yaz: merhaba', 'youtube aç', "Spotify'ı aç", 'ekranı kilitle', 'dur diyene kadar aşağı kaydır', "her 'sonraki' dediğimde sağ ok'a bas", "10 dakika sonra bilgisayarı uyut",
  "yarın 9'da ekranı kilitle", 'bilgisayarı kapat', "Safari'yi aç sonra aşağı kaydır", 'masaüstü 2ye geç', 'pencereyi büyüt'];
const ALLOWED_NOW = [['açık uygulamalar neler', 'desktop_apps'], ['hangi şarkı çalıyor', 'mac_action'], ['tetikleyiciler neler', ''], ['zamanlayıcılar neler', 'scheduled_tasks']];

await check('Hızlı yol: açıkken yapan 22 cümlenin hiçbiri araç çalıştırmaz, zamanlayıcı kurmaz, döngü başlatmaz; hepsi beyne (gösterme) bırakılır; not "Sadece göster"', async () => {
  const tools = fakeTools();
  router.useFakes(tools);
  triggers.removeTriggers();
  on();
  const bad = [];
  for (const text of BLOCKED) {
    const before = tools.calls.length;
    const out = await router.tryFast(text, () => {});
    if (out.handled || tools.calls.length !== before) bad.push(`"${text}" → ${out.handled ? out.text : 'araç ' + tools.names()}`);
  }
  const noTimers = timers.listJobs().length === 0 && !loop.looping() && triggers.listTriggers().length === 0;
  const power = fs.existsSync(path.join(process.env.JEVIS_HOME, 'power-test.log'));
  // the sure decision itself is still made (the pilot or the worker hears what was asked); the note says why it wasn't done
  const noted = await router.tryFast('Safari\'yi aç', () => {});
  const noteOk = /Sadece göster/.test(noted.note || '');
  off();
  router.useFakes(null);
  if (!noTimers) bad.push(`zamanlayıcı ${timers.listJobs().length} döngü ${Boolean(loop.looping())} tetikleyici ${triggers.listTriggers().length}`);
  if (power) bad.push('güç işlemi kaydedildi');
  if (!noteOk) bad.push(`not: ${noted.note}`);
  return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${BLOCKED.length} cümle reddedildi` };
});

await check('Hızlı yol: açıkken okuma ve kendi modları çalışır (açık uygulamalar, ne çalıyor, zamanlayıcı listesi, sessiz mod, ekranı izle, imleç, tetikleyici listesi); kapatma cümlesi çalışır', async () => {
  const tools = fakeTools();
  router.useFakes(tools);
  on();
  const bad = [];
  for (const [text, tool] of ALLOWED_NOW) {
    const before = tools.calls.length;
    const out = await router.tryFast(text, () => {});
    if (!out.handled || (tool && tools.calls[before]?.name !== tool)) bad.push(`"${text}" → ${out.handled} ${tools.names()} ${out.note || ''}`);
  }
  const silentOn = await router.tryFast('sessiz mod aç', () => {});
  const silentOff = await router.tryFast('sessiz modu kapat', () => {});
  const cursor = await router.tryFast('imleci normal yap', () => {});
  const watch = await router.tryFast('ekranı izlemeyi bırak', () => {});
  for (const [n, o] of [['sessiz mod aç', silentOn], ['sessiz modu kapat', silentOff], ['imleci normal yap', cursor], ['izlemeyi bırak', watch]]) if (!o.handled) bad.push(`"${n}" çalışmadı: ${o.note}`);
  const mem = await router.tryFast('ne hatırlıyorsun', () => {});
  const memSave = await router.tryFast('bunu unutma: en sevdiğim renk mor', () => {});
  if (!mem.handled) bad.push(`hafıza listesi: ${mem.note}`);
  if (memSave.handled) bad.push('hafızaya yazma çalışmamalıydı');
  const again = await router.tryFast('sadece göster modu aç', () => {});
  const stillOn = state.showOnlyOn();
  // the way out, in words
  const out1 = await router.tryFast('tamam artık sen yap', () => {});
  const wasOffAfter = !state.showOnlyOn();
  router.useFakes(null);
  if (!/zaten açık/.test(again.text || '') || !stillOn) bad.push(`tekrar açma: ${again.text}`);
  if (!out1.handled || !wasOffAfter || !/kapandı/.test(out1.text)) bad.push(`çıkış: ${out1.text} ${wasOffAfter}`);
  // while off, "tamam artık sen yap" is no command: nothing is said, nothing changes
  const talk = quick.quickStep('tamam artık sen yap');
  if (talk) bad.push('kapalıyken yakalandı');
  return { ok: !bad.length, note: bad.join('\n') || 'okumalar ve modlar geçti, "tamam artık sen yap" kapattı' };
});

await check('Hızlı yol: sözle açılıp kapanır ("sadece göster" → durum dosyası); kapalıyken aynı cümleler araçları çalıştırır (mod kapalı = hiçbir şey değişmez)', async () => {
  const tools = fakeTools();
  router.useFakes(tools);
  off();
  const a = await router.tryFast('sadece göster', () => {});
  const fileOn = JSON.parse(fs.readFileSync(FILE, 'utf8')).on === true;
  const refused = await router.tryFast('sesi kıs', () => {});
  const b = await router.tryFast('sadece göster modunu kapat', () => {});
  const fileOff = JSON.parse(fs.readFileSync(FILE, 'utf8')).on === false;
  const did = [];
  for (const text of ['sesi kıs', "Safari'yi aç", 'aşağı kaydır', 'kopyala', 'ekranı kilitle']) {
    const before = tools.calls.length;
    const out = await router.tryFast(text, () => {});
    did.push(`${text}: ${out.handled && tools.calls.length > before ? 'yapıldı' : 'YAPILMADI ' + (out.note || '')}`);
  }
  const timerJob = await router.tryFast('10 dakika sonra ekranı kilitle', () => {});
  timers.cancelJobs('all');
  router.useFakes(null);
  const allDone = did.every(d => /yapıldı$/.test(d));
  return { ok: a.handled && /açık/.test(a.text) && fileOn && !refused.handled && b.handled && fileOff && allDone, note: `${a.text} | ${refused.handled} | ${b.text} | ${did.join(' | ')} | zamanlayıcı ${timerJob.handled}` };
});

await check('Profil komutu (DaVinci Resolve öndeyken "dur", "kes", "kare ileri"): açıkken tuş basılmaz; kapalıyken basılır', async () => {
  const tools = fakeTools(RESOLVE);
  router.useFakes(tools);
  const words = ['dur', 'kes', 'bir kare ileri', 'başlat'];
  on();
  const refused = [];
  for (const w of words) { const out = await router.tryFast(w, () => {}); if (out.handled) refused.push(w); }
  const pressedOn = tools.calls.length;
  off();
  const done = [];
  for (const w of words) { const out = await router.tryFast(w, () => {}); if (out.handled) done.push(w); }
  router.useFakes(null);
  profiles.forgetFront();
  return { ok: !refused.length && pressedOn === 0 && done.length === words.length && tools.calls.some(c => c.name === 'desktop_key'), note: `açıkken yapılan: ${refused.join(',') || '-'} (araç ${pressedOn}) · kapalıyken: ${done.join(',')} · ${tools.names()}` };
});

await check('Profil planı (core/profiles.js › runPlan, anında sözlerin ve profil komutunun yolu): açıkken ilk tuştan önce reddeder; kapalıyken çalışır', async () => {
  const calls = [];
  const callTool = async (name, args) => { calls.push(name); return { content: [{ type: 'text', text: 'ok' }] }; };
  const plan = profiles.profileActions('davinci-resolve', 'stop', {});
  const cut = profiles.profileActions('davinci-resolve', 'cut', { backMs: 1200 });
  on();
  const a = await profiles.runPlan(plan, { callTool });
  const b = await profiles.runProfileCommand('davinci-resolve', 'cut', { backMs: 1200, callTool });
  const c = await profiles.runPlan(plan, { callTool: null, onEvent: () => {} }); // the real tools: refused before any key (no helper reaches)
  off();
  const d = await profiles.runPlan(plan, { callTool });
  return { ok: Boolean(plan && cut) && !a.ok && !b.ok && !c.ok && /Sadece göster/.test(a.text) && d.ok && calls.length >= 1 && calls.every(n => n === 'desktop_key' || n === 'desktop_click'), note: `${a.text} | ${b.text} | kapalıyken ${calls}` };
});

await check('Anında kelimeler: açıkken liste boş ("show_only"), "dur" profil komutu sayılmaz (Handry\'yi durdurur), çalıştırma reddedilir; kapalıyken liste dolu ve çalışır', async () => {
  const calls = [];
  const inst = createInstant({ frontApp: () => RESOLVE, voiceMode: () => true, dialogOpen: () => false, callTool: async name => { calls.push(name); return { content: [{ type: 'text', text: 'ok' }] }; }, cacheMs: 0 });
  const entry = { profileId: 'davinci-resolve', commandId: 'stop' };
  off();
  const l0 = await inst.current();
  const s0 = await inst.step('dur');
  const r0 = await inst.run(entry, {});
  const ran0 = calls.length;
  on();
  const l1 = await inst.current();
  const s1 = await inst.step('dur');
  const r1 = await inst.run(entry, {});
  off();
  return { ok: l0.words.length > 0 && s0?.route === 'profile' && r0.ok && ran0 === 1 && l1.words.length === 0 && l1.reason === 'show_only' && s1 === null && !r1.ok && r1.reason === 'show_only' && calls.length === 1,
    note: `kapalı: ${l0.words.length} söz, adım ${s0?.route}, çalıştı ${r0.ok} · açık: ${l1.words.length} söz (${l1.reason}), adım ${s1}, çalıştırma ${r1.reason}` };
});

// ------------------------------------------------------------------------------------------------------------
await check('ACT (hızlı beyin): açıkken show / note çalışır; tıkla, yaz, tuş, kaydır, menü, aç satırı hiçbir şeyi (öncekileri de) çalıştırmaz, işçiye "sadece göster" notuyla gider; kapalıyken çalışır', async () => {
  const calls = [];
  const callTool = async (name, args) => { calls.push({ name, args }); return { content: [{ type: 'text', text: `${name} tamam` }] }; };
  const parse = lines => act.parseActs(lines);
  on();
  const showAct = await act.runActs(parse(['show "Kaydet"', 'note "Burası kaydetme düğmesi" at "Kaydet"']), { callTool });
  const showCalls = calls.map(c => `${c.name}:${c.args.shape}`).join(' ');
  calls.length = 0;
  const bad = [];
  for (const lines of [['click "Kaydet"'], ['type "merhaba"'], ['key cmd+k'], ['scroll down'], ['menu "Dosya > Yeni"'], ['open "Safari"'], ['show "Kaydet"', 'click "Kaydet"'], ['type "a" into "Ad"', 'key cmd+s']]) {
    const out = await act.runActs(parse(lines), { callTool });
    if (out.ok || !/Sadece göster/.test(out.brainNote || '') || out.done.length || calls.length) bad.push(`${lines.join(' / ')}: ${out.ok} ${out.error} ${calls.length}`);
  }
  // the job: the worker goes on from the note, the fast brain does nothing
  let workerNote = '';
  const job = await act.actJob({ actions: parse(['click "Kaydet"']), text: 'Kaydet\'e bas', callTool, inChrome: async () => false, worker: async ({ note }) => { workerNote = note; return { type: 'done', text: 'gösterdim' }; } });
  const noDesk = !calls.length && job.actHandOff === true && /Sadece göster/.test(workerNote);
  off();
  const normal = await act.runActs(parse(['click "Kaydet"', 'key cmd+s']), { callTool });
  return { ok: showAct.ok && /screen_draw:circle screen_draw:note/.test(showCalls) && !bad.length && noDesk && normal.ok && calls.length === 2, note: `${showCalls} · ${bad.join(' | ')} · işçi notu ${workerNote.slice(0, 60)} · kapalıyken ${normal.text}` };
});

await check('Tarif (core/recipes.js): eylemli adım varsa açıkken hiç başlamaz (yarım iş yok); sadece okuyan tarif çalışır; kapalıyken eskisi gibi', async () => {
  const helper = [];
  desktop.useFakeHelper(args => { helper.push(args[0]); return args[0] === 'trusted' ? { trusted: true } : args[0] === 'apps' ? { apps: [{ name: 'Finder', bundleId: 'com.apple.finder', pid: 1 }] } : { ok: true }; });
  mk(recipes.LEARNED_DIR);
  const write = (name, steps) => fs.writeFileSync(path.join(recipes.LEARNED_DIR, `${name}.json`), JSON.stringify({ name, description: '', steps }));
  write('acting', [{ tool: 'desktop_apps', args: {} }, { tool: 'desktop_key', args: { keys: 'cmd+k' } }]);
  write('reading', [{ tool: 'desktop_apps', args: {} }]);
  on();
  helper.length = 0;
  const a = await recipes.runRecipe('acting', {});
  const helperAfterActing = helper.length;
  const b = await recipes.runRecipe('reading', {});
  off();
  helper.length = 0;
  const c = await recipes.runRecipe('acting', {});
  return { ok: !a.ok && a.failedAt === 0 && /Sadece göster/.test(a.error) && helperAfterActing === 0 && b.ok && c.ok && helper.includes('key'), note: `${a.error?.slice(0, 40)} · okuma ${b.ok} · kapalıyken ${c.ok} ${helper}` };
});

// ------------------------------------------------------------------------------------------------------------
// The watcher
function watcherRig(replies) {
  const r = { clock: 1_000_000, tool: [], bars: [], said: [], notes: [], looks: [], replies: [...replies] };
  const d = { pending: [], frames: 0 };
  d.resolveApp = async app => ({ pid: 4242, app: app || 'IINA', bundleId: 'com.colliderli.iina' });
  d.appWindow = async () => ({ windowId: 77, app: 'IINA', window: 'IINA', bounds: { X: 0, Y: 0, Width: 800, Height: 600 } });
  d.running = async () => true;
  d.frame = async () => { d.frames++; return { base64: Buffer.from(`frame-${d.frames}`).toString('base64'), mimeType: 'image/jpeg', width: 768, height: 432, full: { buffer: Buffer.from(`FULL-${d.frames}`) } }; };
  d.waitChange = ({ seconds }) => new Promise(res => d.pending.push({ res, seconds }));
  r.d = d;
  r.photos = path.join(root, 'Pictures');
  r.service = W.createWatchers({
    desktop: d,
    makeEye: () => ({ warm() {}, stop() {}, async look({ text }) { r.looks.push(text); await sleep(3); return { text: r.replies.shift() ?? 'SEE: aynı\nNONE' }; } }),
    overlay: { updateLabel: () => null, pinLabel: () => ({}), pinnedLabels: () => [] },
    say: t => r.said.push(t), notify: t => r.notes.push(t), bar: t => r.bars.push(t), tell: () => {},
    callTool: async (name, args) => { r.tool.push([name, args]); return { content: [{ type: 'text', text: 'ok' }] }; },
    dialogOpen: () => false, busy: () => false, stopFlag: () => null, now: () => r.clock, sleep: async ms => { r.clock += ms; await sleep(1); }, photoDir: r.photos, pollMs: 15
  });
  return r;
}
const until = async (cond, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await cond()) return true; await sleep(2); } return Boolean(await cond()); };
await check('İzleyici: açıkken CLICK, KEY ve PHOTO yapılmaz (araç yok, dosya yok), LABEL / SAY / NOTIFY sürer; kapalıyken CLICK, KEY ve PHOTO yapılır', async () => {
  const reply = 'SEE: video bitti\nEVENT: Video bitti.\nPHOTO\nCLICK "Sonraki"\nKEY space\nSAY "Bitti"\nNOTIFY "Video bitti"\nSTATE: bitti';
  fs.rmSync(path.join(root, 'Pictures'), { recursive: true, force: true });
  on();
  const a = watcherRig([reply]);
  await a.service.start({ app: 'IINA', watch_for: 'video bitince', then: 'sonrakine geç', allow_actions: true });
  await until(() => a.looks.length === 1 && a.d.pending.length === 1 && a.bars.length === 1);
  a.service.stopAll('tool');
  while (a.d.pending.shift()?.res({ changed: false }));
  const photosOn = fs.existsSync(a.photos) ? fs.readdirSync(a.photos).length : 0;
  off();
  const b = watcherRig([reply]);
  await b.service.start({ app: 'IINA', watch_for: 'video bitince', then: 'sonrakine geç', allow_actions: true });
  await until(() => b.looks.length === 1 && b.d.pending.length === 1 && b.bars.length === 1);
  b.service.stopAll('tool');
  while (b.d.pending.shift()?.res({ changed: false }));
  const photosOff = fs.existsSync(b.photos) ? fs.readdirSync(b.photos).length : 0;
  return { ok: !a.tool.length && photosOn === 0 && a.said.join() === 'Bitti' && a.notes.join() === 'Video bitti' && a.bars.some(x => /click ✗/.test(x)) && b.tool.length === 2 && photosOff === 1,
    note: `açıkken araç ${JSON.stringify(a.tool)} foto ${photosOn} söz ${a.said} · ${a.bars.join(' / ')} · kapalıyken araç ${b.tool.length} foto ${photosOff}` };
});

// ------------------------------------------------------------------------------------------------------------
await check('Zamanlanmış iş: vakti gelen güç işlemi ya da komut açıkken yapılmaz ve silinir; hatırlatma ve rapor sürer; geri sayımdaki kapatma açılınca iptal olur; kapalıyken kilit yapılır', async () => {
  const powerFile = path.join(process.env.JEVIS_HOME, 'power-test.log');
  fs.rmSync(powerFile, { force: true });
  const ran = [];
  timers.startScheduler({ run: async text => { ran.push(text); } });
  on();
  const soon = () => Date.now() + 250;
  timers.addJob({ action: 'lock', at: soon(), said: 'test' });
  timers.addJob({ action: 'command', text: "Safari'yi aç", at: soon(), said: 'test' });
  timers.addJob({ action: 'remind', text: 'su iç', at: soon(), said: 'test' });
  const sleptJob = timers.addJob({ action: 'shutdown', at: soon(), countdown: 2, said: 'test' });
  await until(() => timers.listJobs().length === 0, 4000);
  const notices = (() => { try { return fs.readFileSync(path.join(process.env.JEVIS_HOME, 'notify-test.log'), 'utf8'); } catch { return ''; } })();
  const powered = fs.existsSync(powerFile) ? fs.readFileSync(powerFile, 'utf8') : '';
  const sayOn = { power: powered, ran: [...ran], remind: /su iç/.test(notices), told: /Sadece göster/.test(notices) };
  off();
  fs.rmSync(powerFile, { force: true });
  timers.addJob({ action: 'lock', at: soon(), said: 'test' });
  await until(() => timers.listJobs().length === 0, 4000);
  const poweredOff = fs.existsSync(powerFile) ? fs.readFileSync(powerFile, 'utf8') : '';
  timers.stopScheduler();
  void sleptJob;
  return { ok: sayOn.power === '' && !sayOn.ran.length && sayOn.remind && sayOn.told && /"lock"/.test(poweredOff), note: JSON.stringify({ sayOn, poweredOff: poweredOff.trim() }) };
});

// ------------------------------------------------------------------------------------------------------------
// The talk
const notices = [];
let brainRuns = 0;
const rigs = [];
function talkRig({ front = FINDER } = {}) {
  const model = { calls: [], replies: [] };
  const transport = async (message, { onDelta }) => { model.calls.push(message); onDelta(model.replies.shift() ?? 'IGNORE'); await sleep(2); return { firstMs: 2, ms: 3 }; };
  const tools = fakeTools(front);
  router.useFakes(tools);
  while (rigs.length) rigs.pop().dispose();
  const speaker = { said: [] };
  Object.assign(speaker, { on() {}, speaking: () => false, hush: () => false, say: t => { speaker.said.push(t); }, recent: () => '', lastSpokeAt: () => 0, stream: () => ({ push() {}, end() {} }), engineName: () => 'test' });
  const talk = createTalk({
    talker: createTalker({ transport }), speaker,
    startJob: args => ({ done: runCommand({ text: args.text, command: args.command, decision: args.decision, fast: args.fast, onEvent: args.onEvent, chat: false, source: args.source,
      brainOverride: { id: 'test', label: 'Test', run: async ({ text }) => { brainRuns++; model.worker = text; return { text: 'gösterdim', sessionId: 's' }; } } }), abort() {} }),
    sideFast: async (text, { decision, onEvent }) => { const q = await router.tryFast(text, onEvent, { decision }); return q.handled ? { handled: true, text: q.text } : { handled: false }; },
    guessFast: text => router.judge(text), context: async () => ({}), dialogOpen: () => false, notice: text => notices.push(text), talkLog: () => {}
  });
  rigs.push(talk);
  const say = (text, u = {}) => { const events = []; return talk.handle({ text, source: 'bar', ...u }, ev => events.push(ev)).then(done => ({ ...done, events })); };
  return { talk, tools, model, say, speaker };
}

await check('Konuşma: açıkken mesajda "Sadece göster modu açık" satırı; "sesi kıs" yazılınca araç çalışmaz, konuşana gider; kapalıyken satır yok ve kesin kural aracı çalıştırır', async () => {
  triggers.removeTriggers();
  on();
  const a = talkRig();
  a.model.replies.push('WORK:\nTASK: Sesi kıs.\nANSWER: no\nSIZE: small');
  await a.say('sesi kıs');
  await sleep(30);
  const onMsg = a.model.calls.join('\n');
  const onTools = a.tools.names();
  off();
  const b = talkRig();
  await b.say('sesi kıs');
  const offTools = b.tools.names();
  const offMsg = b.model.calls.join('\n');
  router.useFakes(null);
  return { ok: /Sadece göster modu açık/.test(onMsg) && /Sadece göster modu açık/.test(a.model.worker || '') && /desktop_wait/.test(onMsg) && !/mac_action/.test(onTools) && a.model.calls.length >= 1 && !/Sadece göster modu/.test(offMsg) && /mac_action/.test(offTools),
    note: `açık: araç "${onTools}" · talker ${a.model.calls.length} · satır ${/Sadece göster modu açık/.test(onMsg)} · işçi ${a.model.worker ? 'evet' : 'hayır'} | kapalı: araç "${offTools}" talker ${b.model.calls.length}` };
});

await check('Konuşma: açıkken "tamam artık sen yap" sesle ve yazıyla modu kapatır; "bana göster, sen yapma" açar; sorulan "yapabilirim" gibi cümleler kapalıyken modele gider', async () => {
  const r = talkRig();
  off();
  const t1 = await r.say('bana göster, sen yapma');
  const afterOn = state.showOnlyOn();
  const t2 = await r.say('tamam artık sen yap', { source: 'voice', open: true, confidence: 0.9, startedAt: Date.now() - 1500, endedAt: Date.now() - 700 });
  const afterOff = state.showOnlyOn();
  const t3 = await r.say('sadece göster');
  const t4 = await r.say('sadece göster modunu kapat');
  const afterOff2 = state.showOnlyOn();
  router.useFakes(null);
  const texts = [t1, t2, t3, t4].map(t => t.text || t.events?.filter(e => e.text).map(e => e.text).join(' ') || '');
  return { ok: afterOn && !afterOff && !afterOff2 && !r.tools.calls.length, note: `${afterOn}/${afterOff}/${afterOff2} · ${texts.join(' | ')} · araç ${r.tools.names() || '-'}` };
});

await check('Tek akıl: açıkken "sesi kıs" kesin kuralı çalışmaz, sözü tek akıl alır ve mesajında "Sadece göster modu açık" satırı + ekran bloğu var; kapalıyken kesin kural önce (tek akıl sorulmaz)', async () => {
  const pilotCalls = [];
  const pilot = { ok: true, model: 'claude-sonnet-5-5', calls: pilotCalls, available: () => ({ ok: true }), warm: () => true, keepWarmWhile() {}, stop() {}, running: true, busy: false, add: () => false, interrupt: async () => {},
    turn: async (message, { onSpeech = () => {} } = {}) => { pilotCalls.push(typeof message === 'string' ? message : message.text); onSpeech('Şuraya bak.'); return { say: 'Şuraya bak.', ignore: false, work: null, note: '', tools: [], firstMs: 5, firstToolMs: null, ms: 6, rounds: 1, interrupted: false, added: false }; } };
  const make = () => {
    const tools = fakeTools();
    router.useFakes(tools);
    const jobs = [];
    const speaker = { said: [] };
    Object.assign(speaker, { on() {}, speaking: () => false, hush: () => false, say: t => { speaker.said.push(t); }, recent: () => '', lastSpokeAt: () => 0, stream: () => ({ push() {}, end() {}, cancel() {} }), engineName: () => 'test' });
    const talk = createTalk({ talker: createTalker({ transport: async (m, { onDelta }) => { onDelta('IGNORE'); return { firstMs: 1, ms: 1 }; } }), speaker, pilot, pilotActing: () => true, defaultBrain: () => 'claude-code',
      startJob: args => { jobs.push(args); return { done: Promise.resolve({ type: 'done', text: 'ok', fast: true }), abort() {} }; },
      sideFast: async () => ({ handled: false }), guessFast: (text, opts) => router.judge(text, opts), dialogOpen: () => false, talkLog: () => {},
      context: async ({ full } = {}) => ({ screen: 'Finder — "Masaüstü"', ...(full ? { screenFull: 'Finder — "Masaüstü"\n[button] Yeni Klasör', screenAgeMs: 300, screenCheckedMs: 100, screenRead: true } : {}) }) });
    while (rigs.length) rigs.pop().dispose();
    rigs.push(talk);
    return { talk, tools, jobs };
  };
  on();
  const a = make();
  const outOn = await a.talk.handle({ text: 'sesi biraz kıs', source: 'bar' }, () => {});
  const msgOn = pilotCalls.at(-1) || '';
  off();
  pilotCalls.length = 0;
  const b = make();
  const outOff = await b.talk.handle({ text: 'sesi biraz kıs', source: 'bar' }, () => {});
  router.useFakes(null);
  return { ok: outOn.kind === 'pilot' && /Sadece göster modu açık/.test(msgOn) && /Ekranda şu an/.test(msgOn) && /Yazılan: "sesi biraz kıs"/.test(msgOn) && !a.jobs.length && !a.tools.calls.length && outOff.kind === 'fast' && pilotCalls.length === 0 && b.jobs.length === 1,
    note: `açık: ${outOn.kind}, araç ${a.tools.names() || '-'}, iş ${a.jobs.length} · kapalı: ${outOff.kind}, tek akıl ${pilotCalls.length}, iş ${b.jobs.length}` };
});

await check('Tetikleyici: açıkken adsız söylenen tetikleyici sözü basmaz; kapalıyken basar (kurulu tetikleyici açılınca bekler)', async () => {
  triggers.removeTriggers();
  const r = talkRig();
  off();
  await r.say("her 'sonraki' dediğimde sağ ok'a bas");
  const saved = triggers.listTriggers().length;
  on();
  r.tools.calls.length = 0;
  const a = await r.say('Sonraki.', { source: 'voice', open: true, confidence: 0.9 });
  const onCalls = r.tools.names();
  // typed or said, a trigger word still does nothing; and a new trigger can't be set in the mode
  const add = await router.tryFast("her 'geç' dediğimde sola bas", () => {});
  off();
  const b = await r.say('Sonraki.', { source: 'voice', open: true, confidence: 0.9 });
  const offCalls = r.tools.names();
  triggers.removeTriggers();
  router.useFakes(null);
  return { ok: saved === 1 && a.kind !== 'trigger' && !/desktop_key/.test(onCalls) && !add.handled && b.kind === 'trigger' && /desktop_key/.test(offCalls), note: `açık: ${a.kind} "${onCalls}" · yeni tetikleyici ${add.handled} · kapalı: ${b.kind} "${offCalls}"` };
});

await check('Döngü: kapalıyken başlayan "dur diyene kadar" döngüsü mod açılınca sonraki vuruşta kendiliğinden biter (bir daha araç çalışmaz); açıkken yeni döngü başlamaz', async () => {
  const clock = { t: 1_000_000, q: [], now: () => clock.t, setTimeout(fn, ms) { const h = { fn, at: clock.t + ms }; clock.q.push(h); return h; }, clearTimeout(h) { clock.q = clock.q.filter(x => x !== h); } };
  const advance = async ms => { const until = clock.t + ms; for (;;) { clock.q.sort((a, b) => a.at - b.at); const h = clock.q[0]; if (!h || h.at > until) break; clock.q.shift(); clock.t = Math.max(clock.t, h.at); await h.fn(); } clock.t = until; };
  loop.useLoopClock(clock);
  const tools = fakeTools();
  router.useFakes(tools);
  off();
  const started = await router.tryFast('dur diyene kadar aşağı kaydır', () => {});
  await advance(0);
  await advance(700);
  const beforeFlip = tools.calls.length;
  on();
  await advance(1500);
  const afterFlip = tools.calls.length;
  const ended = !loop.looping();
  const again = await router.tryFast('dur diyene kadar aşağı kaydır', () => {});
  off();
  loop.stopLoop('test', { quiet: true });
  loop.useLoopClock(null);
  router.useFakes(null);
  return { ok: started.handled && beforeFlip >= 2 && afterFlip === beforeFlip && ended && !again.handled && !loop.looping(), note: `başladı ${started.handled} · vuruş ${beforeFlip} → ${afterFlip}, bitti ${ended} · açıkken yeni döngü ${again.handled}` };
});

await check('İşçinin mesajı ve istemleri: açıkken işçinin mesajına satır girer, kapalıyken girmez; tek akıl ve konuşan istemi kuralı taşır; işçi istemi sadece açıkken', async () => {
  const seen = [];
  const brainOverride = { id: 'test', label: 'Test', run: async ({ text }) => { seen.push(text); return { text: 'Tamam.', sessionId: 's' }; } };
  on();
  await runCommand({ text: 'Dosya menüsünü göster', chat: false, brainOverride, fast: false });
  const onPrompt = brainPrompt();
  off();
  await runCommand({ text: 'Dosya menüsünü göster', chat: false, brainOverride, fast: false });
  const offPrompt = brainPrompt();
  const pilot = pilotPrompt();
  const talker = talkerPrompt();
  return { ok: /Sadece göster modu açık/.test(seen[0]) && !/Sadece göster modu açık/.test(seen[1]) && /Show-only mode:/.test(onPrompt) && !/Show-only mode:/.test(offPrompt) && /Show-only mode:/.test(pilot) && /desktop_wait/.test(pilot) && /Show-only mode is on/.test(talker),
    note: `mesaj ${/Sadece göster/.test(seen[0])}/${/Sadece göster/.test(seen[1])} · istem ${/Show-only mode:/.test(onPrompt)}/${/Show-only mode:/.test(offPrompt)} · tek akıl ${/Show-only mode:/.test(pilot)} · konuşan ${/Show-only mode is on/.test(talker)}` };
});

await check('Adım adım gösterme: numaralı adım screen_draw ile çizilir (steps ve tek adım), kullanıcı yapana kadar desktop_wait ile beklenir; ikisi de açıkken geçer, sonra sıradaki çizilir (gerçek çizim dosyası, ekrana değil)', async () => {
  const helper = [];
  desktop.useFakeHelper(args => { helper.push(args[0]); return args[0] === 'trusted' ? { trusted: true } : { ok: true }; });
  fs.rmSync(overlayFile, { force: true });
  on();
  const call = async (n, a) => { const r = await toolsMod.callTool(n, a); return { error: Boolean(r.isError), text: r.content.map(c => c.text).join('\n') }; };
  const one = await call('screen_draw', { shape: 'note', text: '1. Dock\'taki Safari simgesine bas', seconds: 60 });
  const first = fs.existsSync(overlayFile) ? JSON.parse(fs.readFileSync(overlayFile, 'utf8')).shapes : [];
  const wait = guard.toolVerdict('desktop_wait', { change: true, seconds: 60 }).ok && guard.toolVerdict('desktop_wait', { text: 'Safari', app: 'Safari' }).ok && guard.toolVerdict('browser_wait', { text: 'Hoş geldiniz' }).ok;
  const two = await call('screen_draw', { shape: 'note', text: '2. Adres çubuğuna yaz', seconds: 60, id: 'adim' });
  const clear = await call('screen_draw', { clear: true });
  off();
  return { ok: !one.error && first.length === 1 && first[0].kind === 'note' && /1\. Dock/.test(first[0].text) && first[0].seconds === 60 && wait && !two.error && !clear.error && !helper.includes('press') && !helper.includes('key'), note: `${one.text.slice(0, 60)} · şekiller ${first.length} · bekleme ${wait} · ikinci ${two.error ? two.text : 'tamam'}` };
});

// ------------------------------------------------------------------------------------------------------------
// The app: menu item, mark, the file (compiled into the temp folder only)
await check('Uygulama: menüde Sessiz Mod\'un yanında "Sadece Göster", menü çubuğunda işaret, ipucu, durum dosyası menüden de yazılıp okunur (Swift kaynağı)', () => {
  const sw = fs.readFileSync(new URL('../app/macos/Handry.swift', import.meta.url), 'utf8');
  const bad = [];
  if (!/detailsMenuItem\(\[voiceBarItem\(\), silentItem\(\), showOnlyItem\(\)\]\)/.test(sw)) bad.push('uygulama menüsünde yok');
  if (!/detailsMenuItem\(\[voiceBarItem\(\), silentItem\(\), showOnlyItem\(\), watchMenuItem\(\)/.test(sw)) bad.push('durum menüsünde yok');
  if (!/L\("Sadece Göster \(yapma, göster\)", "Show Only \(show, don't do\)"\)/.test(sw)) bad.push('iki dilli ad yok');
  if (!/\(showOnlyModeOn \? " 👆" : ""\)/.test(sw)) bad.push('menü çubuğu işareti yok');
  if (!/tag == 926 \{ entry\.state = showOnlyModeOn/.test(sw)) bad.push('menü onayı dosyadan okunmuyor');
  if (!/L\(" · Sadece göster açık: [^"]+", " · Show Only is on:/.test(sw)) bad.push('ipucu iki dilli değil');
  if (!/--test-showonly/.test(sw)) bad.push('test kancası yok');
  return { ok: !bad.length, note: bad.join('\n') };
});

if (!process.argv.includes('--no-swift')) {
  const { APP_SOURCES, APP_FRAMEWORKS } = await import('../app/macos/build.js');
  const bin = path.join(root, 'Handry');
  await check('Uygulama derlenir (geçici klasör, hiçbir yere kurulmaz) ve Handry --test-showonly: menünün yazdığı dosya sunucunun okuduğu dosya; başka modlar dokunmaz', () => {
    execFileSync('swiftc', ['-O', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13.0`, '-o', bin, ...APP_SOURCES, ...APP_FRAMEWORKS], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
    const dir = path.join(root, 'swift-home');
    const out = JSON.parse(execFileSync(bin, ['--test-showonly', dir], { encoding: 'utf-8', timeout: 60000 }).trim().split('\n').at(-1));
    // the file the app wrote is read by the server's module the same way
    fs.mkdirSync(dir, { recursive: true });
    const fromApp = JSON.parse(fs.readFileSync(path.join(dir, 'show-only.json'), 'utf8'));
    return { ok: out.start === false && out.on === true && out.fileOn === true && out.fileAt === true && out.afterOtherModes === true && out.off === false && fromApp.on === false && 'at' in fromApp, note: JSON.stringify(out) };
  });
}

try { router.useFakes(null); loop.useLoopClock(null); timers.stopScheduler(); triggers.removeTriggers(); } catch {}
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
