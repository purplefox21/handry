// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The one-line installer (site/handry/install.sh). The script runs against a local stand-in for the site
// (127.0.0.1, the only address it accepts besides the real one) with a small made-up "Handry.app" (a copy of
// /bin/echo, ad-hoc signed, no Team ID, so the expected Team ID is overridden: only possible together with the
// 127.0.0.1 base address) inside a disk image made with hdiutil in a temp folder, into a temp target folder with
// a temp HOME and TMPDIR. Covers: the good path (counted User-Agent, copied, signature, quarantine flag gone,
// mounted image detached, nothing left behind), a wrong hash, a wrong size, a wrong bundle id, a wrong Team ID,
// a broken signature, a different version inside than announced, macOS too old, a download address elsewhere, a
// refused base address, a cut-off script (nothing runs: no request, no file), an existing copy that survives
// every failure, a replaced copy (old one gone, nothing hidden left), a running app refused (a stand-in process;
// no request made), the same version already installed, Turkish lines, and that every other site is refused.
// Never touches /Applications, ~/Applications, the real Handry or the network beyond 127.0.0.1; HANDRY_NO_OPEN=1.
// Usage: node tests/install-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCRIPT = path.join(ROOT, 'site', 'handry', 'install.sh');
const scriptText = fs.readFileSync(SCRIPT, 'utf-8');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-install-'));
const tmpdir = path.join(work, 'tmp'); fs.mkdirSync(tmpdir);
const fakeHome = path.join(work, 'home'); fs.mkdirSync(fakeHome);
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf-8', ...opts });

// --- a made-up app in a disk image -------------------------------------------------------------------------------
function makeApp(dir, { bundle = 'studio.purpfox.foxie', version = '9.9.9', quarantine = true, marker = null } = {}) {
  const app = path.join(dir, 'Handry.app');
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(app, 'Contents', 'Resources'), { recursive: true });
  fs.copyFileSync('/bin/echo', path.join(app, 'Contents', 'MacOS', 'Handry'));
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundle}</string><key>CFBundleExecutable</key><string>Handry</string><key>CFBundleShortVersionString</key><string>${version}</string><key>CFBundleVersion</key><string>${version}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>
`);
  if (marker) fs.writeFileSync(path.join(app, 'Contents', 'Resources', 'marker.txt'), marker);
  const s = sh('codesign', ['--force', '--sign', '-', app]);
  if (s.status !== 0) throw new Error(`codesign: ${s.stderr}`);
  if (quarantine) sh('xattr', ['-w', 'com.apple.quarantine', '0083;5f5e1000;Safari;', app]);
  return app;
}
function makeDmg(name, opts = {}) {
  const stage = path.join(work, `stage-${name}`);
  fs.mkdirSync(stage, { recursive: true });
  const app = makeApp(stage, opts);
  if (opts.breakAfterSigning) fs.appendFileSync(path.join(app, 'Contents', 'Info.plist'), '<!-- changed after signing -->\n');
  const dmg = path.join(work, `${name}.dmg`);
  const r = sh('hdiutil', ['create', '-volname', 'Handry', '-srcfolder', stage, '-format', 'UDZO', '-ov', dmg]);
  if (r.status !== 0) throw new Error(`hdiutil: ${r.stderr}`);
  return dmg;
}
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const dmgs = {
  good: makeDmg('good', { version: '9.9.9' }),
  wrongBundle: makeDmg('wrong-bundle', { bundle: 'com.example.other', version: '9.9.9' }),
  broken: makeDmg('broken', { version: '9.9.9', breakAfterSigning: true }),
  mislabeled: makeDmg('mislabeled', { version: '9.9.8' })
};

// --- the stand-in site ---------------------------------------------------------------------------------------------
let site = {};
const requests = [];
const fake = http.createServer((req, res) => {
  requests.push({ url: req.url, ua: req.headers['user-agent'] || '' });
  if (req.url === '/latest.json') {
    const dmg = site.dmg ?? dmgs.good;
    const body = JSON.stringify({ version: '9.9.9', minMacOS: '13.5', size: fs.statSync(dmg).size, sha256: sha(dmg), url: '/download', date: '2026-12-21', notes: { tr: 'x', en: 'x' }, ...(site.info || {}) });
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(body);
  }
  if (req.url === '/download') {
    const dmg = site.serve ?? site.dmg ?? dmgs.good;
    res.writeHead(200, { 'content-type': 'application/x-apple-diskimage', 'content-length': fs.statSync(dmg).size });
    return fs.createReadStream(dmg).pipe(res);
  }
  res.writeHead(404); res.end();
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${fake.address().port}`;

