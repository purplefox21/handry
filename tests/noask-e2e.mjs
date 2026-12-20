// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Sormadan yap" (no-ask) mode (guard/no-ask.js): off by default (a risky action asks); on only while
// ~/.jevis/no-ask.json says so AND the app that wrote it (its pid) lives; then no risk judgment at all (no Jev
// risk question: counted on a local stand-in for the Jev API), no card, no phone, the action runs and the log
// says "sormadan yap modu". Money (confirm.noAskKeepsMoney) and the login-code consent still ask; with the real
// Handry folder the pid must be Handry.app itself (checked with an injected ps). The file tools' "ask first" questions
// are skipped while forbidden places are still refused. Nothing (tool, route, config, env) can turn it on.
// Throwaway Handry home and folder (~/Library/Caches/jevis-noask-*); the dialogs are answered by the test
// (JEVIS_TEST_CONFIRM=deny): nothing shows on the screen, no Keychain, no browser, no app, no Trash.
// Usage: node tests/noask-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A stand-in for the Jev API: counts the calls and the risk questions in them.
let hits = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    const q = JSON.parse(body || '{}').questions || {};
    hits.push(Object.keys(q));
    const answers = {};
    for (const k of Object.keys(q)) answers[k] = k === 'risk' ? { noul: 0.95 } : { choice: 'x0', confidence: 0.99, probabilities: { x0: 0.99 } };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ answers, usage: {} }));
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));

const root = fs.mkdtempSync(path.join(os.homedir(), 'Library', 'Caches', 'jevis-noask-'));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-noask-home-'));
const asked = path.join(home, 'asked.log');
Object.assign(process.env, {
  JEVIS_HOME: home, JEVIS_FILES_TEST_ROOT: root, JEVIS_TEST_CONFIRM: 'deny', JEVIS_TEST_CONFIRM_LOG: asked,
  JEVIS_RUN_ID: 'mcp-test', JEVIS_CALLER: 'Test · sormadan yap', JEVIS_LANG: 'tr',
  JEVIS_JEV: 'on', JEVIS_JEV_URL: `http://127.0.0.1:${server.address().port}/`, JEV_KEY: 'test'
});
const noAskMod = await import('../guard/no-ask.js');
const { noAsk, clearNoAsk, resetNoAskCache, moneyWord, isOn, isHandryApp } = noAskMod;
const { needsConfirm, confirmAction } = await import('../guard/confirm.js');
const jev = await import('../core/jev.js');
const { callTool, TOOLS } = await import('../core/tools.js');
const { resetConfig } = await import('../core/config.js');

const FILE = path.join(home, 'no-ask.json');
const setMode = pid => { fs.writeFileSync(FILE, JSON.stringify({ on: true, pid, at: Date.now() })); resetNoAskCache(); };
const off = () => { clearNoAsk(); };
const questions = () => { try { return fs.readFileSync(asked, 'utf-8').trim().split('\n').filter(Boolean).length; } catch { return 0; } };
const logLines = () => { try { const dir = path.join(home, 'logs'); return fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf-8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))); } catch { return []; } };
const call = async (name, args) => { const r = await callTool(name, args); return { error: Boolean(r.isError), text: r.content.map(c => c.text).join('\n') }; };
const at = (...p) => path.join(root, ...p);
const gitProject = name => { fs.mkdirSync(at(name, '.git'), { recursive: true }); fs.writeFileSync(at(name, 'README.md'), 'x'); };
const deadPid = () => spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf-8' }).stdout.trim() * 1;

let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false, note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 4).join('\n            ')}` : ''}`);
}

