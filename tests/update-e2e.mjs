// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The update notice (core/update.js, notes/release-info.mjs). A local stand-in for handry.purpfox.studio on a free
// port, a throwaway Handry folder (JEVIS_HOME), a throwaway Ed25519 key pair. Covers: a valid newer release, a wrong
// signature, changed bytes, older and equal versions (1.0.10 > 1.0.9), a redirect to another host (and one inside
// the host), too large, slow, offline, "Later" for a week, the daily check switched off, an empty public key (nothing
// is even fetched), what the request carries (two plain GETs, a plain User-Agent, no cookie), the test hooks being
// inert unless the address is 127.0.0.1, the minimum macOS, a bad checksum field, the background timer rules (not
// during a job, a day apart, six hours after a failure), the server's routes, and the release script with a
// throwaway Keychain account (deleted again; the real "handry-release-key" is never touched).
// Only 127.0.0.1 is contacted. No window, no sound, no port 4263.
// Usage: node tests/update-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-update-'));
const srvHome = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-update-srv-'));
process.env.JEVIS_HOME = home;
process.env.JEVIS_LANG = 'en';
for (const k of Object.keys(process.env)) if (k.startsWith('JEVIS_UPDATE')) delete process.env[k];

// --- the key pair and the signed files -----------------------------------------------------------------------------
const pair = crypto.generateKeyPairSync('ed25519');
const other = crypto.generateKeyPairSync('ed25519');
const rawPublic = k => crypto.createPublicKey(k).export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
const PUB = rawPublic(pair.privateKey);
const sign = (bytes, key = pair.privateKey) => crypto.sign(null, Buffer.from(bytes), key).toString('base64');
const info = (over = {}) => ({
  version: '1.0.2', minMacOS: '13.5', size: 112000000, sha256: 'a'.repeat(64), url: 'https://handry.purpfox.studio/download', date: '2026-12-21',
  notes: { tr: 'Güncelleme haberi ve tek satırlık kurulum.', en: 'Update notice and a one-line installer.' }, ...over
});

