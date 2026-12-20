// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// CEF apps and helper processes (Steam): "Kütüphaneye tıkla" with Steam in front took 21.5 s instead of ~1.5 s.
//   - a helper process in front ("Steam Helper", "Code Helper (Renderer)") is read as the app that owns it. The rules
//     live in the Swift helper only (hands/ax-helper/main.swift: outerBundlePath, looksLikeHelper, shouldMap); this
//     test builds it into a temp folder and asks its dry command `owner --path P [--name N] [--policy P]`;
//   - a window that stayed empty after the full Chromium wait is marked (pid + start time, memory and a file under the
//     Handry home): later reads pass it (--no-wait-for) and return at once; controls clear the mark; a reused pid
//     (another start time) is not trusted;
//   - a click by name: one helper call when the name is in the window, one more (menu bar only, no wait) otherwise;
//   - the screen sense: an app with no readable controls gets one line with its menu names (read once per activation).
// Fake helper answers (useFakeHelper) and a fake clock: no real app is read, nothing on the screen is touched, no model.
// Usage: node tests/cef-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-cef-'));
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_TALKER = 'off';
fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });

const desktop = await import('../hands/desktop.js');
const { createScreenSense, screenBlock } = await import('../core/screen.js');
const { ROOT } = await import('../core/config.js');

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
// 1. Which process is read: the helper's own rules (built from the source, dry command only)

const STEAM = '/Users/u/Library/Application Support/Steam/Steam.AppBundle/Steam';
let helper = null;
await check('Yardımcı derleniyor (geçici klasöre; bin/jevis-ax\'a dokunulmuyor)', () => {
  helper = path.join(root, 'jevis-ax');
  execFileSync('swiftc', ['-Onone', '-o', helper, path.join(ROOT, 'hands', 'ax-helper', 'main.swift')], { stdio: 'pipe' });
  return { ok: fs.existsSync(helper), note: helper };
});

const owner = (p, ...more) => JSON.parse(execFileSync(helper, ['owner', '--path', p, ...more], { encoding: 'utf8' }));
await check('Yardımcı süreç sahibine: "Steam Helper" → Steam (paketin en dıştaki klasörü .app olmasa da), "Code Helper (Renderer)" → VS Code, Chrome\'un GPU yardımcısı → Chrome', () => {
  const steam = owner(`${STEAM}/Contents/Frameworks/Steam Helper.app`);
  const code = owner('/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Renderer).app');
  const chrome = owner('/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/131.0/Helpers/Google Chrome Helper (GPU).app');
  return {
    ok: steam.map && steam.helper && steam.outer === STEAM && code.map && code.outer === '/Applications/Visual Studio Code.app' && code.name === 'Code Helper (Renderer)' && chrome.map && chrome.outer === '/Applications/Google Chrome.app',
    note: [steam, code, chrome].map(o => `${o.name} → ${o.outer} (${o.map})`).join(' · ')
  };
});
await check('Eşlenmeyenler: düz uygulama, başka uygulamanın içindeki kendi başına uygulama (Xcode\'un Simulator\'ı), iç içe olmayan menü çubuğu uygulaması; iç içe olmayan "… Helper" üst süreç zincirine kalır', () => {
  const safari = owner('/Applications/Safari.app', '--policy', 'regular');
  const sim = owner('/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app', '--policy', 'regular');
  const bar = owner('/Applications/Raycast.app', '--policy', 'accessory');
  const background = owner('/Applications/Foo.app/Contents/Library/LoginItems/Foo Agent.app', '--policy', 'accessory');
  const loose = owner('/usr/local/libexec/Foo Helper.app', '--policy', 'accessory');
  return {
    ok: !safari.map && !safari.outer && !sim.map && sim.outer === '/Applications/Xcode.app' && !bar.map && background.map && background.outer === '/Applications/Foo.app' && loose.map && !loose.outer && loose.helper,
    note: `Safari ${safari.map} · Simulator ${sim.map} · Raycast ${bar.map} · Foo Agent ${background.map} → ${background.outer} · Foo Helper ${loose.map} (dış: ${loose.outer || 'yok'})`
  };
});

// ---------------------------------------------------------------------------------------------------------------
// 2. The empty-tree mark (fake helper; it skips its wait the way the real one does: same pid and start time)

