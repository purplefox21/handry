// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The Settings panel (app/public/index.html, settings.js) in a headless Chrome: tabs, mode cards, the app's switches
// through a stand-in bridge, the watcher's mode on a stand-in server. The page is the real one; no app/server.js, no
// Handry.app, nothing on this Mac changes. The Swift side is only read: every row has its case, none is "Sormadan Yap".
// Usage: node tests/settings-ui-e2e.mjs [--shots <folder>]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { APP } from '../core/brand.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'app', 'public');
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
let engine = 'mac', lang = 'tr', watcherMode = 'saver', watcherRoute = true, backgroundMode = 'off';
const posts = [];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  if (!url.startsWith('/api/')) {
    const file = path.join(PUBLIC, url === '/' ? 'index.html' : url);
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    let body = fs.readFileSync(file);
    if (file.endsWith('.html')) {
      body = body.toString().replaceAll('{{APP}}', APP.name).replaceAll('{{APP_DAT}}', APP.dative).replaceAll('{{APP_GEN}}', APP.genitive).replaceAll('{{APP_ACC}}', APP.accusative)
        .replace('</head>', `<meta name="jevis-token" content="t"><meta name="app-brand" content="${encodeURIComponent(JSON.stringify({ ...APP, lang }))}"></head>`);
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    return res.end(body);
  }
  let text = '';
  for await (const chunk of req) text += chunk;
  const json = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'POST') posts.push([url, text ? JSON.parse(text) : {}]);
  if (url === '/api/watcher/mode') {
    if (!watcherRoute) return json({ error: 'yok' }, 404);
    if (req.method === 'POST') watcherMode = JSON.parse(text).mode;
    return json({ mode: watcherMode });
  }
  if (url === '/api/background') {
    if (req.method === 'POST') backgroundMode = JSON.parse(text).mode;
    return json({ mode: backgroundMode });
  }
  if (url === '/api/setup') return json({ ais: [{ id: 'claude-code', name: 'Claude', ready: true, installed: true }], brain: 'claude-code', ready: true, chrome: true });
  if (url === '/api/brains') return json({ default: 'claude-code', brains: [{ id: 'claude-code', label: 'Claude (abonelik)', available: true }], claudeCode: {} });
  if (url === '/api/connections') return json({ clients: [{ id: 'claude-code', label: 'Claude Code', status: 'connected', statusText: 'Bağlı' }], snippet: {} });
  if (url === '/api/status') return json({ jev: false, claude: true, chrome: true, voice: false });
  if (url === '/api/timers') return json({ jobs: [] });
  if (url === '/api/voice/settings') {
    if (req.method === 'POST') engine = JSON.parse(text).engine || engine;
    return json({ engine, voice: 'Kore', model: 'm1', key: '', voices: [{ name: 'Kore', label: 'Kore' }], models: ['m1'] });
  }
  return json({});
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];

// Handry.app's side: keeps the switches, answers like sendSwitches(); refuse: the user pressed "Vazgeç" in the note
const appSide = () => {
  const s = { preset: 'everyday', voice: false, wake: true, voiceBar: false, silent: false, showOnly: false, yield: true, watch: false, watchRate: 0, watchRates: [180, 60, 10, 1], pointer: 'mouse', pointerSize: 2.5, island: 'always', pet: 'hand', petSize: 1, login: false };
  window.told = []; window.app = s; window.refuse = false;
  const send = () => setTimeout(() => window.handrySettings?.switches({ ...s }), 5);
  window.webkit = { messageHandlers: { setup: { postMessage: m => {
    if (m.type !== 'switches') window.told.push(m);
    if (m.type === 'set' && !window.refuse) {
      if (m.name === 'preset') { s.preset = m.value; s.voice = s.watch = m.value !== 'everyday'; } else { s[m.name] = m.value; if (['voice', 'watch', 'silent', 'pointer'].includes(m.name)) s.preset = null; }
    }
    send();
  } } } };
};
async function open({ native = true, url = '/?settings=general', width = 920, dark = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 760 }, colorScheme: dark ? 'dark' : 'light' });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => { errors.push(e.message); console.log("   → page error:", e.stack.split("\n").slice(0, 3).join(" | ")); });
  if (native) await page.addInitScript(appSide);
  await page.goto(BASE + url);
  await page.waitForTimeout(120);
  return page;
}
const tab = (page, name) => page.click(`#settingsNav [data-pane="${name}"]`);
const flip = (page, name) => page.click(`label:has([data-app-switch="${name}"])`);
const told = page => page.evaluate(() => window.told);
const on = (page, name) => page.$eval(`[data-app-switch="${name}"]`, n => n.checked);
const shot = async (page, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.waitForTimeout(250); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };

let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  let r = false, note = '';
  try { r = await fn(); } catch (err) { note = err.message.split('\n').slice(0, 4).join('\n     '); }
  const ok = r === true;
  if (ok) passed++; else if (!note) note = JSON.stringify(r);
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : `\n   → ${note}`}`);
}

try {
  let page = await open();
  await check('Ayarlar ?settings= ile açılır, altı sekme, sadece biri görünür', async () => {
    const tabs = await page.$$eval('#settingsNav button', n => n.length);
    const seen = await page.$$eval('.pane', n => n.filter(x => !x.hidden).map(x => x.id));
    return tabs === 6 && seen.join() === 'pane-general' && !page.url().includes('settings=') || { tabs, seen };
  });
  await check('uygulamanın durumu gösterilir: seçili mod, açık anahtarlar, seçimler', async () => {
    const mode = await page.$eval('#modeGrid [aria-checked="true"]', n => n.dataset.preset);
    return mode === 'everyday' && await on(page, 'yield') && !(await on(page, 'login')) && (await page.$eval('[data-app-select="pointer"]', n => n.value)) === 'mouse' && (await page.$eval('[data-app-select="petSize"]', n => n.value)) === '1' || mode;
  });
  await shot(page, 's1-general');
  await check('mod kartı tek basışla değişir', async () => {
    await page.click('[data-preset="hands-free"]');
    await page.waitForTimeout(60);
    return (await told(page)).at(-1).value === 'hands-free' && (await page.$eval('#modeGrid [aria-checked="true"]', n => n.dataset.preset)) === 'hands-free';
  });
  await check('tek anahtar değişince mod "Özel" olur', async () => {
    await tab(page, 'sound'); await flip(page, 'silent'); await page.waitForTimeout(60);
    await shot(page, 's2-sound');
    await tab(page, 'general');
    return (await told(page)).at(-1).name === 'silent' && (await page.$$('#modeGrid [aria-checked="true"]')).length === 0 && /Özel/.test(await page.textContent('#modeNote'));
  });
  await check('notta "Vazgeç": anahtar geri döner', async () => {
    await page.evaluate(() => { window.app.voice = false; window.refuse = true; });
    await tab(page, 'sound'); await page.waitForTimeout(1100);
    await flip(page, 'voice'); await page.waitForTimeout(60);
    const back = !(await on(page, 'voice'));
    await page.evaluate(() => { window.refuse = false; });
    return back && (await told(page)).at(-1).name === 'voice';
  });
  await check('izleme kapalıyken sıklık görünmez, açıkken seçilir ve sayı gider', async () => {
    await page.evaluate(() => { window.app.watch = false; });
    await tab(page, 'screen'); await page.waitForTimeout(1100);
    const hidden = await page.isHidden('#watchRateRow');
    await flip(page, 'watch'); await page.waitForTimeout(60);
    await page.selectOption('[data-app-select="watchRate"]', '60');
    const last = (await told(page)).at(-1);
    return hidden && await page.isVisible('#watchRateRow') && last.name === 'watchRate' && last.value === 60 || last;
  });
  await check('"Şunu izle": sunucudan gelir, değişince kaydedilir, ne harcadığı yazar', async () => {
    const before = await page.$eval('#watcherMode', n => n.value);
    await page.selectOption('#watcherMode', 'fast'); await page.waitForTimeout(80);
    await shot(page, 's3-screen');
    return before === 'saver' && watcherMode === 'fast' && /fazla harcar/.test(await page.textContent('#watcherNote'));
  });
  await check('çizimler: açıklanması gereken her satırda var, seçilene göre değişir, durur; fare gelince oynar', async () => {
    const r = await page.evaluate(() => ({
      empty: [...document.querySelectorAll('[data-scene]')].filter(n => n.querySelectorAll('svg *').length < 3 || n.getAttribute('aria-hidden') !== 'true').map(n => n.dataset.scene),
      bare: ['yield', 'showOnly', 'voice', 'wake', 'voiceBar', 'silent', 'watch'].filter(n => !document.querySelector(`[data-app-switch="${n}"]`).closest('label').querySelector('.scene svg')),
      cards: document.querySelectorAll('#modeGrid .scene svg').length,
      mode: document.querySelector('[data-scene="watcher"]').dataset.mode,
      frames: [...document.querySelectorAll('[data-scene="watcher"] .if-fast')].filter(n => getComputedStyle(n).display !== 'none').length
    }));
    const moving = () => page.$eval('[data-scene="watch"]', n => n.getAnimations({ subtree: true }).length);
    await page.mouse.move(5, 5);
    const still = await moving();
    await page.hover('[data-scene="watch"]');
    return !r.empty.length && !r.bare.length && r.cards === 4 && r.mode === 'fast' && r.frames === 2 && still === 0 && await moving() > 0 || { ...r, still };
  });
  await check('"Arkada çalış": sunucudan gelir, basınca kaydedilir', async () => {
    await tab(page, 'general');
    const before = await page.$eval('#backgroundMode', n => n.checked);
    await page.click('#backgroundRow'); await page.waitForTimeout(80);
    const now = await page.$eval('#backgroundMode', n => n.checked);
    await page.$eval('#backgroundRow', n => n.scrollIntoView({ block: 'center' }));
    await shot(page, 's3-background');
    const pushed = await page.$eval('#settingsDrawer', n => n.scrollTop); // only the page inside scrolls, never the title
    return !before && now && backgroundMode === 'on' && pushed === 0 || { before, now, pushed };
  });
  await check('menüden ya da sesle değişen anahtar açık pencerede de değişir', async () => {
    await page.evaluate(() => { window.app.pointer = 'off'; });
    await page.waitForTimeout(1200);
    return (await page.$eval('[data-app-select="pointer"]', n => n.value)) === 'off' && await page.isHidden('#pointerSizeRow');
  });
  await check('yapay zekâ, bağlantılar, gelişmiş sekmeleri eski bölümleri taşır', async () => {
    const where = await page.evaluate(() => Object.fromEntries(['brainSelect', 'usageList', 'connectList', 'statusList', 'jevKeyInput', 'effortSwitch', 'fastToggle', 'langSwitch', 'updateToggle', 'voiceEngineSwitch', 'speakToggle'].map(id => [id, document.getElementById(id).closest('.pane').id])));
    for (const p of ['ai', 'access', 'advanced']) { await tab(page, p); await shot(page, `s4-${p}`); }
    return where.brainSelect === 'pane-ai' && where.connectList === 'pane-access' && where.jevKeyInput === 'pane-advanced' && where.voiceEngineSwitch === 'pane-sound' && where.langSwitch === 'pane-general' || where;
  });
  await check('Gemini anahtarı sadece Gemini seçilince görünür', async () => {
    await tab(page, 'sound');
    const before = await page.isHidden('#voiceKeyInput');
    await page.click('[data-engine="gemini"]'); await page.waitForTimeout(80);
    return before && await page.isVisible('#voiceKeyInput') && await page.isVisible('#geminiPrivacy');
  });
  await check('düğmeler uygulamaya gider; ok tuşu sekme değiştirir; sekme hatırlanır', async () => {
    await tab(page, 'access'); await page.click('[data-app-do="permissions"]');
    const asked = (await told(page)).at(-1);
    await page.focus('#tab-access'); await page.keyboard.press('ArrowDown');
    const now = await page.$eval('#settingsNav [aria-selected="true"]', n => n.dataset.pane);
    await page.goto(`${BASE}/`); await page.click('#settingsBtn');
    return asked.type === 'do' && asked.name === 'permissions' && now === 'advanced' && await page.isVisible('#pane-advanced') || { asked, now };
  });
  await check('"Güncellemeleri Denetle" Genel sekmesini açar', async () => { await page.evaluate(() => { window.handryUpdates.check(); }); return page.isVisible('#pane-general'); });

  watcherRoute = false;
  page = await open({ native: false });
  await check('düz tarayıcıda uygulamanın anahtarları yok, nedeni yazıyor; gerisi çalışır', async () => {
    const seen = await page.$$eval('[data-app-switch], [data-app-select]', n => n.filter(x => x.offsetParent).length);
    await tab(page, 'screen');
    const empty = await page.isHidden('#watcherRow');
    await tab(page, 'sound');
    return seen === 0 && empty && await page.isVisible('#appOnlyNote') && await page.isVisible('#voiceEngineSwitch') || { seen, empty };
  });
  watcherRoute = true;

  lang = 'en';
  page = await open({ width: 560, dark: true });
  await check('İngilizce, koyu, dar: Türkçe kalmaz, yana taşmaz', async () => {
    const bad = [];
    for (const p of ['general', 'sound', 'screen', 'ai', 'access', 'advanced']) {
      await tab(page, p); await page.waitForTimeout(40);
      const text = await page.$eval(`#pane-${p}`, n => [n.innerText, ...[...n.querySelectorAll('option')].map(o => o.textContent)].join(' '));
      const tr = text.replace(/Türkçe|Bağlı\b|Bağlı/g, '').match(/\S*[ğışİŞĞ]\S*/g);
      if (tr) bad.push(`${p}: ${tr.join(' ')}`);
      const wide = await page.$eval('#settingsBody', n => n.scrollWidth - n.clientWidth);
      if (wide > 1) bad.push(`${p}: +${wide}px`);
    }
    await tab(page, 'screen'); await shot(page, 's5-en-dark-narrow');
    return !bad.length || bad;
  });
  await check('Swift: sayfadaki her anahtarın karşılığı var; "Sormadan Yap" köprüde yok', () => {
    const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
    const swift = fs.readFileSync(path.join(ROOT, 'app', 'macos', 'Handry.swift'), 'utf8');
    const from = swift.indexOf('func switchState()'), body = swift.slice(from, swift.indexOf('@objc func openSetup', from));
    const names = [...html.matchAll(/data-app-(?:switch|select)="(\w+)"/g)].map(m => m[1]);
    const missing = [...names, 'preset'].filter(n => !body.includes(`case "${n}"`) || !body.includes(`"${n}":`));
    return names.length === 14 && !missing.length && !/noAsk|NoAsk/.test(body) && !/noAsk/.test(html) || { n: names.length, missing };
  });
  await check('Swift: menüdeki anahtarlar açılırken dosyadan okunur; dosya biçimleri sunucununkiyle aynı', () => {
    const swift = fs.readFileSync(path.join(ROOT, 'app', 'macos', 'Handry.swift'), 'utf8');
    const files = fs.readFileSync(path.join(ROOT, 'app', 'macos', 'Presets.swift'), 'utf8');
    const menu = swift.slice(swift.indexOf('func buildMenu()'), swift.indexOf('func item(_ title'));
    const fresh = swift.slice(swift.indexOf('func menuNeedsUpdate'), swift.indexOf('guard menu === statusItem.menu'));
    const items = ['backgroundItem()', 'yieldItem()', 'silentItem()', 'watcherMenuItem()'].filter(n => !menu.includes(n));
    const tags = [927, 928, 929, 930].filter(n => !fresh.includes(`tag == ${n}`));
    return !items.length && !tags.length && files.includes('write("background.json", ["mode"') && files.includes('write("watcher-mode.json", ["mode": mode])') || { items, tags };
  });
  await check('sayfada hata yok', () => !errors.length || errors);
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
