// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The setup page (app/public/setup.html) as someone who just downloaded Handry goes through it, in a headless Chrome.
// The pages are the real ones; the server is a small stand-in here (no app/server.js, no tools, no installer, no
// sign-in, no other app's settings file) and the app's side (macOS permissions) is a stand-in bridge.
// Usage: node tests/setup-ui-e2e.mjs [--shots <folder>]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { APP } from '../core/brand.js';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'public');
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
let lang = 'tr';
let calls = [], runs = [];
let state, clients;
const reset = () => {
  calls = []; runs = [];
  const ai = (id, name) => ({ id, name, plan: `${name} aboneliğinle`, note: 'Not.', installed: false, ready: false, installing: false, installError: '', loginOpened: false });
  state = { ais: [ai('claude-code', 'Claude'), ai('codex', 'ChatGPT'), ai('google', 'Gemini')], brain: 'claude-code', ready: false, chrome: true, dismissed: false };
  const c = (id, label, status) => ({ id, label, status, statusText: status, file: '/x' });
  clients = [c('claude-code', 'Claude Code', 'not_connected'), c('claude-app', 'Claude uygulaması', 'not_connected'), c('codex', 'ChatGPT / Codex', 'connected'), c('cursor', 'Cursor', 'not_installed')];
};
const ai = id => state.ais.find(a => a.id === id);
const settle = () => { state.ready = state.ais.some(a => a.ready); };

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
  const body = text ? JSON.parse(text) : {};
  const json = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'POST') calls.push([url, body]);
  if (url === '/api/setup') return json(state);
  if (url === '/api/setup/install') { ai(body.id).installing = true; return json({ installing: true }); }
  if (url === '/api/setup/login') { ai(body.id).loginOpened = true; return json({ opened: true }); }
  if (url === '/api/setup/use') { state.brain = body.id; return json({ brain: body.id }); }
  if (url === '/api/connections' && req.method === 'GET') return json({ clients, snippet: {} });
  if (url === '/api/connections') {
    const c = clients.find(x => x.id === body.id);
    if (body.id === 'claude-app') return json({ error: 'dosya geçerli JSON değil; dokunmadım.', client: c }, 400);
    c.status = 'connected';
    return json({ client: c });
  }
  if (url === '/api/brains') return json({ default: state.brain, brains: state.ais.map(a => ({ id: a.id, label: a.name, available: a.ready, reason: 'kurulu değil' })), claudeCode: {} });
  if (url === '/api/run') { runs.push(body); res.writeHead(200, { 'Content-Type': 'text/event-stream' }); return res.end(); }
  return json({});
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];

const ROWS = [['accessibility', 'Erişilebilirlik', true], ['screen', 'Ekran Kaydı', false], ['mic', 'Mikrofon', false], ['speech', 'Konuşma Tanıma', false]]
  .map(([id, title, needed]) => ({ id, title, needed, why: 'Ne için olduğu.', state: 'missing', stuck: false }));
async function open({ native = true, url = '/setup.html', width = 920, dark = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 760 }, colorScheme: dark ? 'dark' : 'light' });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => { errors.push(e.message); console.log('   → page error:', e.message); });
  if (native) await page.addInitScript(() => { window.told = []; window.webkit = { messageHandlers: { setup: { postMessage: m => window.told.push(m) } } }; });
  await page.goto(BASE + url);
  return page;
}
const push = (page, rows) => page.evaluate(r => window.handrySetup.permissions(r), rows);
const shown = page => page.$eval('.setup-step:not([hidden])', n => n.dataset.step);
const cardOf = (page, name) => page.locator('.setup-step:not([hidden]) .setup-card', { has: page.locator(`b:text-is("${name}")`) });
const next = page => page.click('.setup-step:not([hidden]) [data-next]');
const shot = async (page, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true }); } };

