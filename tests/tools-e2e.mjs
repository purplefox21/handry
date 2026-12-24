// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The worker's tools with fewer model turns:
//   - desktop actions answer with the new state: what changed in the front window against the read before (new /
//     gone / changed controls and texts, at most 25 lines), one line when nothing changed, the window's first controls
//     when there is nothing to compare with, and for a window without readable controls a small picture that becomes
//     the last screenshot (desktop_click_at maps its pixels); none of it outside withLook / in a process that didn't ask;
//   - files_select builds the right AppleScript for each argument form and refuses forbidden places (osascript is a
//     stand-in: no real AppleScript runs);
//   - the MCP server with JEVIS_TOOLSET=basic lists the everyday tools + more_tools, a hidden tool stays callable
//     (directly and through more_tools), more_tools switches a group on and says so (tools/list_changed); without the
//     env every tool is listed; the instructions arrive once (the brain prompt has them, the worker's server doesn't).
// Throwaway Handry home; the desktop helper and screencapture are stand-ins: no real app, click, window or picture.
// No browser tool is called (no Chrome). Usage: node tests/tools-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-tools-'));
const filesRoot = fs.mkdtempSync(path.join(os.homedir(), 'Library', 'Caches', 'jevis-tools-'));
Object.assign(process.env, { JEVIS_HOME: path.join(root, 'jevis'), JEVIS_JEV: 'off', JEVIS_LANG: 'en', JEVIS_TALKER: 'off', JEVIS_TEST_CONFIRM: 'allow', JEVIS_TEST_CONFIRM_LOG: path.join(root, 'asked.log'), JEVIS_CALLER: 'Test · tools', JEVIS_FILES_TEST_ROOT: filesRoot });
delete process.env.JEVIS_TOOLSET;
fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });

let passed = 0;
let total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 6).join('\n            ')}` : ''}`);
}

const desktop = await import('../hands/desktop.js');
const files = await import('../hands/files.js');
const { callTool, TOOLS, INSTRUCTIONS } = await import('../core/tools.js');
const { loadState, resetConfig } = await import('../core/config.js');
const eye = await import('../core/eye.js');

// ---------------------------------------------------------------------------------------------------------------
// A stand-in Mac: TextEdit with a few controls, a press that brings a sheet, and Steam (a window with nothing to read)

const TEXTEDIT = { app: 'TextEdit', pid: 100, bundleId: 'com.apple.TextEdit', window: 'Notlar.txt', windowId: 7, bounds: { X: 200, Y: 100, Width: 800, Height: 600 } };
const STEAM = { app: 'Steam', pid: 300, bundleId: 'com.valvesoftware.steam', window: 'Steam', windowId: 9, bounds: { X: 100, Y: 50, Width: 1200, Height: 750 } };
const base = () => [
  { role: 'CheckBox', name: 'Otomatik kaydet', value: '0', path: '0/1', x: 210, y: 110, w: 100, h: 20 },
  { role: 'Button', name: 'Yeni', path: '0/2', x: 320, y: 110, w: 60, h: 20 },
  { role: 'TextArea', name: 'Metin', value: 'merhaba', path: '0/3', x: 210, y: 140, w: 780, h: 500 }
];
let trees = {};
const reset = () => {
  trees = {
    100: { elements: base(), texts: ['Notlar.txt', '12 kelime'] },
    300: { elements: [{ role: 'Button', subrole: 'AXCloseButton', name: '', path: '0/0', x: 105, y: 55, w: 12, h: 12 }, { role: 'Group', name: '', path: '0/1', x: 100, y: 80, w: 1200, h: 720 }], texts: [] }
  };
};
reset();
let front = TEXTEDIT;
let calls = [];
let onPress = () => {};
desktop.useFakeHelper(args => {
  calls.push(args);
  const [cmd, ...rest] = args;
  const pidArg = rest.includes('--pid') ? Number(rest[rest.indexOf('--pid') + 1]) : front.pid;
  if (cmd === 'trusted') return { trusted: true, screenRecording: true };
  if (cmd === 'frontmost') return { ...front };
  if (cmd === 'apps') return { apps: [{ name: 'TextEdit', bundleId: TEXTEDIT.bundleId, pid: 100 }, { name: 'Steam', bundleId: STEAM.bundleId, pid: 300 }] };
  if (cmd === 'activate') return { ok: true };
  if (cmd === 'tree') {
    const app = pidArg === 300 ? STEAM : pidArg === 100 ? TEXTEDIT : front;
    const t = trees[pidArg];
    return { app: app.app, pid: app.pid, bundleId: app.bundleId, window: app.window, elements: t.elements.map(e => ({ ...e })), texts: [...t.texts], truncated: false };
  }
  if (cmd === 'press') { onPress(rest); return { ok: true, method: 'press' }; }
  if (cmd === 'hit') return { found: true, role: 'Group', name: '', pid: front.pid, app: front.app };
  if (cmd === 'key' || cmd === 'click' || cmd === 'type' || cmd === 'scroll') return { ok: true };
  // desktop_wait change: true — the window's small picture: the same until sigChangeAt pictures, then another
  if (cmd === 'sig') { sigCount++; return { windowId: front.windowId, bounds: front.bounds, gw: 2, gh: 2, cells: sigCount > sigChangeAt ? '40404080' : '40404040', hash: 'x', ms: 40 }; }
  return { ok: true };
});
let sigCount = 0;
let sigChangeAt = 3;
const shots = [];
desktop.useFakeCapture((cmd, args) => {
  shots.push([cmd, ...args]);
  if (cmd === 'screencapture') fs.writeFileSync(args.at(-1), Buffer.from('fake-jpeg-bytes'));
  // (sips --out: the resized copy, for desktop_look's frame)
  if (cmd === 'sips' && args.includes('--out')) fs.writeFileSync(args[args.indexOf('--out') + 1], Buffer.from('fake-jpeg-bytes'));
  if (cmd === 'sips' && args[0] === '-g') return { stdout: 'pixelWidth: 900\npixelHeight: 563\n' };
  return { stdout: '' };
});

