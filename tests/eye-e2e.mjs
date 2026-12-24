// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// desktop_look, "göze sor" (S18; core/eye.js). Stand-ins only: a made-up desktop (window, visible list, frame), made-up
// eyes (a transport instead of the `claude` process), a throwaway Handry home; the "app server" is a small child node
// process that runs only the eye queue with a made-up eye. No real screen, no window, no model, no app server.
//   - the tool's result is text only (no image), the grid format line reaches the eye, the answer is cleaned;
//   - region: pixels of the last desktop_screenshot → fractions of the window for the frame;
//   - the queue: a request handed to the server-side eye (and the hand-off time with a made-up eye), the in-process eye
//     when no server is there (dead pid) or none takes the request within a second;
//   - at most 2 looks at a time; a slow eye gives a clear error text; password managers refused; nothing while a
//     confirmation dialog is open; usage rows who 'eye' with numbers only; JEVIS_EYE=off hides the tool;
//   - the watcher still works on the shared eye (core/watcher.js re-exports it).
// Usage: node tests/eye-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-eye-'));
Object.assign(process.env, { JEVIS_HOME: root, JEVIS_JEV: 'off', JEVIS_LANG: 'en', JEVIS_TALKER: 'off', JEVIS_SCREEN: 'off', JEVIS_NO_CHAT: '1' });
for (const k of ['JEVIS_EYE', 'JEVIS_EYE_MODEL', 'JEVIS_TOOLSET']) delete process.env[k];
fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ eye: { timeoutSec: 1 } }));

const E = await import('../core/eye.js');
const W = await import('../core/watcher.js');
const tools = await import('../core/tools.js');
const desktop = await import('../hands/desktop.js');
const usage = await import('../core/usage.js');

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
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 12).join('\n            ')}` : ''}`);
}
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

// ---------------------------------------------------------------------------------------------------------------
// Stand-ins

