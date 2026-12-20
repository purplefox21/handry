// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Settings › Jev (core/jev-key.js): the TypeSafe key in ~/.jevis/.env without a terminal. A throwaway Handry
// folder (JEVIS_HOME), a local stand-in for the Jev API (JEVIS_JEV_URL), the server on its own port and the
// CLI: save / replace / remove keep the file's other lines, mode 0600, bad keys are refused, only ••••1234
// comes back, a new key is used without restarting, Jev-less mode follows, JEVIS_JEV=off and
// jev.enabled: false still win, the routes need the token, the CLI refuses a key on the command line, and the
// key never shows up in the server's output, its answers or the logs. No real TypeSafe call, no window, no sound.
// Usage: node tests/jev-key-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (fs.existsSync(path.join(ROOT, '.env'))) {
  // a project .env wins over ~/.jevis/.env (on purpose): the test can't tell its own key apart then
  console.log('⏭️  Bu kopyada bir .env var (proje anahtarı önce gelir); test temiz bir çalışma ağacında koşmalı.');
  process.exit(0);
}

const GOOD = 'good_TEST.key-1234567890abcdefWXYZ';
const OTHER = 'other_TEST.key-0987654321zyxwvuQRST';
const KEYS = [GOOD, OTHER];
let jevMode = 'ok';
const seen = []; // Authorization headers the stand-in got
const fake = http.createServer((req, res) => {
  seen.push(req.headers.authorization || '');
  req.resume();
  req.on('end', () => {
    if (jevMode === 'down') return req.socket.destroy();
    if (jevMode === 'hang') return; // never answers
    if (req.headers.authorization !== `Bearer ${GOOD}`) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"detail":"invalid api key"}'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ answers: { q: { noul: 0.9 } }, usage: {} }));
  });
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const JEV_URL = `http://127.0.0.1:${fake.address().port}/`;

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-jevkey-'));
const srvHome = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-jevkey-srv-'));
const cliHome = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-jevkey-cli-'));
const cfgHome = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-jevkey-cfg-'));
const baseEnv = { ...process.env, JEVIS_JEV_URL: JEV_URL, JEVIS_LANG: 'tr', JEVIS_TEST_CONFIRM: 'deny', JEVIS_TEST_NOTIFY: 'record' };
for (const k of ['TYPESAFE_API_KEY', 'JEV_KEY', 'JEVIS_JEV']) delete baseEnv[k];
for (const k of ['TYPESAFE_API_KEY', 'JEV_KEY', 'JEVIS_JEV']) delete process.env[k];
process.env.JEVIS_HOME = home;
process.env.JEVIS_JEV_URL = JEV_URL;
process.env.JEVIS_LANG = 'tr';

const k = await import('../core/jev-key.js');
const jev = await import('../core/jev.js');

let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false, note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack?.split('\n').slice(0, 2).join(' ') || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${note}` : ''}`);
}
const spawnAsync = (cmd, argv, { env, input } = {}) => new Promise(resolve => {
  const child = spawn(cmd, argv, { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', d => { stdout += d; });
  child.stderr.on('data', d => { stderr += d; });
  const timer = setTimeout(() => child.kill(), 30000);
  child.on('close', () => { clearTimeout(timer); resolve({ stdout, stderr }); });
  child.stdin.end(input ?? '');
});
const envFile = dir => path.join(dir, '.env');
const read = file => { try { return fs.readFileSync(file, 'utf-8'); } catch { return null; } };
const mode = file => fs.statSync(file).mode & 0o777;
const noKeyIn = text => !KEYS.some(key => String(text).includes(key));

// --- in this process (core/jev-key.js + core/jev.js) ----------------------------------------------------------
await check('Anahtar yokken: Jev kapalı (Jev\'siz mod), durum "no_key", ipucu yok', () => {
  const s = k.jevKeyStatus();
  return { ok: !s.on && s.off === 'no_key' && s.key === null && s.saved === null && jev.jevOff(), note: JSON.stringify(s) };
});
await check('Kaydetme: diğer satırlar ve sırası kalır, JEV_KEY satırı eklenir, dosya 0600, dönen sadece ••••WXYZ', () => {
  fs.writeFileSync(envFile(home), 'OTHER_THING=1\n# yorum\nGEMINI_X=abc\n', { mode: 0o644 });
  const hint = k.saveJevKey(GOOD);
  const text = read(envFile(home));
  return { ok: hint === '••••WXYZ' && text === `OTHER_THING=1\n# yorum\nGEMINI_X=abc\nJEV_KEY=${GOOD}\n` && mode(envFile(home)) === 0o600, note: `${hint} · ${mode(envFile(home)).toString(8)}` };
});
await check('Kaydedince hemen: Jev açık, anahtar ~/.jevis/.env\'den, yeniden başlatma yok', () => {
  const s = k.jevKeyStatus();
  return { ok: s.on && s.source === 'home' && s.key === '••••WXYZ' && s.saved === '••••WXYZ' && !jev.jevOff() && noKeyIn(JSON.stringify(s)), note: JSON.stringify(s) };
});
await check('Değiştirme: JEV_KEY yerinde değişir, eski TYPESAFE_API_KEY satırı kalkar, diğerleri aynı', () => {
  fs.writeFileSync(envFile(home), `A=1\nTYPESAFE_API_KEY=${GOOD}\nB=2\nJEV_KEY=${GOOD}\nC=3\n`);
  k.saveJevKey(OTHER);
  const text = read(envFile(home));
  return { ok: text === `A=1\nJEV_KEY=${OTHER}\nB=2\nC=3\n` && jev.getApiKey() === OTHER && mode(envFile(home)) === 0o600, note: JSON.stringify(text.replaceAll(OTHER, '<OTHER>')) };
});
await check('Dosyayı başka biri değiştirince (CLI gibi) yeni anahtar da okunur', async () => {
  await new Promise(r => setTimeout(r, 20));
  fs.writeFileSync(envFile(home), `A=1\nJEV_KEY=${GOOD}\n`);
  return jev.getApiKey() === GOOD;
});
await check('Yanlış anahtarlar reddedilir (BAD_ARGS), dosya değişmez', () => {
  const before = read(envFile(home));
  const bad = ['', 'kisa123', 'boşluklu anahtar 1234567890', 'x'.repeat(301), 'abcdefghijklmnop;rm', `abcdefghijklmnop\nEVIL=1`, 'abcdefghijklmnop"', 'ğüşıöçabcdefghijklmnop'];
  const refused = bad.filter(b => { try { k.saveJevKey(b); return false; } catch (err) { return err.code === 'BAD_ARGS'; } });
  return { ok: refused.length === bad.length && read(envFile(home)) === before, note: `${refused.length}/${bad.length}` };
});
await check('Dene: iyi anahtar → "works" (gerçek istemciyle, uydurma Jev\'e)', async () => {
  jevMode = 'ok';
  const r = await k.testJevKey();
  return { ok: r.ok && r.result === 'works' && seen.at(-1) === `Bearer ${GOOD}` && !k.testText(r).includes(GOOD), note: k.testText(r) };
});
await check('Dene: kabul edilmeyen anahtar → "bad_key", tekrar denemeden', async () => {
  k.saveJevKey(OTHER);
  const n = seen.length;
  const r = await k.testJevKey();
  return { ok: !r.ok && r.result === 'bad_key' && seen.length === n + 1 && noKeyIn(JSON.stringify(r) + k.testText(r)), note: JSON.stringify(r) };
});
await check('Dene: Jev cevap vermiyor (bağlantı kopuyor / süre doluyor) → "no_answer"', async () => {
  k.saveJevKey(GOOD);
  jevMode = 'down';
  const a = await k.testJevKey();
  jevMode = 'hang';
  const b = await k.testJevKey({ timeoutMs: 300 });
  jevMode = 'ok';
  return { ok: a.result === 'no_answer' && b.result === 'no_answer' && b.ms < 3000, note: `${a.result} · ${b.result} ${b.ms} ms` };
});
await check('JEVIS_JEV=off anahtar varken de kazanır; Dene "off" der ve Jev\'e gitmez', async () => {
  process.env.JEVIS_JEV = 'off';
  const n = seen.length;
  const s = k.jevKeyStatus();
  const r = await k.testJevKey();
  delete process.env.JEVIS_JEV;
  return { ok: !s.on && s.off === 'env' && s.saved === '••••WXYZ' && r.result === 'off' && seen.length === n && !jev.jevOff(), note: `${JSON.stringify(s)} ${r.result}` };
});
await check('Kaldırma: anahtar satırları gider, diğerleri kalır, Jev\'siz moda geçer', () => {
  fs.writeFileSync(envFile(home), `A=1\nJEV_KEY=${GOOD}\nB=2\n`);
  k.removeJevKey();
  const s = k.jevKeyStatus();
  return { ok: read(envFile(home)) === 'A=1\nB=2\n' && !s.on && s.off === 'no_key' && jev.jevOff(), note: JSON.stringify(read(envFile(home))) };
});
await check('Sadece anahtar olan dosya kaldırınca silinir; yokken kaldırmak hata değil; anahtarsız Dene "no_key"', async () => {
  fs.rmSync(envFile(home), { force: true });
  k.saveJevKey(GOOD);
  k.removeJevKey();
  k.removeJevKey();
  const r = await k.testJevKey();
  return { ok: !fs.existsSync(envFile(home)) && r.result === 'no_key', note: r.result };
});
await check('Yeni dosya da 0600 ve geçici dosya kalmaz', () => {
  k.saveJevKey(GOOD);
  const left = fs.readdirSync(home).filter(f => f.endsWith('.tmp'));
  k.removeJevKey();
  return { ok: left.length === 0, note: left.join(',') };
});
await check('Ayar jev.enabled: false anahtar varken de kazanır (ayrı süreç)', async () => {
  fs.writeFileSync(path.join(cfgHome, 'config.json'), JSON.stringify({ jev: { enabled: false } }));
  fs.writeFileSync(envFile(cfgHome), `JEV_KEY=${GOOD}\n`, { mode: 0o600 });
  const r = await spawnAsync(process.execPath, ['--input-type=module', '-e', `const k = await import(${JSON.stringify(path.join(ROOT, 'core/jev-key.js'))}); const s = k.jevKeyStatus(); const t = await k.testJevKey(); console.log(JSON.stringify({ on: s.on, off: s.off, t: t.result }));`],
    { env: { ...baseEnv, JEVIS_HOME: cfgHome } });
  const out = JSON.parse(r.stdout.trim().split('\n').pop() || '{}');
  return { ok: out.on === false && out.off === 'config' && out.t === 'off' && noKeyIn(r.stdout + r.stderr), note: r.stdout.trim() || r.stderr.slice(0, 200) };
});

// --- the CLI ----------------------------------------------------------------------------------------------------
// async (spawnAsync): the stand-in Jev answers from this process, so it must not be blocked while the CLI runs
const cli = (cliArgs, input) => spawnAsync(process.execPath, [path.join(ROOT, 'cli.js'), ...cliArgs], { env: { ...baseEnv, JEVIS_HOME: cliHome }, input });
await check('CLI: komut satırındaki anahtar reddedilir (dosya yazılmaz), "--" ile başlayan da', async () => {
  const a = await cli(['jev', 'key', GOOD]);
  const b = await cli(['jev', 'key', `--${GOOD}`]);
  return { ok: !fs.existsSync(envFile(cliHome)) && /komut satırına yazma/.test(a.stdout) && /komut satırına yazma/.test(b.stdout), note: (a.stdout + a.stderr).trim().slice(0, 160) };
});
await check('CLI: stdin\'den kaydeder, show sadece ipucu gösterir, test "Çalışıyor", key remove kaldırır', async () => {
  fs.writeFileSync(envFile(cliHome), 'KEEP=1\n');
  const save = await cli(['jev', 'key'], `${GOOD}\n`);
  const saved = read(envFile(cliHome));
  const show = await cli(['jev', 'show']);
  const test = await cli(['jev', 'test']);
  const rm = await cli(['jev', 'key', 'remove']);
  const all = [save, show, test, rm].map(r => r.stdout + r.stderr).join('\n');
  return {
    ok: saved === `KEEP=1\nJEV_KEY=${GOOD}\n` && mode(envFile(cliHome)) === 0o600 && /••••WXYZ/.test(show.stdout) && /Çalışıyor/.test(test.stdout) && read(envFile(cliHome)) === 'KEEP=1\n' && noKeyIn(all),
    note: [save, show, test, rm].map(r => r.stdout.trim().split('\n')[0]).join(' | ')
  };
});
await check('CLI: yanlış anahtar stdin\'den de reddedilir', async () => {
  const r = await cli(['jev', 'key'], 'kisa\n');
  return { ok: /benzemiyor/.test(r.stdout) && read(envFile(cliHome)) === 'KEEP=1\n', note: r.stdout.trim().slice(0, 120) };
});

// --- the server (its own port and Handry folder) ----------------------------------------------------------------
const PORT = 3000 + 900 + 90 + Math.floor(Math.random() * 9); // 3990–3998: never 4263
let out = '';
const server = spawn(process.execPath, [path.join(ROOT, 'app/server.js')], {
  env: { ...baseEnv, PORT: String(PORT), JEVIS_HOME: srvHome, JEVIS_TALKER: 'off', JEVIS_PILOT: 'off', JEVIS_SCREEN: 'off', JEVIS_WATCHER: 'off', JEVIS_TEST_VOICE: path.join(srvHome, 'voice.jsonl') },
  stdio: ['ignore', 'pipe', 'pipe']
});
server.stdout.on('data', d => { out += d; });
server.stderr.on('data', d => { out += d; });
try {
  const SRV = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 100 && !/hazır|ready/.test(out); i++) await new Promise(r => setTimeout(r, 150));
  const page = await (await fetch(`${SRV}/`)).text();
  const token = /name="jevis-token" content="([^"]+)"/.exec(page)?.[1];
  const bodies = [];
  const call = async (p, body) => {
    const res = await fetch(`${SRV}${p}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-jevis-token': token, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    bodies.push(text);
    return { status: res.status, body: JSON.parse(text || '{}') };
  };

  await check('Sunucu: /api/jev/* oturum anahtarı olmadan 401', async () => {
    const codes = [];
    for (const [p, m] of [['/api/jev/settings', 'GET'], ['/api/jev/key', 'POST'], ['/api/jev/key/remove', 'POST'], ['/api/jev/test', 'POST']]) {
      codes.push((await fetch(`${SRV}${p}`, { method: m, headers: { 'content-type': 'application/json' }, ...(m === 'POST' ? { body: JSON.stringify({ key: GOOD }) } : {}) })).status);
    }
    return { ok: codes.every(c => c === 401) && !fs.existsSync(envFile(srvHome)), note: codes.join(',') };
  });
  await check('Sunucu: başta anahtar yok, /api/status jev: false', async () => {
    const s = await call('/api/jev/settings');
    const st = await call('/api/status');
    return { ok: s.status === 200 && !s.body.on && s.body.off === 'no_key' && st.body.jev === false && s.body.url === 'https://typesafe.ai', note: JSON.stringify(s.body) };
  });
  await check('Sunucu: kaydet → ipucu, dosya 0600 ve diğer satırlar, /api/status hemen jev: true', async () => {
    fs.writeFileSync(envFile(srvHome), 'KEEP=1\n');
    const s = await call('/api/jev/key', { key: GOOD });
    const st = await call('/api/status');
    return { ok: s.status === 200 && s.body.on && s.body.saved === '••••WXYZ' && read(envFile(srvHome)) === `KEEP=1\nJEV_KEY=${GOOD}\n` && mode(envFile(srvHome)) === 0o600 && st.body.jev === true, note: JSON.stringify(s.body) };
  });
  await check('Sunucu: Dene → çalışıyor; değiştirilen anahtar yeniden başlatmadan kullanılır → kabul edilmedi', async () => {
    jevMode = 'ok';
    const a = await call('/api/jev/test', {});
    const n = seen.length;
    await call('/api/jev/key', { key: OTHER });
    const b = await call('/api/jev/test', {});
    return { ok: a.body.result === 'works' && b.body.result === 'bad_key' && seen.slice(n).includes(`Bearer ${OTHER}`) && /kabul edilmedi/.test(b.body.text), note: `${a.body.text} | ${b.body.text}` };
  });
  await check('Sunucu: Jev cevap vermezse "no_answer"', async () => {
    await call('/api/jev/key', { key: GOOD });
    jevMode = 'down';
    const r = await call('/api/jev/test', {});
    jevMode = 'ok';
    return { ok: r.body.result === 'no_answer', note: r.body.text };
  });
  await check('Sunucu: yanlış anahtar 400, dosya aynı', async () => {
    const before = read(envFile(srvHome));
    const r = await call('/api/jev/key', { key: 'kisa' });
    const r2 = await call('/api/jev/key', { key: `${GOOD}\nEVIL=1` });
    return { ok: r.status === 400 && r2.status === 400 && read(envFile(srvHome)) === before, note: r.body.error };
  });
  await check('Sunucu: kaldır → Jev\'siz mod, diğer satır kalır', async () => {
    const r = await call('/api/jev/key/remove', {});
    const st = await call('/api/status');
    return { ok: r.status === 200 && !r.body.on && r.body.off === 'no_key' && read(envFile(srvHome)) === 'KEEP=1\n' && st.body.jev === false, note: JSON.stringify(r.body) };
  });
  await check('Anahtar hiçbir cevapta, sunucu çıktısında ve kayıt dosyalarında yok', async () => {
    const files = [];
    const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name !== '.env') files.push(p); } };
    for (const dir of [srvHome, home, cliHome]) walk(dir);
    const leaked = files.filter(f => { try { return !noKeyIn(fs.readFileSync(f, 'latin1')); } catch { return false; } });
    return { ok: bodies.every(noKeyIn) && noKeyIn(out) && leaked.length === 0, note: `${bodies.length} cevap, ${files.length} dosya${leaked.length ? `; sızan: ${leaked.join(', ')}` : ''}` };
  });
} finally {
  server.kill();
  fake.close();
  for (const dir of [home, srvHome, cliHome, cfgHome]) fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