let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  let ok = false, note = '';
  try { ok = Boolean(await fn()); } catch (err) { note = err.message.split('\n').slice(0, 4).join('\n     '); }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${name}${note ? `\n   → ${note}` : ''}`);
}

try {
  reset();
  let page = await open();
  await check('the first launch opens on a welcome that says what comes', async () => { await shot(page, '1-welcome'); return await shown(page) === 'welcome' && (await page.textContent('h1:visible')).includes("Handry'ye hoş geldin"); });
  await next(page);
  await check('three AIs, and going on without one is possible and explained', async () => {
    await page.waitForFunction(() => document.querySelectorAll('#aiList .setup-card').length === 3);
    await shot(page, '2-ai');
    return await page.textContent('#aiNext') === 'Yapay zekâsız devam et' && await page.isVisible('#aiSkipNote');
  });
  await check('one click: installs, then the sign-in opens by itself', async () => {
    await cardOf(page, 'ChatGPT').getByRole('button', { name: 'Kur ve bağla' }).click();
    await cardOf(page, 'ChatGPT').getByText('Kuruluyor…', { exact: true }).waitFor();
    Object.assign(ai('codex'), { installing: false, installed: true });
    await cardOf(page, 'ChatGPT').getByText('Girişi orada yap').waitFor();
    await shot(page, '3-ai-signin');
    return calls.filter(([u]) => u === '/api/setup/login').length === 1;
  });
  await check('signed in: ChatGPT is taken as the one that does the tasks', async () => {
    ai('codex').ready = true; settle();
    await cardOf(page, 'ChatGPT').getByText('✓ Bağlı').waitFor();
    return state.brain === 'codex' && await page.evaluate(() => localStorage.getItem('jevis_brain')) === '"codex"' && await page.textContent('#aiNext') === 'Devam';
  });
  await check('a failed install says why and can be tried again', async () => {
    Object.assign(ai('google'), { installError: 'Could not resolve host' });
    await cardOf(page, 'Gemini').getByText('Kurulamadı: Could not resolve host').waitFor();
    return cardOf(page, 'Gemini').getByRole('button', { name: 'Yeniden dene' }).isVisible();
  });
  await check('a second AI can be chosen by hand, and stays chosen', async () => {
    Object.assign(ai('claude-code'), { installed: true, ready: true });
    await cardOf(page, 'Claude').getByRole('button', { name: 'Bunu kullan' }).click();
    await cardOf(page, 'Claude').getByText('✓ Bağlı').waitFor();
    return state.brain === 'claude-code';
  });

  await next(page);
  await check('permissions: the page asks the app for the rows, the needed one is marked', async () => {
    await push(page, ROWS);
    await shot(page, '4-permissions');
    const told = await page.evaluate(() => window.told);
    return told.some(m => m.type === 'watchPermissions' && m.value === true) && await cardOf(page, 'Erişilebilirlik (gerekli)').isVisible() && await page.textContent('#permNext') === 'Şimdilik geç';
  });
  await check('"İzin Ver" asks the app; a row pushed again in the same state keeps its button', async () => {
    const before = await page.$('#permList .setup-card button');
    await push(page, ROWS);
    const same = await before.evaluate(b => b.isConnected);
    await before.click();
    return same && (await page.evaluate(() => window.told.at(-1))).id === 'accessibility';
  });
  await check('allowed: the row turns green by itself; Screen Recording offers the restart', async () => {
    await push(page, ROWS.map(r => (r.id === 'accessibility' ? { ...r, state: 'granted' } : r.id === 'screen' ? { ...r, state: 'restart' } : r)));
    await cardOf(page, 'Erişilebilirlik (gerekli)').getByText('✓ Verildi').waitFor();
    await shot(page, '5-permissions-restart');
    await cardOf(page, 'Ekran Kaydı').getByRole('button', { name: 'Yeniden Başlat' }).click();
    return (await page.evaluate(() => window.told.at(-1))).type === 'restart' && await page.textContent('#permNext') === 'Devam';
  });
  await check('after the restart it is on the same step', async () => { await page.goto(`${BASE}/setup.html`); return await shown(page) === 'permissions'; });
  await push(page, ROWS.map(r => ({ ...r, state: 'granted' })));

  await next(page);
  await check('other apps: only the ones on this Mac have a row; the rest are one line', async () => {
    await page.waitForFunction(() => document.querySelectorAll('#appList .setup-card').length === 3);
    return (await page.textContent('#appNote')).includes('Cursor') && await cardOf(page, 'ChatGPT / Codex').getByText('✓ Bağlı').isVisible();
  });
  await check('"Hepsini bağla": what worked says what is left to do, what didn\'t says why', async () => {
    await page.click('#connectAll');
    await cardOf(page, 'Claude Code').getByText('kapatıp yeniden aç').waitFor();
    await cardOf(page, 'Claude uygulaması').getByText('dokunmadım').waitFor();
    await shot(page, '6-apps');
    await cardOf(page, 'Claude Code').getByRole('button', { name: 'Listeyi aç' }).click();
    return (await page.evaluate(() => window.told.at(-1))).type === 'openAccessibility';
  });
  await next(page);
  await check('the last step: ready, with something to try', async () => { await push(page, ROWS.map(r => ({ ...r, state: 'granted' }))); await shot(page, '7-try'); return await page.textContent('#tryTitle') === 'Handry hazır' && await page.locator('.setup-try').count() === 3; });
  await check('a try runs in the chat window, once, with the chosen AI', async () => {
    await page.locator('.setup-try').first().click();
    await page.waitForURL(`${BASE}/`);
    for (let i = 0; i < 40 && !runs.length; i++) await page.waitForTimeout(50);
    const first = runs.length === 1 && runs[0].text === 'Hesap makinesini aç' && runs[0].brain === 'claude-code';
    await page.reload();
    await page.waitForTimeout(400);
    return first && runs.length === 1 && calls.some(([u]) => u === '/api/setup/dismiss');
  });
  await check('connected: the chat window has no card', async () => page.isHidden('#setup'));
  await page.context().close();

  reset();
  page = await open({ url: '/', native: false });
  await check('no AI: the chat window reminds, and the card leads to the AI step', async () => {
    await page.locator('#setup .setup-action').waitFor();
    await shot(page, '8-window-card');
    await page.click('#setup .setup-action');
    await page.waitForURL(/setup\.html\?step=ai/);
    return await shown(page) === 'ai';
  });
  await check('in a plain browser the permissions step says where they are given', async () => { await page.click('#steps [data-step="permissions"] button'); return (await page.textContent('#permNote')).includes('menü › İzinler'); });
  await check('what is missing is listed at the end and leads back', async () => {
    state.chrome = false;
    await page.click('#steps [data-step="try"] button');
    await page.getByText('Google Chrome kurulu değil').waitFor();
    await shot(page, '9-almost');
    await cardOf(page, 'Yapay zekâ bağlı değil').getByRole('button', { name: 'Tamamla' }).click();
    return await shown(page) === 'ai';
  });
  await page.context().close();

  reset(); lang = 'en';
  page = await open({ dark: true, width: 560 });
  await next(page);
  await check('English, dark, narrow: no Turkish left, nothing sticks out sideways', async () => {
    await page.waitForFunction(() => document.querySelectorAll('#aiList .setup-card').length === 3);
    await shot(page, '10-en-dark-narrow');
    let ok = true;
    for (const s of ['ai', 'permissions', 'apps', 'try']) {
      await page.click(`#steps [data-step="${s}"] button`);
      if (s === 'permissions') await push(page, ROWS.map(r => ({ ...r, title: r.id, why: 'Why.' })));
      await page.waitForTimeout(150);
      const { text, wide } = await page.evaluate(() => ({ text: document.querySelector('.setup-step:not([hidden])').innerText, wide: document.documentElement.scrollWidth > innerWidth }));
      const words = text.replace(/Claude uygulaması|\S+ aboneliğinle\. Not\./g, '');
      if (wide || /[ğışĞİŞ]/.test(words)) { ok = false; console.log('   →', s, wide ? 'too wide' : words.match(/.*[ğışĞİŞ].*/)?.[0]); }
    }
    return ok;
  });
  await check('no errors in the pages', () => { if (errors.length) console.log(errors); return errors.length === 0; });
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${passed}/${total}`);
process.exit(passed === total ? 0 : 1);