// (S20-G) the screen's words come marked as data (guard/untrusted.js); these checks read the words
const { stripMarks } = await import('../guard/untrusted.js');
const call = async (name, args) => { calls = []; const r = await callTool(name, args); return { error: Boolean(r.isError), text: stripMarks(r.content.filter(c => c.type === 'text').map(c => c.text).join('\n')), images: r.content.filter(c => c.type === 'image') }; };

try {
  desktop.lookAfterActions(true);

  await check('Basış bir pencere açınca sonuç yeni ve değişen öğeleri yazar (geçerli #dN ile), metinleri de', async () => {
    reset(); front = TEXTEDIT;
    await call('desktop_read', {});
    onPress = () => {
      trees[100].elements[0].value = '1';
      trees[100].elements.push({ role: 'Button', name: 'Kaydet', path: '0/9/1', x: 500, y: 300, w: 80, h: 24 }, { role: 'Button', name: 'Vazgeç', path: '0/9/2', x: 400, y: 300, w: 80, h: 24 });
      trees[100].texts.push('Değişiklikler kaydedilsin mi?');
    };
    const r = await call('desktop_click', { target: '#d2' });
    onPress = () => {};
    const t = r.text;
    return { ok: !r.error && /In front: TextEdit — Notlar\.txt/.test(t) && /What changed/.test(t) && /\+ \[Button\] Kaydet/.test(t) && /\+ \[Button\] Vazgeç/.test(t)
      && /~ #d1 \[CheckBox\] Otomatik kaydet \{value: "1"\}/.test(t) && /\+ "Değişiklikler kaydedilsin mi\?"/.test(t) && !/#d4/.test(t) && !r.images.length, note: t };
  });

  await check('Hiçbir şey değişmeyince tek satır: "Nothing changed" (bu da bilgi)', async () => {
    const r = await call('desktop_key', { keys: 'tab' });
    return { ok: !r.error && /Nothing changed in the window/.test(r.text) && r.text.split('\n').length <= 3, note: r.text };
  });

  await check('Kaydırınca gelen ve giden satırlar yazar', async () => {
    trees[100].texts = ['Notlar.txt', '13. satır', '14. satır'];
    const r = await call('desktop_scroll', { direction: 'down' });
    return { ok: !r.error && /^Scrolled \(down, 500 px\)/.test(r.text) && /\+ "13\. satır"/.test(r.text) && /− "12 kelime"/.test(r.text), note: r.text };
  });

  await check('Çok değişiklik en çok 25 satır, kalanı "… and N more lines"', async () => {
    for (let i = 0; i < 40; i++) trees[100].elements.push({ role: 'Row', name: `Satır ${i}`, path: `0/5/${i}`, x: 0, y: 0, w: 10, h: 10 });
    const r = await call('desktop_key', { keys: 'down' });
    const lines = r.text.split('\n').filter(l => /^[+−~] /.test(l));
    return { ok: !r.error && lines.length === 25 && /… and 15 more lines \(all of them: desktop_read\)/.test(r.text), note: `${lines.length} lines · ${r.text.split('\n').at(-1)}` };
  });

  await check('Karşılaştıracak okuma yoksa pencerenin ilk öğeleri gelir (yeni açılan uygulama)', async () => {
    reset();
    // a pid never read before
    trees[400] = { elements: base(), texts: ['Hoş geldin'] };
    front = { ...TEXTEDIT, app: 'Yeni', pid: 400, window: 'Yeni pencere' };
    const r = await call('desktop_key', { keys: 'cmd+n' });
    front = TEXTEDIT;
    return { ok: !r.error && /In the window now \(3 controls\)/.test(r.text) && /\[Button\] Yeni/.test(r.text) && /"Hoş geldin"/.test(r.text), note: r.text };
  });

  await check('Okunacak öğesi olmayan pencere (Steam): küçük resim eklenir, son ekran görüntüsü olur', async () => {
    front = STEAM; shots.length = 0;
    const r = await call('desktop_key', { keys: 'space' });
    const shot = loadState().shot;
    const sips = shots.find(s => s[0] === 'sips' && s[1] === '-Z');
    const cap = shots.find(s => s[0] === 'screencapture');
    return { ok: !r.error && r.images.length === 1 && r.images[0].mimeType === 'image/jpeg' && /no readable controls/.test(r.text) && /900×563/.test(r.text)
      && sips?.[2] === '900' && cap?.includes('-l') && cap.includes('9') && shot?.windowId === 9 && shot.pid === 300 && shot.image.w === 900 && shot.area.w === 1200,
    note: `${r.text.split('\n').at(-1)} · sips ${sips?.slice(1, 3)} · shot ${JSON.stringify(shot?.image)}` };
  });

  await check('O resmin pikselleri desktop_click_at ile doğru yere gider (sonuçta yine yeni resim)', async () => {
    const r = await call('desktop_click_at', { x: 450, y: 281, description: 'Store sekmesi' });
    const click = calls.find(a => a[0] === 'click');
    const want = { x: 100 + Math.round(450 * 1200 / 900), y: 50 + Math.round(281 * 750 / 563) };
    front = TEXTEDIT;
    return { ok: !r.error && click && +click[1] === want.x && +click[2] === want.y && click.includes('--pid') && r.images.length === 1, note: `${click?.slice(0, 5).join(' ')} · ${want.x},${want.y}` };
  });

  await check('S18: desktop_look ile okunan pencerede eylem sonucu resimsiz (tek satır); bakış yoksa, başka pencerede, 120 sn sonra ve ayar kapalıyken resim var', async () => {
    front = STEAM;
    const asked = [];
    eye.useLookDeps({ noServer: true, makeEye: () => eye.createEye({ system: 'x', transport: async ({ text }) => { asked.push(text); return { text: '2 . . 4' }; } }) });
    const before = await call('desktop_key', { keys: 'space' });
    const looked = await call('desktop_look', { question: 'the board', format: 'grid 1x4' });
    const quiet = await call('desktop_key', { keys: 'space' });
    const quietClick = await call('desktop_click_at', { x: 450, y: 281, description: 'Store sekmesi' });
    const shot = await call('desktop_screenshot', {});
    // another window of the same app (its own id and title): its picture comes
    front = { ...STEAM, windowId: 10, window: 'Steam Chat' };
    const other = await call('desktop_key', { keys: 'space' });
    front = STEAM;
    // 120 s later the picture is back
    desktop.noteLooked({ pid: 300, windowId: 9, window: 'Steam' }, Date.now() - 121_000);
    const later = await call('desktop_key', { keys: 'space' });
    // the setting off: pictures as before even right after a look
    desktop.noteLooked({ pid: 300, windowId: 9, window: 'Steam' });
    fs.writeFileSync(path.join(process.env.JEVIS_HOME, 'config.json'), JSON.stringify({ eye: { quietActions: false } }));
    resetConfig();
    const off = await call('desktop_key', { keys: 'space' });
    fs.rmSync(path.join(process.env.JEVIS_HOME, 'config.json'), { force: true });
    resetConfig();
    eye.useLookDeps(null);
    front = TEXTEDIT;
    const line = /No picture attached \(you are reading this window with desktop_look\); take desktop_screenshot if you need to see it\./;
    return {
      ok: before.images.length === 1 && !looked.error && looked.images.length === 0 && /^2 \. \. 4/.test(looked.text) && asked.length === 1
        && !quiet.error && quiet.images.length === 0 && line.test(quiet.text) && !quietClick.error && quietClick.images.length === 0 && line.test(quietClick.text)
        && shot.images.length === 1 && other.images.length === 1 && !line.test(other.text) && later.images.length === 1 && off.images.length === 1,
      note: [before, looked, quiet, quietClick, shot, other, later, off].map(r => `${r.images.length}:${r.text.split('\n').at(-1).slice(0, 60)}`).join(' | ')
    };
  });

  await check('withLook dışında ve izin vermeyen süreçte bakış yok (hızlı yol hızını korur)', async () => {
    desktop.lookAfterActions(false);
    const a = await call('desktop_key', { keys: 'tab' });
    desktop.lookAfterActions(true);
    const b = await desktop.withLook(() => desktop.withoutLook(() => desktop.key('tab')));
    const c = await desktop.key('tab');
    const reads = (await (async () => { calls = []; await desktop.withoutLook(() => desktop.key('tab')); return calls.filter(x => x[0] === 'tree').length; })());
    return { ok: !a.error && !/What changed|Nothing changed/.test(a.text) && !b.now && !c.now && reads === 0, note: a.text };
  });

  await check('S20-C (fren): eylem sonucu "changed" taşır: değişince true, değişmeyince false, ağaçsız pencerede (Steam) yok', async () => {
    reset(); front = TEXTEDIT;
    await call('desktop_read', {});
    const run = (name, args) => TOOLS.find(t => t.name === name).run(args);
    onPress = () => { trees[100].texts.push('yeni satır'); };
    const a = await run('desktop_click', { target: 'Yeni' });
    onPress = () => {};
    const b = await run('desktop_key', { keys: 'tab' });
    front = STEAM;
    const c = await run('desktop_key', { keys: 'tab' });
    front = TEXTEDIT;
    reset();
    return { ok: a.meta.changed === true && b.meta.changed === false && !('changed' in c.meta), note: `${a.meta.changed} ${b.meta.changed} ${c.meta.changed}` };
  });

  await check('Araç açıklamaları ve talimat: sonuç yeni durumu gösterir, sadece kontrol için desktop_read / desktop_screenshot yok', () => {
    const names = ['desktop_click', 'desktop_click_at', 'desktop_type', 'desktop_key', 'desktop_scroll', 'desktop_drag', 'desktop_open_app', 'desktop_focus_window', 'window_arrange'];
    const bad = names.filter(n => !/don't call desktop_read or desktop_screenshot just to check/.test(TOOLS.find(t => t.name === n).description));
    return { ok: !bad.length && /Do NOT call desktop_read or desktop_screenshot just to check an action/.test(INSTRUCTIONS), note: bad.join(', ') };
  });

  await check('desktop_wait change: true: değişince yeni durum gelir (Steam\'de resim; öğeleri değişmeyen pencerede de resim, çünkü değişen görüntü)', async () => {
    front = STEAM; sigCount = 0; sigChangeAt = 3;
    const a = await call('desktop_wait', { change: true, seconds: 3, settle_ms: 0 });
    reset(); front = TEXTEDIT; sigCount = 0;
    await call('desktop_read', {});
    const b = await call('desktop_wait', { change: true, seconds: 3, settle_ms: 0 });
    const ok = !a.error && /The window's picture changed/.test(a.text) && a.images.length === 1 && /no readable controls/.test(a.text)
      && !b.error && /The window's picture changed/.test(b.text) && b.images.length === 1 && /The change is in the picture/.test(b.text);
    return { ok, note: `${a.text.replace(/\n/g, ' | ')}\n${b.text.replace(/\n/g, ' | ')}` };
  });

  await check('desktop_wait açıklaması ve talimat: change: true ile bekle, görünmeyecek yazıyı bekleme', () => {
    const d = TOOLS.find(t => t.name === 'desktop_wait');
    const ok = /change: true/.test(d.description) && /Never wait for a text that cannot appear/.test(d.description) && d.inputSchema.properties.region && d.inputSchema.properties.settle_ms && !d.inputSchema.required.includes('text')
      && /never wait for a text that cannot appear/.test(INSTRUCTIONS);
    return { ok, note: d.inputSchema.required.join(',') };
  });

  // -------------------------------------------------------------------------------------------------------------
  // files_select (osascript is a stand-in)

  for (const f of ['a.txt', 'b.pdf']) fs.writeFileSync(path.join(filesRoot, f), 'x');
  fs.mkdirSync(path.join(filesRoot, 'Klasör'));
  fs.writeFileSync(path.join(filesRoot, '.gizli'), 'x');
  let scripts = [];
  files.useOsascript(args => { scripts.push(args); return { stdout: String(args.slice(args.lastIndexOf('-e') + 4).length) }; });
  const argvOf = args => args.slice(args.lastIndexOf('-e') + 2); // folder, onDesktop, items…
  const script = args => args.filter((a, i) => args[i - 1] === '-e').join('\n');

  await check('files_select paths: Finder öne, pencere açılır, öğeler seçilir; sonuç seçilenleri yazar', async () => {
    scripts = [];
    const r = await call('files_select', { paths: [path.join(filesRoot, 'a.txt'), path.join(filesRoot, 'b.pdf')] });
    const a = scripts[0], v = argvOf(a);
    const s = script(a);
    return { ok: !r.error && scripts.length === 1 && v[0] === filesRoot && v[1] === '0' && v.slice(2).join() === [path.join(filesRoot, 'a.txt'), path.join(filesRoot, 'b.pdf')].join()
      && /tell application "Finder"/.test(s) && /activate/.test(s) && /open f/.test(s) && /select theItems/.test(s) && /Selected in Finder \(.*2 items\): a\.txt, b\.pdf/.test(r.text), note: r.text };
  });

  await check('files_select folder + names, folder + all, kind files / folders (gizliler hariç)', async () => {
    scripts = [];
    const n = await call('files_select', { folder: filesRoot, names: ['b.pdf'] });
    const all = await call('files_select', { folder: filesRoot, all: true });
    const fl = await call('files_select', { folder: filesRoot, kind: 'files' });
    const fo = await call('files_select', { folder: filesRoot, kind: 'folders' });
    const items = i => argvOf(scripts[i]).slice(2).map(p => path.basename(p)).sort().join(',');
    return { ok: [n, all, fl, fo].every(r => !r.error) && items(0) === 'b.pdf' && items(1) === 'Klasör,a.txt,b.pdf' && items(2) === 'a.txt,b.pdf' && items(3) === 'Klasör',
      note: [0, 1, 2, 3].map(items).join(' | ') };
  });

  await check('Masaüstündeki öğeler masaüstünde seçilir (pencere açılmaz: bayrak 1)', () => {
    const desk = path.join(os.homedir(), 'Desktop');
    const v = argvOf(files.selectArgs(desk, [path.join(desk, 'x.png')]));
    return { ok: v[0] === desk && v[1] === '1', note: v.join(' ') };
  });

  await check('Yasak yerler ve yanlış biçimler reddedilir, AppleScript hiç çalışmaz', async () => {
    scripts = [];
    const tries = await Promise.all([
      call('files_select', { paths: ['~/Library/Preferences/com.apple.finder.plist'] }),
      call('files_select', { paths: ['~/.ssh/id_rsa'] }),
      call('files_select', { paths: ['/etc/hosts'] }),
      call('files_select', { paths: [path.join(filesRoot, 'a.txt'), path.join(filesRoot, 'Klasör', 'yok.txt')] }),
      call('files_select', { folder: filesRoot }),
      call('files_select', { folder: filesRoot, names: ['yok.txt'] }),
      call('files_select', {})
    ]);
    return { ok: tries.every(r => r.error) && scripts.length === 0 && /system and hidden|key and password/.test(tries[0].text + tries[1].text) && /home folder/.test(tries[2].text) && /one folder/.test(tries[3].text),
      note: tries.map(r => r.text.split('\n')[0].slice(0, 70)).join(' | ') };
  });

  // -------------------------------------------------------------------------------------------------------------
  // The MCP server: the worker's small list, hidden tools, instructions once

  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const { ToolListChangedNotificationSchema } = await import('@modelcontextprotocol/sdk/types.js');
  const serverEnv = extra => {
    const env = { ...process.env, ...extra };
    for (const [k, v] of Object.entries(extra)) if (v === undefined) delete env[k];
    return env;
  };
  const connect = async extra => {
    const client = new Client({ name: 'handry-tools-test', version: '1.0.0' });
    let changed = 0;
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => { changed++; });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'mcp', 'server.js')], env: serverEnv(extra), stderr: 'ignore' }));
    return { client, changed: () => changed };
  };
  const size = tools => JSON.stringify(tools).length;
  const BASIC = TOOLS.filter(t => t.group === 'basic').map(t => t.name);

  const all = await connect({ JEVIS_TOOLSET: undefined });
  const allTools = (await all.client.listTools()).tools;
  const allInstr = all.client.getInstructions();
  await all.client.close();

  const w = await connect({ JEVIS_TOOLSET: 'basic' });
  const small = (await w.client.listTools()).tools;

  await check('JEVIS_TOOLSET=basic: gündelik araçlar + more_tools, talimat yok', () => {
    const names = small.map(t => t.name);
    const want = [...BASIC, 'more_tools'];
    return { ok: names.length === want.length && want.every(n => names.includes(n)) && !w.client.getInstructions() && names.length >= 25 && names.length <= 40,
      note: `${names.length} tools, ${size(small)} characters (all: ${allTools.length} tools, ${size(allTools)} characters)` };
  });

  await check('Ortam değişkeni yoksa bütün araçlar ve talimat (dışarıdan kullanan Claude oturumları)', () => {
    const names = allTools.map(t => t.name);
    return { ok: names.length >= 80 && !names.includes('more_tools') && names.includes('memory_forget') && names.includes('files_select') && /Handry|assistant/.test(allInstr || ''), note: `${names.length} tools, instructions ${allInstr?.length} characters` };
  });

  await check('Gizli araç adıyla yine çağrılır (memory_list listede değil)', async () => {
    const r = await w.client.callTool({ name: 'memory_list', arguments: {} });
    return { ok: !small.some(t => t.name === 'memory_list') && !r.isError, note: r.content[0].text.slice(0, 80) };
  });

  await check('more_tools { tool, args } gizli aracı çalıştırır', async () => {
    const r = await w.client.callTool({ name: 'more_tools', arguments: { tool: 'memory_list', args: {} } });
    return { ok: !r.isError && r.content[0].text.length > 0, note: r.content[0].text.slice(0, 80) };
  });

  await check('more_tools { group } araçları anlatır, listeye ekler, tools/list_changed gönderir', async () => {
    const r = await w.client.callTool({ name: 'more_tools', arguments: { group: 'memory' } });
    await new Promise(res => setTimeout(res, 300));
    const after = (await w.client.listTools()).tools.map(t => t.name);
    const t = r.content[0].text;
    return { ok: !r.isError && /memory_save\(fact:string\)|memory_save\(/.test(t) && /memory_forget/.test(t) && after.includes('memory_save') && after.includes('memory_forget') && !after.includes('claude_start') && w.changed() >= 1,
      note: `${t.split('\n').slice(0, 3).join(' / ')} · list_changed ${w.changed()}` };
  });

  await check('Bilinmeyen grup hata verir', async () => {
    const r = await w.client.callTool({ name: 'more_tools', arguments: { group: 'yok' } });
    return r.isError || /Give a group/.test(r.content[0].text);
  });
  await w.client.close();

  await check('JEVIS_TOOLSET=all: bütün araçlar, talimat yine bir kez (beyin isteminde)', async () => {
    const a = await connect({ JEVIS_TOOLSET: 'all' });
    const tools = (await a.client.listTools()).tools;
    const instr = a.client.getInstructions();
    await a.client.close();
    return { ok: tools.length === allTools.length && !instr, note: `${tools.length} tools` };
  });

  await check('Talimat bir kez: beyin isteminde var, çalışanın sunucusu (mcpServer env) JEVIS_TOOLSET=basic gönderir', async () => {
    const common = await import('../brain/common.js');
    const prompt = common.brainPrompt();
    const env = common.mcpServer().env;
    const instr = typeof INSTRUCTIONS === 'function' ? INSTRUCTIONS() : INSTRUCTIONS;
    return { ok: prompt.includes(instr.slice(0, 200)) && env.JEVIS_TOOLSET === 'basic', note: `env ${JSON.stringify(env)}` };
  });

  console.log(`\nTool list: all ${allTools.length} tools = ${size(allTools)} characters; basic ${small.length} tools = ${size(small)} characters; instructions ${allInstr?.length} characters (now only in the brain prompt for the worker).`);
} finally {
  desktop.useFakeHelper(null);
  desktop.useFakeCapture(null);
  files.useOsascript(null);
  fs.rmSync(filesRoot, { recursive: true, force: true });
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} passed`);
process.exit(passed === total ? 0 : 1);