// --- running the script --------------------------------------------------------------------------------------------
let n = 0;
function target() { const d = path.join(work, `target-${++n}`); fs.mkdirSync(d); return d; }
function runScript(dir, { env = {}, asPipe = false, text = scriptText, base = BASE } = {}) {
  requests.length = 0;
  const e = {
    PATH: process.env.PATH, HOME: fakeHome, TMPDIR: tmpdir, LANG: 'en_US.UTF-8',
    HANDRY_INSTALL_BASE: base, HANDRY_INSTALL_DIR: dir, HANDRY_INSTALL_TEAM: 'not set', HANDRY_INSTALL_LANG: 'en', HANDRY_INSTALL_PROCESS: 'handry-no-such-process', HANDRY_NO_OPEN: '1', HANDRY_QUIET: '1', ...env
  };
  // asynchronous: the stand-in site lives in this process and has to keep answering while the script runs
  return new Promise(resolve => {
    const child = spawn('/bin/sh', asPipe ? [] : [SCRIPT], { env: e, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 120000);
    child.on('close', status => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
    child.stdin.on('error', () => {});
    child.stdin.end(asPipe ? text : '');
  });
}
const infoOf = app => sh('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(app, 'Contents', 'Info.plist')]).stdout.trim();
const listing = dir => fs.readdirSync(dir);
const leftovers = () => fs.readdirSync(tmpdir).filter(f => f.startsWith('handry-install'));
const mounted = () => sh('hdiutil', ['info']).stdout.includes(tmpdir);
const out = r => `${r.stdout}${r.stderr}`;

let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false, note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack?.split('\n').slice(0, 2).join(' ') || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${note}` : ''}`);
}
const untouched = (dir, marker) => fs.existsSync(path.join(dir, 'Handry.app')) && fs.readFileSync(path.join(dir, 'Handry.app', 'Contents', 'Resources', 'marker.txt'), 'utf-8') === marker && infoOf(path.join(dir, 'Handry.app')) === '1.0.0' && listing(dir).length === 1;
const withOld = marker => { const d = target(); makeApp(d, { version: '1.0.0', quarantine: false, marker }); return d; };

await check('Yazım: sh -n ve dash -n temiz; son satır sadece main çağrısı; üst düzeyde main dışında komut yok', async () => {
  const a = sh('sh', ['-n', SCRIPT]), b = sh('dash', ['-n', SCRIPT]);
  const lines = scriptText.split('\n').filter(l => l && !l.startsWith('#'));
  const top = lines.filter(l => /^\S/.test(l) && !/^[a-z_]+\(\) \{/.test(l) && l !== '}');
  return { ok: a.status === 0 && b.status === 0 && scriptText.trimEnd().endsWith('\nmain "$@"') && top.length === 1 && top[0] === 'main "$@"' && scriptText.startsWith('#!/bin/sh\n// Handry'.replace('//', '#')), note: top.join(' | ') };
});
await check('İyi yol: kurulur, sürüm doğru, imza geçerli, karantina bayrağı yok, sayaç User-Agent\'ı, geride artık yok', async () => {
  const dir = target();
  const r = await runScript(dir);
  const app = path.join(dir, 'Handry.app');
  const dl = requests.find(q => q.url === '/download');
  const q = sh('xattr', ['-pr', 'com.apple.quarantine', app]);
  const rec = sh('xattr', ['-lr', app]).stdout;
  return { ok: r.status === 0 && infoOf(app) === '9.9.9' && sh('codesign', ['--verify', '--strict', '--deep', app]).status === 0 && !/com\.apple\.quarantine/.test(rec) && dl?.ua === 'handry-install/1' && requests[0].ua === 'handry-install/1'
      && listing(dir).join() === 'Handry.app' && leftovers().length === 0 && !mounted() && /Removed macOS's quarantine flag from this Handry only/.test(out(r)) && /Signature checked/.test(out(r)) && q.status !== 0, note: out(r).trim().split('\n').slice(-3).join(' / ') };
});
await check('Karantina bayrağı: paketin içindeki uygulamada vardı (elle konmuş), kurulu kopyada yok', async () => {
  // the flag really is inside the image (otherwise the check above would prove nothing)
  const mnt = path.join(work, 'peek'); fs.mkdirSync(mnt);
  const at = sh('hdiutil', ['attach', dmgs.good, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mnt]);
  const had = /com\.apple\.quarantine/.test(sh('xattr', ['-l', path.join(mnt, 'Handry.app')]).stdout);
  sh('hdiutil', ['detach', mnt, '-force']);
  const dir = target();
  const r = await runScript(dir);
  const gone = !/com\.apple\.quarantine/.test(sh('xattr', ['-lr', path.join(dir, 'Handry.app')]).stdout);
  return { ok: at.status === 0 && had && r.status === 0 && gone, note: `inside=${had} after=${!gone}` };
});
await check('Eski kopya varsa değişir: eski gider, yenisi gelir, gizli yedek ve hazırlık dosyası kalmaz', async () => {
  const dir = withOld('OLD');
  const r = await runScript(dir);
  const app = path.join(dir, 'Handry.app');
  return { ok: r.status === 0 && infoOf(app) === '9.9.9' && !fs.existsSync(path.join(app, 'Contents', 'Resources', 'marker.txt')) && listing(dir).join() === 'Handry.app', note: listing(dir).join() };
});
await check('Yanlış sağlama (sha256): hiçbir şey kurulmaz, eski kopya olduğu gibi kalır, geçici dosya ve bağlı disk yok', async () => {
  const dir = withOld('KEEP-1');
  site = { info: { sha256: 'b'.repeat(64) } };
  const r = await runScript(dir);
  site = {};
  return { ok: r.status !== 0 && /sha256 doesn't match/.test(out(r)) && untouched(dir, 'KEEP-1') && leftovers().length === 0 && !mounted(), note: out(r).trim().split('\n').pop() };
});
await check('Yanlış boyut (indirilen beklenenden küçük / büyük): kurulmaz, eski kalır', async () => {
  const a = withOld('KEEP-2');
  site = { info: { size: fs.statSync(dmgs.good).size + 10 } };
  const r1 = await runScript(a);
  site = { info: { size: fs.statSync(dmgs.good).size - 10 } };
  const b = withOld('KEEP-3');
  const r2 = await runScript(b);
  site = {};
  return { ok: r1.status !== 0 && r2.status !== 0 && untouched(a, 'KEEP-2') && untouched(b, 'KEEP-3') && leftovers().length === 0, note: `${out(r1).trim().split('\n').pop()} | ${out(r2).trim().split('\n').pop()}` };
});
await check('Yanlış paket kimliği (bundle id): kurulmaz, eski kalır', async () => {
  const dir = withOld('KEEP-4');
  site = { dmg: dmgs.wrongBundle };
  const r = await runScript(dir);
  site = {};
  return { ok: r.status !== 0 && /bundle id is "com\.example\.other"/.test(out(r)) && untouched(dir, 'KEEP-4') && leftovers().length === 0 && !mounted(), note: out(r).trim().split('\n').pop() };
});
await check('Yanlış ekip kimliği (Team ID): beklenenden başkasıysa kurulmaz, eski kalır', async () => {
  const dir = withOld('KEEP-5');
  const r = await runScript(dir, { env: { HANDRY_INSTALL_TEAM: 'ABCDE12345' } });
  return { ok: r.status !== 0 && /signed by team "not set", not the expected "ABCDE12345"/.test(out(r)) && untouched(dir, 'KEEP-5'), note: out(r).trim().split('\n').pop() };
});
await check('İmzadan sonra değişmiş uygulama (codesign --verify tutmaz): kurulmaz, eski kalır', async () => {
  const dir = withOld('KEEP-6');
  site = { dmg: dmgs.broken };
  const r = await runScript(dir);
  site = {};
  return { ok: r.status !== 0 && /signature doesn't verify/.test(out(r)) && untouched(dir, 'KEEP-6'), note: out(r).trim().split('\n').pop() };
});
await check('İçindeki sürüm duyurulandan farklıysa (eski paket sunulmuş gibi): kurulmaz, eski kalır', async () => {
  const dir = withOld('KEEP-7');
  site = { dmg: dmgs.mislabeled, info: { version: '9.9.9' } };
  const r = await runScript(dir);
  site = {};
  return { ok: r.status !== 0 && /inside is version "9\.9\.8"/.test(out(r)) && untouched(dir, 'KEEP-7'), note: out(r).trim().split('\n').pop() };
});
await check('Bu Mac\'in macOS\'u yetmiyorsa (minMacOS çok yüksek): paket hiç indirilmez', async () => {
  const dir = target();
  site = { info: { minMacOS: '99.0' } };
  const r = await runScript(dir);
  site = {};
  return { ok: r.status !== 0 && /needs macOS 99\.0 or later/.test(out(r)) && !requests.some(q => q.url === '/download') && listing(dir).length === 0, note: out(r).trim().split('\n').pop() };
});
await check('Sürüm bilgisi başka bir adrese işaret ediyorsa izlenmez; bozuk alanlar reddedilir', async () => {
  const dir = target();
  const got = [];
  for (const info of [{ url: 'https://evil.example/Handry.dmg' }, { sha256: 'zz' }, { version: 'abc' }, { size: 'x' }, { size: 5 }]) {
    site = { info };
    const r = await runScript(dir);
    got.push(r.status !== 0 && !requests.some(q => q.url === '/download'));
  }
  site = {};
  return { ok: got.every(Boolean) && listing(dir).length === 0, note: got.join(',') };
});
await check('Adres: gerçek site ya da 127.0.0.1 dışı reddedilir (başka site, 127.0.0.1.evil.com, https); hiçbir istek gitmez', async () => {
  const dir = target();
  const got = [];
  for (const base of ['http://example.com', 'http://127.0.0.1.evil.example', 'https://127.0.0.1:1', 'http://127.0.0.1:1/../x', 'http://localhost:1']) {
    const r = await runScript(dir, { base });
    got.push(r.status !== 0 && /only talks to/.test(out(r)) || /unexpected address/.test(out(r)));
  }
  return { ok: got.every(Boolean) && requests.length === 0 && listing(dir).length === 0, note: got.join(',') };
});
await check('Ekip kimliği kancası gerçek adreste işe yaramaz (HANDRY_INSTALL_TEAM yalnız 127.0.0.1 ile)', async () => {
  // with the real address the script would go to the network: only the part before it is looked at, with an address it refuses
  const from = scriptText.indexOf('HANDRY_PROTO=http'), to = scriptText.indexOf('*) die "this installer only talks');
  const hooks = (scriptText.match(/HANDRY_INSTALL_TEAM/g) || []).length;
  const inside = scriptText.slice(from, to);
  return { ok: from > 0 && to > from && /HANDRY_INSTALL_TEAM/.test(inside) && /HANDRY_INSTALL_PROCESS/.test(inside) && hooks === 3, note: `${hooks}` };
});
await check('Yarım kalan indirme: sonundan kesilmiş betik hiçbir şey çalıştırmaz (istek yok, dosya yok)', async () => {
  const dir = target();
  const lines = scriptText.split('\n');
  const cuts = [
    scriptText.slice(0, scriptText.lastIndexOf('main "$@"')),             // everything but the last line
    scriptText.slice(0, Math.floor(scriptText.length * 0.5)),             // in the middle
    scriptText.slice(0, Math.floor(scriptText.length * 0.9)),             // near the end, inside main
    scriptText.slice(0, scriptText.indexOf('main() {') + 12),             // right after main opens
    lines.slice(0, lines.length - 3).join('\n')                           // main's closing brace gone
  ];
  const got = [];
  for (const text of cuts) { const r = await runScript(dir, { asPipe: true, text }); got.push({ code: r.status, req: requests.length, files: listing(dir).length }); }
  return { ok: got.every(g => g.req === 0 && g.files === 0) && leftovers().length === 0, note: JSON.stringify(got) };
});
await check('Boruyla çalışır (curl | sh gibi, betik stdin\'den): iyi yol aynı sonucu verir', async () => {
  const dir = target();
  const r = await runScript(dir, { asPipe: true });
  return { ok: r.status === 0 && infoOf(path.join(dir, 'Handry.app')) === '9.9.9' && leftovers().length === 0 && !mounted(), note: out(r).trim().split('\n').pop() };
});
await check('Handry açıksa reddeder (yerine kapatmaz), hiçbir istek gitmez, eski kopya kalır', async () => {
  const dir = withOld('KEEP-8');
  const procName = `hdt${crypto.randomBytes(3).toString('hex')}`;
  const stand = path.join(work, procName);
  fs.copyFileSync('/bin/sleep', stand); fs.chmodSync(stand, 0o755);
  spawnSync('codesign', ['-f', '-s', '-', stand], { stdio: 'pipe' }); // macOS kills a bare copy of an Apple-signed program
  const child = spawn(stand, ['60'], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 300));
  const r = await runScript(dir, { env: { HANDRY_INSTALL_PROCESS: procName } });
  const alive = child.exitCode === null;
  child.kill();
  return { ok: r.status !== 0 && /Handry is running\. Quit it first/.test(out(r)) && /I did not quit it/.test(out(r)) && requests.length === 0 && alive && untouched(dir, 'KEEP-8'), note: out(r).trim().split('\n').pop() };
});
await check('Aynı sürüm zaten kuruluysa dokunmaz ("Nothing to do"), paket indirilmez; HANDRY_REINSTALL=1 ile yeniden kurar', async () => {
  const dir = target();
  makeApp(dir, { version: '9.9.9', quarantine: false, marker: 'SAME' });
  const r = await runScript(dir);
  const same = r.status === 0 && /Nothing to do/.test(out(r)) && !requests.some(q => q.url === '/download') && fs.existsSync(path.join(dir, 'Handry.app', 'Contents', 'Resources', 'marker.txt'));
  const r2 = await runScript(dir, { env: { HANDRY_REINSTALL: '1' } });
  const again = r2.status === 0 && !fs.existsSync(path.join(dir, 'Handry.app', 'Contents', 'Resources', 'marker.txt'));
  const newer = target();
  makeApp(newer, { version: '10.0.0', quarantine: false, marker: 'NEWER' });
  const r3 = await runScript(newer);
  return { ok: same && again && r3.status === 0 && fs.readFileSync(path.join(newer, 'Handry.app', 'Contents', 'Resources', 'marker.txt'), 'utf-8') === 'NEWER', note: out(r).trim().split('\n').pop() };
});
await check('Türkçe Mac\'te önemli satırlar Türkçe de yazılır; İngilizce Mac\'te yazılmaz', async () => {
  const a = await runScript(target(), { env: { HANDRY_INSTALL_LANG: 'tr' } });
  const b = await runScript(target(), { env: { HANDRY_INSTALL_LANG: 'en' } });
  return { ok: /Sağlama tutuyor/.test(out(a)) && /karantina işaretini/.test(out(a)) && !/Sağlama|karantina/.test(out(b)), note: out(a).trim().split('\n').slice(-2).join(' / ') };
});
await check('sudo ile (root) çalışmayı reddeder: betikte kontrol var', async () => ({ ok: /id -u\)" != 0 \]/.test(scriptText) && !/\bsudo\b\s+[a-z]/.test(scriptText.replace(/^#.*$/gm, '').replace(/"[^"]*sudo[^"]*"/g, '')), note: '' }));
await check('Temizlik: geçici klasör boş, bağlı disk yok, hedef klasörlerde gizli dosya yok', async () => {
  const stray = fs.readdirSync(work).filter(f => f.startsWith('target-')).flatMap(d => fs.readdirSync(path.join(work, d)).filter(f => f !== 'Handry.app'));
  return { ok: leftovers().length === 0 && !mounted() && stray.length === 0, note: stray.join(',') };
});

fake.close();
fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