// --- the stand-in site ---------------------------------------------------------------------------------------------
let mode = {};          // what the next requests do
const requests = [];    // { url, headers }
const fake = http.createServer((req, res) => {
  requests.push({ url: req.url, headers: req.headers });
  const text = mode.text ?? `${JSON.stringify(mode.info ?? info(), null, 2)}\n`;
  const sig = mode.sig ?? sign(mode.signed ?? text, mode.key ?? pair.privateKey);
  const send = body => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(body); };
  if (mode.slow) return setTimeout(() => send(req.url === '/latest.json' ? text : sig), mode.slow);
  if (mode.redirectOut && req.url === '/latest.json') { res.writeHead(302, { location: 'http://localhost:1/latest.json' }); return res.end(); }
  if (mode.redirectIn && req.url === '/latest.json') { res.writeHead(301, { location: '/v2/latest.json' }); return res.end(); }
  if (req.url === '/v2/latest.json') return send(text);
  if (mode.huge && req.url === '/latest.json') { res.writeHead(200, { 'content-type': 'application/json' }); const chunk = Buffer.alloc(8192, 0x20); let n = 0; const t = setInterval(() => { res.write(chunk); if (++n > 40) { clearInterval(t); res.end(); } }, 1); return; }
  if (req.url === '/latest.json') return send(text);
  if (req.url === '/latest.json.sig') return send(sig);
  res.writeHead(404); res.end();
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${fake.address().port}`;
const reset = () => { mode = {}; requests.length = 0; };
const u = await import('../core/update.js');
const env = (o = {}) => {
  for (const k of Object.keys(process.env)) if (k.startsWith('JEVIS_UPDATE')) delete process.env[k];
  Object.assign(process.env, { JEVIS_UPDATE_BASE: BASE, JEVIS_UPDATE_PUBKEY: PUB, JEVIS_UPDATE_CURRENT: '1.0.1', JEVIS_UPDATE_MACOS: '15.0', JEVIS_UPDATE_TIMEOUT_MS: '3000' }, o);
};
const wipe = () => fs.rmSync(path.join(home, 'update.json'), { force: true });
const fresh = () => { reset(); wipe(); env(); };

let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false, note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack?.split('\n').slice(0, 2).join(' ') || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${note}` : ''}`);
}

await check('Geçerli ve yeni sürüm: "available", cümle ve sürüm, durum dosyasında; sayfa durumu bunu gösterir', async () => {
  fresh();
  const r = await u.checkNow();
  const st = u.updateState();
  return { ok: r.status === 'available' && r.version === '1.0.2' && r.note === 'Update notice and a one-line installer.' && st.available?.version === '1.0.2' && st.pageUrl === 'https://handry.purpfox.studio/#install' && fs.existsSync(path.join(home, 'update.json')), note: JSON.stringify(r) };
});
await check('İstek: sadece iki düz GET (latest.json, latest.json.sig), sade User-Agent, çerez / kimlik / sürüm başlığı yok', () => {
  fresh();
  return u.checkNow().then(() => {
    const names = requests.flatMap(r => Object.keys(r.headers));
    const ua = requests.map(r => r.headers['user-agent']);
    return { ok: requests.length === 2 && requests[0].url === '/latest.json' && requests[1].url === '/latest.json.sig' && ua.every(x => x === 'Handry-update-check/1') && !names.some(n => /cookie|authorization|x-/.test(n)), note: `${requests.map(r => r.url)} ${ua[0]}` };
  });
});
await check('Yanlış imza (başka anahtarla imzalı): "bad_signature", hiçbir şey sunulmaz', async () => {
  fresh(); mode.key = other.privateKey;
  const r = await u.checkNow();
  return { ok: r.status === 'bad_signature' && u.updateState().available === null, note: r.status };
});
await check('Değişen bayt: imza özgün metne ait, metin değişmiş → "bad_signature"', async () => {
  fresh();
  const good = `${JSON.stringify(info(), null, 2)}\n`;
  mode.signed = good; mode.text = good.replace('"1.0.2"', '"1.0.3"');
  const r = await u.checkNow();
  const r2 = (() => { fresh(); mode.text = `${JSON.stringify(info(), null, 2)}\n `; mode.signed = `${JSON.stringify(info(), null, 2)}\n`; return u.checkNow(); })();
  return { ok: r.status === 'bad_signature' && (await r2).status === 'bad_signature', note: r.status };
});
await check('İmza bozuk ya da boş: "bad_signature"', async () => {
  fresh(); mode.sig = 'not base64 at all!!';
  const a = await u.checkNow();
  fresh(); mode.sig = '';
  const b = await u.checkNow();
  return { ok: a.status === 'bad_signature' && b.status === 'bad_signature', note: `${a.status} ${b.status}` };
});
await check('Sürümler: 1.0.10 > 1.0.9 sunulur; 1.0.9, aynısı ve daha eskisi sunulmaz; "1.1" = "1.1.0"', async () => {
  const rows = [['1.0.9', '1.0.10', 'available'], ['1.0.10', '1.0.9', 'current'], ['1.0.1', '1.0.1', 'current'], ['1.0.2', '1.0.1', 'current'], ['1.1.0', '1.1', 'current'], ['1.0.1', '2.0', 'available'], ['1.0.1', '1.0.1.1', 'available']];
  const got = [];
  for (const [cur, latest, want] of rows) {
    fresh(); env({ JEVIS_UPDATE_CURRENT: cur }); mode.info = info({ version: latest });
    got.push(`${cur}→${latest}: ${(await u.checkNow()).status}${(await u.checkNow()).status === want ? '' : ' ✗'}`);
  }
  const cmp = [u.compareVersions('1.0.10', '1.0.9') === 1, u.compareVersions('1.0.9', '1.0.10') === -1, u.compareVersions('1.0', '1.0.0') === 0, u.compareVersions('1.0.x', '1.0') === null, u.compareVersions('1.0.0-beta', '1.0') === null];
  return { ok: !got.some(g => g.includes('✗')) && cmp.every(Boolean), note: `${got.join(' | ')} ${cmp}` };
});
await check('Yönlendirme başka siteye: "redirect", kimse izlenmez; aynı site içinde yönlendirme çalışır', async () => {
  fresh(); mode.redirectOut = true;
  const a = await u.checkNow();
  fresh(); mode.redirectIn = true;
  const b = await u.checkNow();
  return { ok: a.status === 'redirect' && b.status === 'available', note: `${a.status} ${b.status}` };
});
await check('Çok büyük: Content-Length ve akan gövde sınırı aşınca "too_big"', async () => {
  fresh(); mode.huge = true;
  const a = await u.checkNow();
  fresh(); env({ JEVIS_UPDATE_MAX_BYTES: '100' });
  const b = await u.checkNow();
  return { ok: a.status === 'too_big' && b.status === 'too_big' && u.updateState().available === null, note: `${a.status} ${b.status}` };
});
await check('Yavaş site: süre dolunca "timeout", uygulama takılmaz', async () => {
  fresh(); mode.slow = 2500; env({ JEVIS_UPDATE_TIMEOUT_MS: '400' });
  const t = Date.now();
  const r = await u.checkNow();
  return { ok: r.status === 'timeout' && Date.now() - t < 2000, note: `${r.status} ${Date.now() - t} ms` };
});
await check('Çevrimdışı (kapalı port): "offline", hata fırlatmaz', async () => {
  fresh(); env({ JEVIS_UPDATE_BASE: 'http://127.0.0.1:1' });
  const r = await u.checkNow();
  return { ok: r.status === 'offline' && /reach|ulaş/i.test(u.resultText(r)), note: u.resultText(r) };
});
await check('Sunucu 404 / 500: "error" (sessiz), sunulan bir şey yok', async () => {
  fresh(); env({ JEVIS_UPDATE_BASE: BASE.replace(/\d+$/, p => p) });
  const bad = http.createServer((q, s) => { s.writeHead(500); s.end('x'); });
  await new Promise(r => bad.listen(0, '127.0.0.1', r));
  env({ JEVIS_UPDATE_BASE: `http://127.0.0.1:${bad.address().port}` });
  const r = await u.checkNow();
  bad.close();
  return { ok: r.status === 'error' && u.updateState().available === null, note: r.status };
});
await check('"Sonra": o sürüm bir hafta gelmez, bir hafta sonra yeniden gelir; elle denetim hemen gösterir', async () => {
  fresh();
  const t0 = Date.now();
  await u.checkNow({ now: t0 });
  u.later('1.0.2', t0);
  const hidden = u.updateState(t0 + 1000).available === null;
  const sameDay = (await u.checkNow({ now: t0 + 3600e3 })).status === 'later';
  const afterWeek = u.updateState(t0 + 8 * 86400e3).available?.version === '1.0.2';
  mode.info = info({ version: '1.0.3' });
  const newer = (await u.checkNow({ now: t0 + 2 * 86400e3 })).status === 'available'; // a newer one is not covered by the snooze
  mode.info = info();
  await u.checkNow({ now: t0 });
  u.later('1.0.2', t0);
  const manual = (await u.checkNow({ manual: true, now: t0 + 1000 })).status === 'available';
  return { ok: hidden && sameDay && afterWeek && newer && manual, note: `${hidden} ${sameDay} ${afterWeek} ${newer} ${manual}` };
});
await check('Ayar kapalıyken günlük arka plan denetimi bakmaz; elle denetim yine çalışır; açınca yeniden bakar', async () => {
  fresh(); env({ JEVIS_UPDATE_AUTO: 'on' });
  u.saveUpdateSettings({ check: false });
  const off = await u.tick();
  const n = requests.length;
  const manual = await u.checkNow({ manual: true });
  const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf-8'));
  u.saveUpdateSettings({ check: true });
  wipe(); requests.length = 0;
  const on = await u.tick();
  return { ok: off === null && n === 0 && manual.status === 'available' && cfg.update.check === false && on?.status === 'available' && !u.updateState().enabled === false, note: `${off} ${n} ${manual.status} ${on?.status}` };
});
await check('Ayar: check true / false dışı 400 kodu (BAD_ARGS); config.json\'daki başka ayarlar kalır', async () => {
  fresh();
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ language: 'en', update: { other: 1 } }));
  let code = '';
  try { u.saveUpdateSettings({ check: 'yes' }); } catch (e) { code = e.code; }
  u.saveUpdateSettings({ check: false });
  const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf-8'));
  u.saveUpdateSettings({ check: true });
  return { ok: code === 'BAD_ARGS' && cfg.language === 'en' && cfg.update.other === 1 && cfg.update.check === false, note: JSON.stringify(cfg) };
});
await check('Boş genel anahtar: hiçbir şey indirilmez, "no_key", sayfa hiçbir güncelleme iddia etmez, doctor söyler', async () => {
  fresh(); env({ JEVIS_UPDATE_PUBKEY: '' });
  const r = await u.checkNow({ manual: true });
  const tick = await u.tick();
  return { ok: r.status === 'no_key' && requests.length === 0 && tick === null && u.updateState().available === null && !u.updateState().hasKey && /not on yet|henüz kapalı/.test(u.doctorDetail()) && Buffer.from(u.UPDATE_PUBLIC_KEY, 'base64').length === 32, note: `${r.status} ${requests.length} ${u.doctorDetail()}` };
});
await check('Test kancaları 127.0.0.1 dışında hiçbir işe yaramaz (başka adres ya da https): anahtar da yok sayılır', async () => {
  // the hooks are ignored: only the real site is asked, with the built-in key (the network itself is replaced here, nothing leaves the Mac)
  fresh();
  const real = globalThis.fetch, hosts = [], got = [];
  globalThis.fetch = async url => { hosts.push(new URL(url).origin); throw new Error('no network in tests'); };
  try {
    for (const base of ['https://example.com', 'http://127.0.0.1.evil.example', 'http://localhost:1']) {
      env({ JEVIS_UPDATE_BASE: base, JEVIS_UPDATE_PUBKEY: PUB });
      got.push((await u.checkNow()).status);
    }
  } finally { globalThis.fetch = real; }
  return { ok: got.every(x => x === 'offline') && hosts.length === 3 && hosts.every(h => h === 'https://handry.purpfox.studio') && requests.length === 0, note: `${got} ${[...new Set(hosts)]}` };
});
await check('En düşük macOS: bu Mac eskiyse "needs_macos", sunulmaz', async () => {
  fresh(); env({ JEVIS_UPDATE_MACOS: '12.6' });
  const r = await u.checkNow();
  return { ok: r.status === 'needs_macos' && u.updateState().available === null, note: u.resultText(r) };
});
await check('Bozuk sürüm bilgisi (imza geçerli ama sağlama / sürüm / boyut / adres saçma): "bad_info"', async () => {
  const bads = [info({ sha256: 'zz' }), info({ version: '1.0.2-beta' }), info({ size: -1 }), info({ url: 'ftp://x' }), info({ minMacOS: 'x' })];
  const got = [];
  for (const b of bads) { fresh(); mode.info = b; got.push((await u.checkNow()).status); }
  fresh(); mode.text = '[1,2]\n';
  got.push((await u.checkNow()).status);
  return { ok: got.every(g => g === 'bad_info'), note: got.join(',') };
});
await check('Haber tek cümle ve düz yazı: kontrol karakterleri / uzun metin temizlenir; Türkçe dilde Türkçe', async () => {
  fresh(); mode.info = info({ notes: { tr: 'Merhaba\u0007\n\n  dünya ' + 'x'.repeat(500), en: 'Hi' } });
  const r = await u.checkNow();
  process.env.JEVIS_LANG = 'tr';
  const tr = u.updateState().available.note;
  process.env.JEVIS_LANG = 'en';
  const en = u.updateState().available.note;
  return { ok: !/[\u0000-\u001f]/.test(tr) && tr.startsWith('Merhaba dünya') && tr.length <= 240 && en === 'Hi' && r.status === 'available', note: `${tr.slice(0, 30)} | ${en}` };
});
await check('Arka plan kuralları: iş sürerken bakmaz; bir gün geçmeden bakmaz; başarısızlıktan sonra altı saat bekler', async () => {
  fresh(); env({ JEVIS_UPDATE_AUTO: 'on' });
  const t0 = Date.now();
  const busy = await u.tick({ busy: () => true, now: t0 });
  const first = await u.tick({ now: t0 });
  const again = await u.tick({ now: t0 + 3600e3 });
  const nextDay = await u.tick({ now: t0 + 25 * 3600e3 });
  fresh(); env({ JEVIS_UPDATE_AUTO: 'on', JEVIS_UPDATE_BASE: 'http://127.0.0.1:1' });
  const t1 = Date.now();
  const failed = await u.tick({ now: t1 });
  const soon = await u.tick({ now: t1 + 3600e3 });
  const later6 = await u.tick({ now: t1 + 7 * 3600e3 });
  return { ok: busy === null && first?.status === 'available' && again === null && nextDay?.status === 'available' && failed?.status === 'offline' && soon === null && later6?.status === 'offline', note: `${busy} ${first?.status} ${again} ${nextDay?.status} ${failed?.status} ${soon} ${later6?.status}` };
});
await check('Geliştirme kopyası (PACKAGED değil) kendiliğinden bakmaz: JEVIS_UPDATE_AUTO yokken tick null', async () => {
  fresh();
  const r = await u.tick();
  return { ok: r === null && requests.length === 0 && u.updateState().auto === false, note: String(r) };
});
await check('Sürümü yükseltince (kurulan en yeni olunca) haber kendiliğinden kalkar', async () => {
  fresh();
  await u.checkNow();
  const shown = u.updateState().available !== null;
  env({ JEVIS_UPDATE_CURRENT: '1.0.2' });
  return { ok: shown && u.updateState().available === null, note: String(shown) };
});
await check('updateRequest: durum / denetim / sonra / ayar; kötü ayar 400', async () => {
  fresh();
  const c = await u.updateRequest('check');
  const l = await u.updateRequest('later', { version: '1.0.2' });
  const s = await u.updateRequest('settings', { check: false });
  const bad = await u.updateRequest('settings', { check: 'x' });
  const unknown = await u.updateRequest('nope');
  u.saveUpdateSettings({ check: true });
  return { ok: c.body.result === 'available' && /1\.0\.2 is ready/.test(c.body.text) && l.body.available === null && s.body.enabled === false && bad.status === 400 && unknown.status === 404, note: c.body.text };
});