const seen = []; // what the made-up eyes were sent
const frames = []; // what the made-up desktop was asked for
const GAME = { windowId: 77, app: 'Oyun', pid: 4242, window: '2048', bounds: { X: 0, Y: 0, Width: 800, Height: 600 } };
const fakeDesktop = {
  appWindow: async a => (/keychain|anahtar/i.test(String(a)) ? { windowId: 5, pid: 9, app: 'Keychain Access', window: 'Giriş', bounds: GAME.bounds } : /yok/.test(String(a)) ? null : GAME),
  visible: async () => ({ windows: [{ pid: 1, app: 'Handry' }, { pid: 4242, app: 'Oyun' }] }),
  frame: async o => { frames.push(o); return { base64: Buffer.from('PICTURE').toString('base64'), mimeType: 'image/jpeg', width: 1000, height: 750 }; }
};
const eyeOf = (reply, { delayMs = 0, usage: u = null } = {}) => () => E.createEye({
  system: E.lookPrompt,
  transport: async ({ text, image }) => { seen.push({ text, image }); if (delayMs) await sleep(delayMs); return { text: typeof reply === 'function' ? reply(text) : reply, usage: u }; }
});
// (S20-G) the eye's answer comes marked as data; these checks read the answer's words
const { stripMarks } = await import('../guard/untrusted.js');
const textOf = r => stripMarks((r.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n'));
const deps = extra => ({ desktop: fakeDesktop, noServer: true, ...extra });

let server = null;
try {
  await check('Araç listede, temel set içinde; açıklama ve talimat "desktop_look" rehberini taşıyor', () => {
    const t = tools.TOOLS.find(x => x.name === 'desktop_look');
    return { ok: t?.group === 'basic' && /keeps pictures out of your context/.test(t.description) && /ask desktop_look a precise question and name the answer format/.test(tools.INSTRUCTIONS) && /In a board game take ONE screenshot first/.test(tools.INSTRUCTIONS), note: t?.group };
  });

  await check('Sonuç sadece yazı (resim yok); grid biçimi göze gidiyor; cevap temizleniyor', async () => {
    E.useLookDeps(deps({ makeEye: eyeOf('```\n2 . . 4\n. 8 . .\n. . 16 .\n2048 . . 2\n```') }));
    seen.length = 0; frames.length = 0;
    const r = await tools.callTool('desktop_look', { question: 'the 2048 board', format: 'grid 4x4' });
    const t = textOf(r);
    const sent = seen[0]?.text || '';
    return {
      ok: !r.isError && r.content.every(c => c.type === 'text') && /^2 \. \. 4\n\. 8 \. \.\n\. \. 16 \.\n2048 \. \. 2\n\(Oyun — "2048" · eye \d+\.\d s\)$/.test(t)
        && /Question: the 2048 board/.test(sent) && /grid 4x4: exactly 4 lines of 4 cells separated by single spaces, "\." for an empty cell/.test(sent)
        && seen[0]?.image?.base64 === Buffer.from('PICTURE').toString('base64') && frames[0]?.max === 1000 && frames[0]?.rect === null,
      note: `${t} | ${sent.replace(/\n/g, ' / ')} | ${JSON.stringify(frames[0])}`
    };
  });

  await check('Bölge: son ekran görüntüsünün pikselleri → pencerenin kesirleri (o pencere)', async () => {
    desktop.rememberShot({ at: Date.now(), app: 'Oyun', pid: 4242, windowId: 77, area: { x: 0, y: 0, w: 800, h: 600 }, image: { w: 1000, h: 750 } });
    E.useLookDeps(deps({ makeEye: eyeOf('Skor 1348') }));
    frames.length = 0; seen.length = 0;
    const r = await tools.callTool('desktop_look', { question: 'the score', region: { x: 100, y: 75, w: 500, h: 375 } });
    const rect = frames[0]?.rect;
    return { ok: !r.isError && JSON.stringify(rect) === JSON.stringify([0.1, 0.1, 0.5, 0.5]) && /only the chosen region/.test(seen[0]?.text || '') && /\(region\)/.test(textOf(r)), note: `${JSON.stringify(rect)} | ${textOf(r)}` };
  });

  await check('Şifre yöneticisi ve Anahtar Zinciri göze gösterilmez (adla da, pencerenin uygulamasıyla da)', async () => {
    E.useLookDeps(deps({ makeEye: eyeOf('x') }));
    frames.length = 0;
    const a = await tools.callTool('desktop_look', { question: 'what is there', app: '1Password 8' });
    const b = await tools.callTool('desktop_look', { question: 'what is there', app: 'Anahtar' });
    return { ok: a.isError && b.isError && /never shown to the eye/.test(textOf(a)) && /Keychain Access is never shown/.test(textOf(b)) && frames.length === 0, note: `${textOf(a)} | ${textOf(b)}` };
  });

  await check('Onay penceresi açıkken bakılmaz (pencere görüntüsü bile alınmaz)', async () => {
    E.useLookDeps(deps({ makeEye: eyeOf('x') }));
    frames.length = 0;
    fs.writeFileSync(path.join(root, 'confirming.json'), JSON.stringify({ pid: process.pid, until: Date.now() + 60000 }));
    const r = await tools.callTool('desktop_look', { question: 'the board' });
    fs.rmSync(path.join(root, 'confirming.json'), { force: true });
    return { ok: r.isError && /confirmation dialog is open/.test(textOf(r)) && frames.length === 0, note: textOf(r) };
  });

  await check('En çok 2 bakış aynı anda (üçüncüsü boş göz bekler, hepsi cevaplanır)', async () => {
    const pool = E.createLookPool({ makeEye: eyeOf(t => t.match(/Question: (.*)/)[1], { delayMs: 120 }) });
    const answers = await Promise.all([1, 2, 3, 4, 5].map(n => pool.ask({ text: `Question: q${n}`, image: null, timeoutMs: 2000 })));
    const ok = pool.maxInFlight === 2 && pool.eyes === 2 && answers.map(a => a.answer).join() === 'q1,q2,q3,q4,q5';
    pool.stop();
    return { ok, note: `max ${pool.maxInFlight}, ${answers.map(a => `${a.answer}:${a.ms}ms`).join(' ')}` };
  });

  await check('Geç kalan göz: açık hata yazısı (8 sn yerine bu testte 1 sn), göz değiştirilir', async () => {
    let made = 0;
    E.useLookDeps(deps({ makeEye: () => { made++; return E.createEye({ system: 'x', transport: () => new Promise(() => {}) }); } }));
    const t0 = Date.now();
    const r = await tools.callTool('desktop_look', { question: 'the board' });
    const ms = Date.now() - t0;
    return { ok: r.isError && /The eye did not answer within 1 s; take desktop_screenshot yourself or ask again/.test(textOf(r)) && ms >= 950 && ms < 2500, note: `${ms} ms · ${textOf(r)} · eyes made ${made}` };
  });

  await check('Kullanım: bakış who "eye" satırı, sadece sayılar (sorudaki kelimeler yok)', async () => {
    E.useLookDeps(deps({ makeEye: eyeOf('Berat 2', { usage: { input: 1100, output: 6, cacheRead: 0, cacheWrite: 0 } }) }));
    await tools.callTool('desktop_look', { question: 'gizlikelime skorunu oku' });
    await usage.flushUsage();
    await sleep(50);
    const dir = path.join(root, 'usage');
    const lines = fs.existsSync(dir) ? fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').filter(Boolean)) : [];
    const rows = lines.map(l => JSON.parse(l)).filter(l => l.who === 'eye');
    return { ok: rows.length >= 1 && rows.at(-1).in === 1100 && Object.keys(rows.at(-1)).every(k => usage.LINE_KEYS.includes(k)) && !/gizlikelime|Berat/.test(lines.join('\n')), note: lines.join(' | ').slice(0, 300) };
  });

  // -------------------------------------------------------------------------------------------------------------
  // The queue: a made-up "app server" (only the eye queue) in a child process

  await check('Sunucu yok (servis dosyası ölü pid): hemen kendi süreçteki göz', async () => {
    fs.writeFileSync(E.SERVICE_FILE(), JSON.stringify({ pid: 999999, at: Date.now() }));
    E.useLookDeps({ desktop: fakeDesktop, makeEye: eyeOf('LOCAL') });
    const t0 = Date.now();
    const r = await E.look({ question: 'q' });
    fs.rmSync(E.SERVICE_FILE(), { force: true });
    return { ok: r.where === 'local' && r.answer === 'LOCAL' && Date.now() - t0 < 500, note: `${r.where} ${Date.now() - t0} ms` };
  });

  await check('Sunucu var ama isteği almıyor: 1 sn sonra geri çekilir, kendi göz cevaplar; kuyrukta bir şey kalmaz', async () => {
    fs.mkdirSync(E.QUEUE_DIR(), { recursive: true });
    fs.writeFileSync(E.SERVICE_FILE(), JSON.stringify({ pid: process.pid, at: Date.now() }));
    E.useLookDeps({ desktop: fakeDesktop, makeEye: eyeOf('LOCAL') });
    const t0 = Date.now();
    const r = await E.look({ question: 'q' });
    const ms = Date.now() - t0;
    fs.rmSync(E.SERVICE_FILE(), { force: true });
    const left = fs.readdirSync(E.QUEUE_DIR());
    return { ok: r.where === 'local' && ms >= 950 && ms < 2000 && !left.length, note: `${r.where} ${ms} ms, left ${left.join(',')}` };
  });

  const child = `
    const E = await import(${JSON.stringify(path.join(ROOT, 'core', 'eye.js'))});
    const pool = E.createLookPool({ makeEye: () => E.createEye({ system: 'x', transport: async ({ text }) => { await new Promise(r => setTimeout(r, 20)); return { text: 'SERVER ' + (text.match(/Question: (.*)/) || [])[1] }; } }) });
    E.serveEyeQueue(pool);
    process.stdout.write('ready\\n');
    setInterval(() => {}, 1e6);`;
  server = spawn(process.execPath, ['--input-type=module', '-e', child], { env: { ...process.env }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { server.stdout.once('data', res); server.once('exit', c => rej(new Error(`server exited ${c}`))); setTimeout(() => rej(new Error('no ready')), 5000); });

  await check('Sunucudaki göz: istek kuyrukla gidip gelir (araçtan, sadece yazı); el değiştirme süresi', async () => {
    E.useLookDeps({ desktop: fakeDesktop, makeEye: eyeOf('LOCAL') });
    const r0 = await tools.callTool('desktop_look', { question: 'first' });
    const hand = [];
    const total = [];
    for (let i = 0; i < 20; i++) {
      const r = await E.look({ question: `q${i}` });
      if (r.where !== 'server' || r.answer !== `SERVER q${i}`) return { ok: false, note: JSON.stringify(r) };
      hand.push(r.handoffMs);
      total.push(r.ms);
    }
    const left = fs.readdirSync(E.QUEUE_DIR());
    return {
      ok: /^SERVER first\n/.test(textOf(r0)) && r0.content.every(c => c.type === 'text') && median(hand) < 100 && !left.length,
      note: `hand-off median ${median(hand)} ms (min ${Math.min(...hand)}, max ${Math.max(...hand)}); look total median ${median(total)} ms with a 20 ms made-up eye; left ${left.length}`
    };
  });

  await check('Sunucu kapanınca: servis dosyası gider, bakış kendi süreçteki göze düşer', async () => {
    server.kill('SIGTERM');
    await new Promise(r => server.once('exit', r));
    server = null;
    E.useLookDeps({ desktop: fakeDesktop, makeEye: eyeOf('LOCAL') });
    const r = await E.look({ question: 'q' });
    return { ok: r.where === 'local' && r.answer === 'LOCAL', note: r.where };
  });

  await check('JEVIS_EYE=off: araç listede yok (MCP sunucusu), çağrılırsa "kapalı" der; talimatta rehber yok', async () => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    const list = async extra => {
      const client = new Client({ name: 'handry-eye-test', version: '1.0.0' });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'mcp', 'server.js')], env: { ...process.env, JEVIS_TOOLSET: 'pilot', ...extra }, stderr: 'ignore' }));
      const names = (await client.listTools()).tools.map(t => t.name);
      await client.close();
      return names;
    };
    const on = await list({});
    const off = await list({ JEVIS_EYE: 'off' });
    process.env.JEVIS_EYE = 'off';
    const r = await tools.callTool('desktop_look', { question: 'q' });
    const offInstr = await import(`../core/tools.js?off=${Date.now()}`).then(m => m.INSTRUCTIONS);
    delete process.env.JEVIS_EYE;
    return { ok: on.includes('desktop_look') && !off.includes('desktop_look') && off.includes('desktop_screenshot') && r.isError && /The eye is turned off/.test(textOf(r)) && !/desktop_look/.test(offInstr), note: `on ${on.length}, off ${off.length}` };
  });

  await check('İzleyici ortak gözle çalışıyor (aynı argümanlar; kendi istemi; dönüşüm; kullanım "eye")', async () => {
    const sent = [];
    const eye = W.createEye({ transport: async ({ text }) => { sent.push(text); return { text: 'SEE: x\nNONE' }; } });
    const r = await eye.look({ text: 'Neye bak: skor', image: { base64: 'QUJD' } });
    const args = W.eyeArgs({ model: 'claude-haiku-4-5', system: 'S' });
    return { ok: r.text === 'SEE: x\nNONE' && W.eyeArgs === E.eyeArgs && W.lookContent === E.lookContent && args.includes('--no-session-persistence') && /You are the eye of/.test(W.eyePrompt()) && W.settings().model === 'claude-haiku-4-5' && sent[0] === 'Neye bak: skor', note: r.text };
  });

  await check('Cevap temizleme: grid dışı satırlar ve "unclear:" olduğu gibi', () => {
    const a = E.cleanAnswer('grid:\n2  .  . 4\n\n. . . .', 'grid 2x4');
    const b = E.cleanAnswer('unclear: the board is covered', 'grid 4x4');
    const c = E.lookQuestion({ question: 'whose turn', format: 'one word: white or black' });
    return { ok: a === '2 . . 4\n. . . .' && b === 'unclear: the board is covered' && /Answer format: one word: white or black/.test(c), note: `${JSON.stringify(a)} | ${c}` };
  });
} finally {
  try { server?.kill('SIGTERM'); } catch {}
  E.useLookDeps(null);
  console.log(`\n${passed}/${total} geçti`);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  process.exit(passed === total ? 0 : 1);
}