const fake = {
  calls: [],
  procs: { 500: { name: 'Steam', bundleId: 'com.valvesoftware.steam', started: 1000 } },
  window: { 500: [] },
  menus: { 500: [{ path: 'm.3.0.2', role: 'MenuItem', name: 'Kütüphane', ctx: 'Görünüm', x: 0, y: 0, w: 0, h: 0 }, { path: 'm.3.0.3', role: 'MenuItem', name: 'Mağaza', ctx: 'Görünüm', x: 0, y: 0, w: 0, h: 0 }] },
  front: 500
};
const opt = (args, name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
desktop.useFakeHelper(args => {
  fake.calls.push(args);
  const pid = Number(opt(args, '--pid') || fake.front);
  const p = fake.procs[pid];
  switch (args[0]) {
    case 'trusted': return { trusted: true, screenRecording: true };
    case 'apps': return { apps: Object.entries(fake.procs).map(([id, a]) => ({ name: a.name, pid: Number(id), bundleId: a.bundleId, active: Number(id) === fake.front })) };
    case 'frontmost': return { app: p.name, pid, bundleId: p.bundleId, window: 'Steam', helperPid: 501, helperApp: 'Steam Helper' };
    case 'menubar': return { app: p.name, pid, bundleId: p.bundleId, menus: ['Steam', 'Hesap', 'Görünüm', 'Arkadaşlar', 'Oyunlar', 'Pencere', 'Yardım'] };
    case 'tree': {
      const onlyMenus = args.includes('--only-menus');
      const marks = String(opt(args, '--no-wait-for') || '').split(',').filter(Boolean);
      const noWait = onlyMenus || args.includes('--no-wait') || marks.includes(`${pid}:${p.started}`);
      const win = onlyMenus ? [] : fake.window[pid] || [];
      const menus = onlyMenus || args.includes('--menus') ? fake.menus[pid] || [] : [];
      const named = win.filter(e => e.name).length;
      return {
        app: p.name, pid, bundleId: p.bundleId, window: '', elements: [...win, ...menus], texts: [], truncated: false,
        started: p.started, windowElements: win.length, waited: !noWait && !onlyMenus && named < 6, ...(noWait ? { noWait } : {})
      };
    }
    case 'activate': return { ok: true };
    default: return { ok: true };
  }
});
const trees = () => fake.calls.filter(a => a[0] === 'tree');
const marksFile = path.join(process.env.JEVIS_HOME, 'ax-empty.json');

await check('Boş kalan pencere işaretleniyor (pid + başlama zamanı, dosyada da); sonraki okuma işareti geçiriyor, yardımcı beklemeden dönüyor', async () => {
  fake.calls = [];
  await desktop.read({ remember: false });
  const marked = desktop.emptyTreeMarks();
  const file = JSON.parse(fs.readFileSync(marksFile, 'utf8'));
  await desktop.read({ remember: false });
  const second = trees()[1];
  return {
    ok: marked.length === 1 && marked[0].pid === 500 && marked[0].started === 1000 && file['500']?.started === 1000 && !trees()[0].includes('--no-wait-for') && opt(second, '--no-wait-for') === '500:1000',
    note: `işaret: ${JSON.stringify(marked)} · ikinci okuma: ${second.join(' ')}`
  };
});

await check('İşaret dosyadan da okunuyor (MCP süreci aynı dosyayı görür)', async () => {
  const marks = JSON.parse(fs.readFileSync(marksFile, 'utf8'));
  marks['777'] = { started: 5, at: Date.now() };
  fs.writeFileSync(marksFile, JSON.stringify(marks));
  fake.calls = [];
  await desktop.read({ remember: false });
  const list = opt(trees()[0], '--no-wait-for') || '';
  delete marks['777'];
  fs.writeFileSync(marksFile, JSON.stringify(marks));
  return { ok: list.split(',').includes('777:5') && list.split(',').includes('500:1000'), note: list };
});

await check('Pencerede düğme çıkınca işaret kalkıyor; sonra boş kalırsa yine tam bekleyip yeniden işaretleniyor', async () => {
  fake.window[500] = [{ path: 'w.0.1', role: 'Button', name: 'Mağaza', x: 10, y: 10, w: 80, h: 20 }];
  await desktop.read({ remember: false });
  const cleared = desktop.emptyTreeMarks().length === 0;
  fake.window[500] = [];
  fake.calls = [];
  await desktop.read({ remember: false });
  const waitedAgain = !trees()[0].includes('--no-wait-for');
  const again = desktop.emptyTreeMarks();
  return { ok: cleared && waitedAgain && again.length === 1 && again[0].pid === 500, note: `kalktı: ${cleared} · yeniden beklendi: ${waitedAgain} · işaret: ${JSON.stringify(again)}` };
});

await check('Yeniden kullanılan pid (başka başlama zamanı) işarete güvenmiyor: yardımcı bekliyor, eski işaret siliniyor, yenisi yazılıyor', async () => {
  fake.procs[500].started = 2000; // Steam quit, another process got pid 500
  fake.calls = [];
  const r = await desktop.read({ remember: false });
  const passedOld = opt(trees()[0], '--no-wait-for') === '500:1000';
  const marks = desktop.emptyTreeMarks();
  // the same with controls: the old mark just goes
  fs.writeFileSync(marksFile, JSON.stringify({ 500: { started: 1000, at: Date.now() } }));
  fake.procs[500].started = 3000;
  fake.window[500] = [{ path: 'w.0.1', role: 'Button', name: 'Oyna', x: 10, y: 10, w: 80, h: 20 }];
  await desktop.read({ remember: false });
  const gone = desktop.emptyTreeMarks().length === 0;
  fake.window[500] = [];
  fake.procs[500].started = 1000;
  return { ok: passedOld && r.elements.length === 0 && marks.length === 1 && marks[0].started === 2000 && gone, note: `geçirilen: 500:1000 ${passedOld} · yeni işaret: ${JSON.stringify(marks)} · düğmeli yeni süreç: işaret ${gone ? 'yok' : 'var'}` };
});

// ---------------------------------------------------------------------------------------------------------------
// 3. A click by name: how many helper reads

await check('Adla tıklama, ad pencerede: tek okuma (menüsüz)', async () => {
  fake.window[500] = [{ path: 'w.0.4', role: 'Button', name: 'Kütüphane', x: 40, y: 60, w: 90, h: 24 }, { path: 'w.0.5', role: 'Button', name: 'Mağaza', x: 140, y: 60, w: 90, h: 24 }];
  fake.calls = [];
  const r = await desktop.frameOf('Kütüphane');
  const t = trees();
  fake.window[500] = [];
  return { ok: r.name === 'Kütüphane' && t.length === 1 && !t[0].includes('--menus') && !t[0].includes('--only-menus'), note: `${r.name} · okumalar: ${t.map(a => a.join(' ')).join(' | ')}` };
});

await check('Adla tıklama, ad sadece menüde (Steam: Görünüm › Kütüphane): pencere bir kez (işaretliyse beklemeden), menü çubuğu bir kez daha, pencere yeniden okunmuyor', async () => {
  await desktop.read({ remember: false }); // the empty window, waited for once: marked
  fake.calls = [];
  let err = null;
  try { await desktop.frameOf('Kütüphane'); } catch (e) { err = e; }
  const t = trees();
  // frameOf: a closed menu's item has no place on the screen (NO_FRAME) — the click itself presses it by its path
  const found = err?.code === 'NO_FRAME' && /Kütüphane/.test(err.message);
  return {
    ok: found && t.length === 2 && opt(t[0], '--no-wait-for')?.includes('500:1000') && t[1].includes('--only-menus') && !t[1].includes('--no-wait-for') && opt(t[1], '--pid') === '500',
    note: `${err?.code} · okumalar: ${t.map(a => a.join(' ')).join(' | ')}`
  };
});

await check('Menüdeki öğe bulununca #id tablosunda pencere + menü birlikte (sonraki #dN tıklaması doğru yolu bulur)', async () => {
  fake.window[500] = [{ path: 'w.0.9', role: 'Button', name: 'Ayarlar', x: 1, y: 1, w: 30, h: 20 }];
  const first = await desktop.read({ remember: false });
  const both = await desktop.read({ onlyMenus: true, prior: first, remember: false });
  fake.window[500] = [];
  return { ok: both.elements.map(e => `${e.id}:${e.path}`).join(',') === 'd1:w.0.9,d2:m.3.0.2,d3:m.3.0.3', note: both.elements.map(e => `${e.id} ${e.name} (${e.path})`).join(', ') };
});

// ---------------------------------------------------------------------------------------------------------------
// 4. The screen sense: an app with no readable controls says so in one line with its menu names

function sense({ menus = ['Steam', 'Hesap', 'Görünüm', 'Arkadaşlar', 'Oyunlar', 'Pencere', 'Yardım'] } = {}) {
  let t = 100000;
  const m = {
    front: { app: 'Steam', bundleId: 'com.valvesoftware.steam', pid: 500, window: 'Steam', helperPid: 501, helperApp: 'Steam Helper' },
    windows: { 500: { app: 'Steam', bundleId: 'com.valvesoftware.steam', window: '', elements: [], texts: [] }, 20: { app: 'Notlar', bundleId: 'com.apple.Notes', window: 'Notlar', elements: [{ role: 'Button', name: 'Kaydet' }], texts: [] } },
    menuCalls: [],
    reads: 0,
    advance: ms => { t += ms; }
  };
  m.sense = createScreenSense({
    frontmost: async () => ({ ...m.front }),
    read: async ({ app }) => { m.reads++; return m.windows[app]; },
    menuBar: async app => { m.menuCalls.push(app); return menus; },
    now: () => t,
    timers: { setInterval: () => ({ unref() {} }), clearInterval() {}, setTimeout, clearTimeout }
  });
  m.sense.want('bar', 10 * 60 * 1000);
  return m;
}

await check('Ekran: düğmesi okunmayan uygulama (Steam) tek satırla menülerini söylüyor; boş ve yavaş işaretleri sahibin (Steam) adına; pencere adı öndeki pencereden', async () => {
  const m = sense();
  await m.sense.tick();
  const s = m.sense.now();
  const block = screenBlock(s);
  return {
    ok: s.lines.length === 1 && s.lines[0] === '[Steam: pencerede okunabilir düğme yok; menüler: Steam, Hesap, Görünüm, Arkadaşlar, Oyunlar, Pencere, Yardım]' && s.window === 'Steam' && block.includes('Görünüm') && m.sense.emptyApps.includes('com.valvesoftware.steam') && m.menuCalls.join() === '500',
    note: block
  };
});

await check('Ekran: menü adları bir etkinleşmede bir kez okunuyor; başka uygulamaya geçip dönünce yeniden; düğmesi olan uygulamada hiç', async () => {
  const m = sense();
  await m.sense.tick();
  m.advance(61000);
  await m.sense.tick(); // the empty app's once-a-minute read
  const sameActivation = m.menuCalls.length;
  const holds = m.sense.now().lines.length === 1;
  m.front = { app: 'Notlar', bundleId: 'com.apple.Notes', pid: 20, window: 'Notlar' };
  m.advance(1000);
  await m.sense.tick();
  const notes = m.sense.now();
  const notesCalls = m.menuCalls.length;
  m.front = { app: 'Steam', bundleId: 'com.valvesoftware.steam', pid: 500, window: 'Steam', helperPid: 501 };
  m.advance(61000);
  await m.sense.tick();
  return {
    ok: m.reads === 4 && sameActivation === 1 && holds && notes.lines[0] === '[button] Kaydet' && notesCalls === 1 && m.menuCalls.length === 2,
    note: `okuma ${m.reads} · aynı etkinleşmede menü ${sameActivation} kez (satır duruyor: ${holds}) · Notlar'da ${notesCalls - sameActivation} · dönünce toplam ${m.menuCalls.length}`
  };
});

await check('Ekran: menü çubuğu da olmayan boş pencere (tam ekran oyun) eskisi gibi blok vermiyor', async () => {
  const m = sense({ menus: [] });
  await m.sense.tick();
  return { ok: screenBlock(m.sense.now()) === '' && m.sense.emptyApps.includes('com.valvesoftware.steam'), note: `blok: "${screenBlock(m.sense.now())}"` };
});

await check('Ekran: İngilizcede de tek satır', async () => {
  process.env.JEVIS_LANG = 'en';
  const m = sense();
  await m.sense.tick();
  process.env.JEVIS_LANG = 'tr';
  return { ok: m.sense.now().lines[0] === '[Steam: no readable controls in the window; menus: Steam, Hesap, Görünüm, Arkadaşlar, Oyunlar, Pencere, Yardım]', note: m.sense.now().lines[0] };
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