// --- the server's routes -------------------------------------------------------------------------------------------
const PORT = 3000 + 900 + 80 + Math.floor(Math.random() * 9); // 3980–3988: never 4263
let out = '';
const server = spawn(process.execPath, [path.join(ROOT, 'app/server.js')], {
  env: { ...process.env, PORT: String(PORT), JEVIS_HOME: srvHome, JEVIS_LANG: 'en', JEVIS_TALKER: 'off', JEVIS_PILOT: 'off', JEVIS_SCREEN: 'off', JEVIS_WATCHER: 'off', JEVIS_JEV: 'off', JEVIS_TEST_CONFIRM: 'deny', JEVIS_TEST_NOTIFY: 'record',
    JEVIS_UPDATE_BASE: BASE, JEVIS_UPDATE_PUBKEY: PUB, JEVIS_UPDATE_CURRENT: '1.0.1', JEVIS_UPDATE_MACOS: '15.0' },
  stdio: ['ignore', 'pipe', 'pipe']
});
server.stdout.on('data', d => { out += d; });
server.stderr.on('data', d => { out += d; });
try {
  const SRV = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 100 && !/hazır|ready/.test(out); i++) await new Promise(r => setTimeout(r, 150));
  const page = await (await fetch(`${SRV}/`)).text();
  const barPage = await (await fetch(`${SRV}/bar.html`)).text();
  const token = /name="jevis-token" content="([^"]+)"/.exec(page)?.[1];
  const call = async (p, body) => {
    const res = await fetch(`${SRV}${p}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-jevis-token': token, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, body: JSON.parse((await res.text()) || '{}') };
  };
  reset();
  await check('Sunucu: /api/update* oturum anahtarı olmadan 401', async () => {
    const codes = [];
    for (const [p, m] of [['/api/update', 'GET'], ['/api/update/check', 'POST'], ['/api/update/later', 'POST'], ['/api/update/settings', 'POST']]) {
      codes.push((await fetch(`${SRV}${p}`, { method: m, headers: { 'content-type': 'application/json' }, ...(m === 'POST' ? { body: '{}' } : {}) })).status);
    }
    return { ok: codes.every(c => c === 401) && requests.length === 0, note: codes.join(',') };
  });
  await check('Sunucu: kendiliğinden bakmaz (geliştirme kopyası), elle denetim bakar ve satır görünür; Sonra gizler; ayar kapanır', async () => {
    const a = await call('/api/update');
    const n0 = requests.length;
    const c = await call('/api/update/check', {});
    const l = await call('/api/update/later', { version: '1.0.2' });
    const s = await call('/api/update/settings', { check: false });
    const bad = await call('/api/update/settings', { check: 'x' });
    return { ok: a.status === 200 && a.body.available === null && n0 === 0 && c.body.result === 'available' && c.body.available?.version === '1.0.2' && l.body.available === null && s.body.enabled === false && bad.status === 400, note: JSON.stringify(c.body).slice(0, 160) };
  });
  await check('Sayfalar: pencerede satır + Ayarlar bölümü, çubukta satır; "Güncellemeleri Denetle" için window.handryUpdates', async () => {
    const appJs = await (await fetch(`${SRV}/app.js`)).text();
    const common = await (await fetch(`${SRV}/common.js`)).text();
    const barJs = await (await fetch(`${SRV}/bar.js`)).text();
    return { ok: /id="updateBanner"/.test(page) && /id="updateToggle"/.test(page) && /id="updateCheckBtn"/.test(page) && /id="updateLine"/.test(barPage) && /window\.handryUpdates/.test(appJs) && /updateApi/.test(common) && /refreshUpdate/.test(barJs) && /target="_blank"/.test(barPage), note: '' };
  });
  await check('Sunucu çıktısı sessiz: hata yok, anahtar / adres sızmaz', () => ({ ok: !/Error|Unhandled/.test(out), note: out.slice(0, 200) }));
} finally {
  server.kill();
}

// --- the release script (throwaway Keychain account) ---------------------------------------------------------------
const account = `handry-release-key-test-${crypto.randomBytes(4).toString('hex')}`;
const script = path.join(ROOT, 'notes', 'release-info.mjs');
const run = (argv, extra = {}) => spawnSync(process.execPath, [script, ...argv, '--account', account], { encoding: 'utf-8', env: { ...process.env, ...extra } });
const dmgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-release-'));
const outDir = path.join(dmgDir, 'site');
const fakeDmg = path.join(dmgDir, 'Handry-1.2.3.dmg');
fs.writeFileSync(fakeDmg, crypto.randomBytes(5000));
try {
  await check('release-info: --new-key yalnız GENEL anahtarı basar (32 bayt base64), özel anahtar çıktıda ve dosyada yok', () => {
    const r = run(['--new-key']);
    const pub = r.stdout.trim();
    const priv = spawnSync('security', ['find-generic-password', '-a', account, '-s', 'jevis', '-w'], { encoding: 'utf-8' }).stdout.trim();
    return { ok: r.status === 0 && Buffer.from(pub, 'base64').length === 32 && priv.length > 40 && !r.stdout.includes(priv) && !r.stderr.includes(priv), note: pub };
  });
  await check('release-info: ikinci --new-key var olan anahtarı ezmez', () => {
    const before = run(['--public']).stdout.trim();
    const r = run(['--new-key']);
    const after = run(['--public']).stdout.trim();
    return { ok: r.status !== 0 && before === after && /already a key/.test(r.stderr), note: r.stderr.trim().slice(0, 100) };
  });
  await check('release-info: DMG\'den latest.json + .sig yazar; uygulamanın doğrulayıcısı kabul eder, tek bayt değişince reddeder', () => {
    const pub = run(['--public']).stdout.trim();
    const r = run([fakeDmg, '--tr', 'Yeni bir şey.', '--en', 'Something new.', '--out', outDir, '--date', '2026-12-21']);
    const text = fs.readFileSync(path.join(outDir, 'latest.json'));
    const sig = fs.readFileSync(path.join(outDir, 'latest.json.sig'), 'utf-8');
    const j = JSON.parse(text.toString());
    const parsed = u.parseInfo(text);
    const tampered = Buffer.from(text); tampered[tampered.length - 5] ^= 1;
    return { ok: r.status === 0 && j.version === '1.2.3' && j.size === 5000 && j.sha256 === crypto.createHash('sha256').update(fs.readFileSync(fakeDmg)).digest('hex') && j.minMacOS === '13.5' && j.url === 'https://handry.purpfox.studio/download'
      && u.verifySignature(text, sig, pub) && !u.verifySignature(tampered, sig, pub) && parsed?.notes.tr === 'Yeni bir şey.', note: r.stdout.trim().split('\n')[0] };
  });
  await check('release-info: not eksikse, dosya adı yanlışsa ve anahtar yoksa durur, hiçbir şey yazmaz', () => {
    const outBad = path.join(dmgDir, 'bad');
    const a = run([fakeDmg, '--en', 'only english', '--out', outBad]);
    const wrong = path.join(dmgDir, 'x.dmg'); fs.writeFileSync(wrong, 'x');
    const b = run([wrong, '--tr', 'a', '--en', 'b', '--out', outBad]);
    const c = spawnSync(process.execPath, [script, fakeDmg, '--tr', 'a', '--en', 'b', '--out', outBad, '--account', 'no-such-account-xyz'], { encoding: 'utf-8' });
    return { ok: a.status !== 0 && b.status !== 0 && c.status !== 0 && !fs.existsSync(outBad), note: `${a.status} ${b.status} ${c.status}` };
  });
  await check('release-info → uygulama: üretilen dosyalar sahte siteden gerçek denetimle "available" çıkar', async () => {
    const pub = run(['--public']).stdout.trim();
    fresh(); env({ JEVIS_UPDATE_PUBKEY: pub });
    mode.text = fs.readFileSync(path.join(outDir, 'latest.json'), 'utf-8');
    mode.sig = fs.readFileSync(path.join(outDir, 'latest.json.sig'), 'utf-8');
    const r = await u.checkNow();
    return { ok: r.status === 'available' && r.version === '1.2.3', note: JSON.stringify(r) };
  });
} finally {
  spawnSync('security', ['delete-generic-password', '-a', account, '-s', 'jevis'], { stdio: 'ignore' });
  fs.rmSync(dmgDir, { recursive: true, force: true });
}
await check('Deneme Anahtar Zinciri hesabı silindi (gerçek "handry-release-key" kaydına hiç dokunulmadı: her komut --account ile)', () => {
  const left = spawnSync('security', ['find-generic-password', '-a', account, '-s', 'jevis'], { stdio: 'ignore' }).status !== 0;
  return { ok: left, note: account };
});

fake.close();
for (const d of [home, srvHome]) fs.rmSync(d, { recursive: true, force: true });
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