try {
  await check('Varsayılan (dosya yok): mod kapalı, riskli düğme soruluyor, Jev\'e risk sorusu gidiyor', async () => {
    off(); hits = [];
    const v = needsConfirm({ name: 'Gönder' }, null);
    const before = questions();
    const ok = await confirmAction('Handry şunu yapmak istiyor:\n\n"Gönder" öğesine tıklamak\n\nİzin veriyor musun?');
    const risk = await jev.isRisky('Click or press: Delete project');
    return { ok: !noAsk() && v.ask && ok === false && questions() === before + 1 && risk.p === 0.95 && hits.length === 1, note: `ask=${v.ask}, card=${questions() - before}, jev=${hits.length}` };
  });

  await check('Açık ve uygulama yaşıyor: risk hiç değerlendirilmiyor, kart yok, iş yapılıyor; Jev\'e risk sorusu yok', async () => {
    setMode(process.pid); hits = [];
    const v = needsConfirm({ name: 'Gönder' }, 0.99);
    const before = questions();
    const ok = await confirmAction('Handry şunu yapmak istiyor:\n\n"Projeyi sil" öğesine basmak\n\nİzin veriyor musun?');
    const risk = await jev.isRisky('Press Enter in "Yorum" (this may submit a form)');
    const pick = await jev.pickElement('Click or press: Gönder', ['[button] Gönder', '[button] İptal'], {}, { withRisk: true });
    const riskAsked = hits.some(q => q.includes('risk'));
    return { ok: noAsk() && !v.ask && ok === true && questions() === before && risk.p === null && hits.length === 1 && !riskAsked && pick.risk === null && pick.index === 0,
      note: `ask=${v.ask}, card=${questions() - before}, Jev çağrısı=${hits.length} (sorular: ${hits.map(h => h.join('+')).join(', ')})` };
  });

  await check('Ölü pid ile (uygulama kapandı): mod kapalı, soruluyor', async () => {
    const pid = deadPid();
    setMode(pid);
    const v = needsConfirm({ name: 'Gönder' }, null);
    const before = questions();
    const ok = await confirmAction('Handry şunu yapmak istiyor:\n\ntest\n\nİzin veriyor musun?');
    return { ok: pid > 0 && !noAsk() && v.ask && ok === false && questions() === before + 1, note: `pid ${pid}` };
  });

  await check('"on" yoksa ya da pid yanlışsa kapalı (on:false, pid 1, pid yok, bozuk dosya)', async () => {
    const tries = [{ on: false, pid: process.pid }, { on: true, pid: 1 }, { on: true }, { on: 'true', pid: process.pid }, 'bozuk{'];
    const res = tries.map(t => { fs.writeFileSync(FILE, typeof t === 'string' ? t : JSON.stringify(t)); resetNoAskCache(); return noAsk(); });
    return { ok: res.every(x => x === false), note: res.join(',') };
  });

  await check('clearNoAsk: dosya siliniyor, yeniden soruluyor', async () => {
    setMode(process.pid);
    const was = noAsk();
    clearNoAsk();
    const before = questions();
    const ok = await confirmAction('Handry şunu yapmak istiyor:\n\ntest\n\nİzin veriyor musun?');
    return { ok: was && !fs.existsSync(FILE) && !noAsk() && ok === false && questions() === before + 1 };
  });

  await check('Önbellek: ~500 ms içinde dosya okunmadan aynı cevap; 1000 soru mikrosaniyeler', async () => {
    setMode(process.pid);
    noAsk();
    fs.rmSync(FILE);
    const cached = noAsk(); // still on: within the cache window
    const t = process.hrtime.bigint();
    for (let i = 0; i < 1000; i++) noAsk();
    const us = Number(process.hrtime.bigint() - t) / 1000 / 1000;
    resetNoAskCache();
    return { ok: cached === true && noAsk() === false && us < 20, note: `soru başına ${us.toFixed(3)} µs` };
  });

  await check('Para: sormadan yap modunda da soruluyor (Satın al, Pay now, Siparişi tamamla, Abone ol); "ödev" para değil', async () => {
    setMode(process.pid);
    const names = ['Satın al', 'Pay now', 'Siparişi tamamla', 'Abone ol', 'Checkout', 'Ödeme yap', 'Place order', 'Buy'];
    const verdicts = names.map(n => needsConfirm({ name: n }, null));
    const before = questions();
    const ok = await confirmAction('Handry şunu yapmak istiyor:\n\n"Satın al" öğesine tıklamak\n\nİzin veriyor musun?', { keep: true });
    const notMoney = ['Ödevi kaydet', 'PayPal ile giriş', 'Kaydet', 'Gönder', 'Sil'].map(n => needsConfirm({ name: n }, null).ask);
    return { ok: verdicts.every(v => v.ask && v.money && v.hard) && ok === false && questions() === before + 1 && notMoney.every(a => a === false) && moneyWord('ödev') === null,
      note: verdicts.map((v, i) => `${names[i]}:${v.ask ? 'sor' : '-'}`).join(' ') };
  });

  await check('confirm.noAskKeepsMoney: false → para da sorulmuyor (sahibin kararı)', async () => {
    setMode(process.pid);
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ confirm: { noAskKeepsMoney: false } }));
    resetConfig();
    const v = needsConfirm({ name: 'Satın al' }, null);
    fs.rmSync(path.join(home, 'config.json'));
    resetConfig();
    const back = needsConfirm({ name: 'Satın al' }, null);
    return { ok: !v.ask && back.ask && back.money };
  });

  await check('Gerçek Handry klasöründe pid Handry uygulamasının kendisi olmalı (ps bir kez, pid başına)', async () => {
    fs.writeFileSync(FILE, JSON.stringify({ on: true, pid: process.pid, at: Date.now() }));
    let looks = 0;
    const fake = exe => () => { looks++; return exe; };
    const app = fake('/Applications/Handry.app/Contents/MacOS/Handry');
    const node = fake(process.execPath);
    const old = fake('/Applications/JEVIS.app/Contents/MacOS/JEVIS');
    const r = {
      app: isOn({ home, strict: true, commOf: app }),
      again: isOn({ home, strict: true, commOf: app }), // cached: ps not run again
      node: isOn({ home, strict: true, commOf: node }),
      oldName: isOn({ home, strict: true, commOf: old }),
      unreadable: isOn({ home, strict: true, commOf: () => '' }),
      testHome: isOn({ home, commOf: node }) // a test's own folder: any live pid
    };
    clearNoAsk();
    const names = [isHandryApp('/Users/x/Applications/Handry.app/Contents/MacOS/Handry'), isHandryApp('/tmp/Handry'), isHandryApp('/Applications/Foxie.app/Contents/MacOS/Foxie')];
    return { ok: r.app && r.again && !r.node && !r.oldName && !r.unreadable && r.testHome && looks === 3 && names.join() === 'true,false,false',
      note: `${JSON.stringify(r)} ps=${looks}` };
  });

  await check('verification_code\'un izin sorusu sormadan yap modunda da soruluyor ("hayır" = okunmaz)', async () => {
    setMode(process.pid);
    const before = questions();
    const r = await call('verification_code', { source: 'sms' });
    return { ok: r.error && questions() === before + 1 && /izin vermedi/.test(r.text), note: r.text.slice(0, 80) };
  });

  await check('Dosya araçları, varsayılan: git projesini taşımak önce soruyor ("hayır" = hiçbir şey olmaz)', async () => {
    off();
    gitProject('Proje1');
    fs.mkdirSync(at('Yeni Yer'));
    const before = questions();
    const r = await call('files_move', { from: at('Proje1'), to: at('Yeni Yer') });
    return { ok: r.error && /izin vermedi/.test(r.text) && questions() === before + 1 && fs.existsSync(at('Proje1')), note: r.text };
  });

  await check('Dosya araçları, sormadan yap: soru yok, taşınıyor; kayıtta "sormadan yap modu"', async () => {
    setMode(process.pid);
    const before = questions();
    const r = await call('files_move', { from: at('Proje1'), to: at('Yeni Yer') });
    const line = logLines().filter(e => e.tool === 'files_move').pop();
    const u = await call('files_undo', {});
    return { ok: !r.error && questions() === before && /sormadan yap modu/.test(line?.summary || '') && !u.error && fs.existsSync(at('Proje1')),
      note: line?.summary?.slice(0, 120) };
  });

  await check('Sormadan yapılmayan iş kayıtta öyle görünmüyor (soru gerekmeyen taşıma)', async () => {
    setMode(process.pid);
    fs.writeFileSync(at('a.txt'), 'x');
    const r = await call('files_move', { from: at('a.txt'), to: at('b.txt') });
    const line = logLines().filter(e => e.tool === 'files_move').pop();
    await call('files_undo', {});
    return { ok: !r.error && !/sormadan yap modu/.test(line?.summary || ''), note: line?.summary?.slice(0, 80) };
  });

  await check('Sormadan yap modunda da yasak yerler reddediliyor (ana klasör, Library, gizli)', async () => {
    setMode(process.pid);
    const before = questions();
    const a = await call('files_trash', { paths: '~/Desktop' });
    const b = await call('files_move', { from: '~/Library/Preferences', to: at('Yeni Yer') });
    const c = await call('files_move', { from: '~/.ssh', to: at('Yeni Yer') });
    return { ok: a.error && b.error && c.error && /ana klasör/.test(a.text) && /Library/.test(b.text) && questions() === before && fs.existsSync(path.join(os.homedir(), 'Desktop')),
      note: [a.text, b.text, c.text].map(t => t.split('\n')[0].slice(0, 60)).join(' | ') };
  });

  await check('Hiçbir araç, rota, ayar ya da ortam değişkeni modu açmıyor', async () => {
    const toolNames = TOOLS.map(t => t.name);
    const badTool = toolNames.filter(n => /no.?ask|sormadan|ask.?mode|confirm/i.test(n));
    // Only guard/no-ask.js knows the file, and it only reads and deletes it (the app's menu writes it).
    const offenders = [];
    const walk = dir => {
      for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, f.name);
        if (f.isDirectory()) { if (!['node_modules', '.git', 'macos', 'dist', 'bin'].includes(f.name)) walk(p); continue; }
        if (!/\.(m?js|json)$/.test(f.name) || p.includes(`${path.sep}tests${path.sep}`)) continue;
        const s = fs.readFileSync(p, 'utf-8');
        if (/no-ask\.json/.test(s) && p !== path.join(ROOT, 'guard', 'no-ask.js')) offenders.push(path.relative(ROOT, p));
      }
    };
    walk(ROOT);
    const mod = fs.readFileSync(path.join(ROOT, 'guard', 'no-ask.js'), 'utf-8');
    const writes = /writeFile|appendFile|process\.env/.test(mod);
    const exportsOn = Object.keys(noAskMod).filter(k => /^(set|enable|turnOn|start)/i.test(k));
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'handry.config.json'), 'utf-8'));
    const cfgKeys = JSON.stringify(cfg).match(/"[^"]*no-?ask[^"]*"\s*:/gi) || [];
    return { ok: !badTool.length && !offenders.length && !writes && !exportsOn.length && cfgKeys.every(k => /noAskKeepsMoney/.test(k)),
      note: `araçlar: ${badTool.join(',') || '-'}; dosyayı bilen: ${offenders.join(',') || '-'}; yazma: ${writes}; ayarlar: ${cfgKeys.join(',')}` };
  });
} finally {
  clearNoAsk();
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} kontrol geçti`);
process.exit(passed === total ? 0 : 1);
