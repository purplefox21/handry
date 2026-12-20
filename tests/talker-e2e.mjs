// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The talker and the worker (core/talk.js, core/talker.js, voice/speaker.js) with stand-ins: a made-up
// talker model that streams its replies, a made-up worker, made-up utterances, a voice that only records
// what it would say. No microphone, no speakers, no real apps, no Beam, no model calls, throwaway Handry home.
//   not meant for Handry → nothing; chat → answered without the worker, said sentence by sentence;
//   a command → the fast path (its own judgment wins the race); work → a sentence at once, the worker
//   in the background, its result said; questions while it works; "dur" / speaking over Handry;
//   replacing and adding to the job; a yes while a confirmation dialog is open; the worker's question
//   and its answer; Handry hearing itself; the talker down; timings.
// Also: the reply parser, sentence cutting, the talker's `claude` arguments, the fast path reusing a
// judgment, the real runner and chat with a stand-in brain, and the warm voice helper (into a file).
// Voice mode's line in the app (app/macos/VoiceMode.swift, run as `Handry --test-voice-talk`: no window,
// no microphone) against a server of its own, its output fed into the bar page as the app does.
// node tests/talker-e2e.mjs --live: two very short real talker turns (Haiku) to measure latency.
// Usage: node tests/talker-e2e.mjs [--live]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JEVIS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-talker-'));
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_TALKER = 'on'; // (whatever handry.config.json says)
delete process.env.JEVIS_NO_CHAT;
const LIVE = process.argv.includes('--live');

const { createTalk, echoCheck, talksOver } = await import('../core/talk.js');
const { createTalker, replyParser, cliArgs } = await import('../core/talker.js');
const { createSpeaker, cut, helperEngine } = await import('../voice/speaker.js');
const { tryFast } = await import('../core/router.js');
const { runCommand } = await import('../core/runner.js');
const chats = await import('../core/chats.js');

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
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 6).join('\n            ')}` : ''}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Stand-ins

/** A talker model: replies picked by the test, streamed in small pieces (first piece after `first` ms). */
function fakeModel() {
  const m = { calls: [], replies: [], first: 40, fail: null };
  m.transport = async (message, { onDelta }) => {
    m.calls.push(message);
    if (m.fail) throw new Error(m.fail);
    const reply = typeof m.replies[0] === 'function' ? m.replies.shift()(message) : m.replies.shift() ?? 'IGNORE';
    const started = Date.now();
    await sleep(m.first);
    const firstMs = Date.now() - started;
    for (let i = 0; i < reply.length; i += 4) { onDelta(reply.slice(i, i + 4)); await sleep(3); }
    return { firstMs, ms: Date.now() - started };
  };
  return m;
}

/** A voice that only writes down what it would say, and when. */
function fakeVoice() {
  const v = { said: [], stops: 0 };
  v.engine = ({ onStart, onDone }) => ({
    speak(id, text) {
      v.said.push({ text, at: Date.now() });
      setTimeout(() => onStart(id), 5);
      v.timer = setTimeout(() => onDone(id), 60);
    },
    stop() { v.stops++; clearTimeout(v.timer); }
  });
  return v;
}

/** The worker: each job is scripted by the test (default: a short job that answers "Bitti."). */
function fakeWorker() {
  const w = { jobs: [], script: [], busy: false };
  w.startJob = args => {
    if (w.busy) return null;
    const plan = w.script.shift() || { ms: 40, answer: 'Bitti.' };
    const job = { ...args, aborted: false };
    w.jobs.push(job);
    let abort;
    const done = new Promise(resolve => {
      let t = 0;
      if (args.fast && plan.fast) {
        setTimeout(() => { args.onEvent({ type: 'route', route: plan.route || 'volume', confidence: 90 }); resolve({ type: 'done', text: plan.answer, fast: true }); }, plan.ms ?? 20);
        abort = () => {};
        return;
      }
      setTimeout(() => args.onEvent({ type: 'route', route: 'needs_brain' }), 5);
      for (const step of plan.steps || []) {
        t += step.after || 30;
        setTimeout(() => { if (!job.aborted) { args.onEvent({ type: 'tool', name: step.name, args: step.args || {} }); args.onEvent({ type: 'tool_result', name: step.name, text: 'ok' }); } }, t);
      }
      const end = setTimeout(() => resolve({ type: 'done', text: plan.answer, brain: 'claude-code' }), plan.ms ?? t + 40);
      abort = () => { job.aborted = true; clearTimeout(end); setTimeout(() => resolve({ type: 'done', text: 'Durduruldu.', stopped: true }), 10); };
    });
    return { done, abort: () => abort() };
  };
  return w;
}

function rig({ guess = null, side = null, dialog = false, talkerOn = true } = {}) {
  const model = fakeModel();
  const voice = fakeVoice();
  const worker = fakeWorker();
  const records = [];
  const state = { dialog };
  const speaker = createSpeaker({ engine: voice.engine });
  const talker = talkerOn ? createTalker({ transport: model.transport }) : null;
  const talk = createTalk({
    talker,
    speaker,
    startJob: worker.startJob,
    sideFast: side,
    guessFast: guess,
    context: async () => ({ screen: 'Safari — "Haberler"' }),
    record: r => records.push(r),
    dialogOpen: () => state.dialog
  });
  const events = [];
  const say = (text, extra = {}) => talk.handle({ text, source: 'voice', ...extra }, ev => events.push(ev));
  const type = (text, extra = {}) => talk.handle({ text, source: 'bar', ...extra }, ev => events.push(ev));
  return { model, voice, worker, records, state, speaker, talker, talk, events, say, type };
}
const spoken = r => r.voice.said.map(s => s.text).join(' | ');
/** Runs fn with voice.confirmations: true (the old talkative way: acknowledgements and every result said). */
async function talkative(fn) {
  const { resetConfig } = await import('../core/config.js');
  const file = path.join(process.env.JEVIS_HOME, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ voice: { confirmations: true } }));
  resetConfig();
  try { return await fn(); } finally { fs.rmSync(file, { force: true }); resetConfig(); }
}
const waitFor = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await sleep(10); } return false; };

/** The bar in a headless Chrome against its own server: what the user sees when typing and in voice mode. */
async function barChecks() {
  const { spawn, spawnSync } = await import('node:child_process');
  const { APP_PATH } = await import('../app/macos/build.js');
  const { APP } = await import('../core/brand.js');
  const appBin = path.join(APP_PATH, 'Contents', 'MacOS', APP.name);
  const { chromium } = await import('playwright-core');
  const PORT = 3941;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-talker-ui-'));
  // (a short conversation window: the voice-mode phrase for someone else below is cold, not "in conversation" after
  // the typed checks; in conversation an ignored phrase now shows a sign, S16)
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ phone: { commands: false }, voice: { mode: { conversationSeconds: 0.05 } } }));
  const voiceLog = path.join(home, 'voice.jsonl');
  const env = {
    ...process.env, PORT: String(PORT), JEVIS_HOME: home, JEVIS_JEV: 'off', JEVIS_LANG: 'tr', JEVIS_TEST_VOICE: voiceLog, JEVIS_TEST_CONFIRM: 'deny',
    JEVIS_TALKER_SCRIPT: JSON.stringify([
      ['merhaba|nasılsın', 'SAY: Selam! İyiyim, sen nasılsın?'],
      ['raporu hazırla', 'WORK: Tamam, raporu hazırlıyorum.\nTASK: Raporu hazırla.'],
      ['ne durumda', 'SAY: Hâlâ raporun üstündeyim.']
    ]),
    JEVIS_TEST_BRAIN: JSON.stringify({ ms: 1500, steps: ['browser_open', 'browser_read'], answer: 'Rapor hazır.' })
  };
  delete env.JEVIS_NO_CHAT;
  const server = spawn(process.execPath, [new URL('../app/server.js', import.meta.url).pathname], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(r => server.stdout.once('data', r));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await (await browser.newContext()).newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // the app's side of the bar: what the page asks of it is written down
    await page.addInitScript(() => { window.__native = []; window.webkit = { messageHandlers: { bar: { postMessage: m => window.__native.push(m) } } }; });
    await page.goto(`http://127.0.0.1:${PORT}/bar.html`);
    await page.waitForFunction(() => typeof window.jevisBar === 'object');
    await sleep(300);
    const text = sel => page.$eval(sel, e => (e.hidden || e.closest('[hidden]') ? '' : e.textContent.trim()));
    const spokenLines = () => { try { return fs.readFileSync(voiceLog, 'utf-8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).text); } catch { return []; } };

    await check('Çubuk: yazılan sohbet hemen cevap olarak görünüyor ("Konuşan model"), sesli söylenmiyor', async () => {
      const t0 = Date.now();
      await page.fill('#input', 'merhaba');
      await page.press('#input', 'Enter');
      await page.waitForFunction(() => /Selam!/.test(document.getElementById('answer').textContent), null, { timeout: 5000 });
      const ms = Date.now() - t0;
      await page.waitForFunction(() => !document.getElementById('foot').hidden, null, { timeout: 5000 });
      const foot = await text('#foot');
      return { ok: /Konuşan model/.test(foot) && !spokenLines().length, note: `${ms} ms · ${foot}` };
    });

    await check('Çubuk: iş — konuşanın cümlesi hemen üstte, adımlar ve sonuç altta; iş sürerken yazılan soru cevaplanıyor', async () => {
      await page.fill('#input', 'raporu hazırla');
      await page.press('#input', 'Enter');
      await page.waitForFunction(() => /raporu hazırlıyorum/.test(document.getElementById('talkLine').textContent), null, { timeout: 5000 });
      await page.waitForFunction(() => document.querySelectorAll('#steps li').length >= 1, null, { timeout: 5000 });
      await page.fill('#input', 'ne durumda');
      await page.press('#input', 'Enter');
      await page.waitForFunction(() => /raporun üstündeyim/.test(document.getElementById('talkLine').textContent), null, { timeout: 5000 });
      const midSteps = await page.$$eval('#steps li', els => els.length);
      await page.waitForFunction(() => /Rapor hazır/.test(document.getElementById('answer').textContent), null, { timeout: 8000 });
      const foot = await text('#foot');
      return { ok: midSteps >= 1 && /Bitti/.test(foot) && /Sohbet/.test(foot), note: `${midSteps} adım · ${foot}` };
    });

    await check('Çubuk, uygulamaya seçimlerini veriyor (ses modunda uygulamanın kendi gönderdiği cümleler için beyin, model, hızlı yol)', async () => {
      const defaults = await page.evaluate(() => window.__native.filter(m => m.type === 'talkDefaults').at(-1)?.value);
      return { ok: defaults && defaults.brain === 'claude-code' && /^claude-/.test(defaults.model) && defaults.fast === true && !('text' in defaults), note: JSON.stringify(defaults) };
    });

    await check('Ses modu: rozet; uygulamanın hattı (VoiceMode.swift) başkasına söylenen sözde çubuğu hiç açmıyor, Handry\'ye söyleneni çubuğa veriyor, sesli söyleniyor', async () => {
      await page.evaluate(() => window.jevisBar.voiceMode(true));
      const chip = await text('#voiceChip');
      if (!fs.existsSync(appBin)) return { ok: false, note: `uygulama derlenmemiş (${appBin}): node cli.js app build` };
      // the app's own line, as voice mode uses it: one phrase not meant for Handry, then one that is
      const run = spawnSync(appBin, ['--test-voice-talk', String(PORT), '--text', 'televizyonda bir şey anlatıyorlar', '--text', 'Handry nasılsın'], { encoding: 'utf-8', timeout: 30000 });
      const lines = String(run.stdout || '').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
      const firstDone = lines.findIndex(l => l.type === 'done' && l.uid === 1);
      const before = lines.slice(0, firstDone);
      const quiet = firstDone >= 0 && !lines[firstDone].shown && !before.some(l => l.type === 'reveal' || l.type === 'event');
      const second = lines.filter(l => l.uid === 2);
      const revealedFirst = lines.findIndex(l => l.type === 'reveal') < lines.findIndex(l => l.type === 'event' && l.uid === 2);
      // what the app does with it: the bar comes out, the page gets the events
      await page.evaluate(ls => {
        window.__native.length = 0;
        for (const l of ls) {
          if (l.type === 'event') window.jevisBar.heard(l.uid, l.text, l.event);
          if (l.type === 'end') window.jevisBar.heardEnd(l.uid, l.error);
        }
      }, lines);
      await page.waitForFunction(() => /Selam!/.test(document.getElementById('answer').textContent), null, { timeout: 5000 }).catch(() => {});
      const answerText = await text('#answer');
      await sleep(300);
      const said = spokenLines();
      return {
        ok: /Dinliyorum/.test(chip) && quiet && revealedFirst && second.some(l => l.type === 'end' && l.error === null) && second.at(-1)?.shown === true && /Selam!/.test(answerText) && said.some(l => /Selam!/.test(l)),
        note: `rozet: ${chip} · hat: ${lines.map(l => `${l.type}${l.uid ? `#${l.uid}` : ''}${l.event ? `:${l.event.type}${l.event.kind ? `/${l.event.kind}` : ''}` : ''}`).join(' ')}${run.stderr ? ` · ${run.stderr.slice(0, 200)}` : ''} · çubuk: ${answerText} · söylenecekler: ${said.join(' | ')}`
      };
    });

    await check('Ses modu: uygulamanın hattı sunucu yeniden başlayınca (yeni anahtar, 401) bir kez daha deniyor; sunucu yoksa cümle sessizce kalıyor', async () => {
      if (!fs.existsSync(appBin)) return { ok: false, note: 'uygulama derlenmemiş' };
      const http = await import('node:http');
      // a stand-in server: the first key it hands out is already old when the phrase comes
      const seen = [];
      let pages = 0;
      const fake = http.createServer((req, res) => {
        if (req.url === '/bar.html') { pages++; res.end(`<meta name="jevis-token" content="${pages === 1 ? 'aaaa' : 'bbbb'}">`); return; }
        let body = '';
        req.on('data', d => { body += d; });
        req.on('end', () => {
          seen.push({ url: req.url, token: req.headers['x-jevis-token'], body: JSON.parse(body || '{}') });
          if (req.headers['x-jevis-token'] !== 'bbbb') { res.writeHead(401); res.end('{}'); return; }
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.write(`${JSON.stringify({ type: 'talk', phase: 'end', kind: 'SAY', text: 'Selam!' })}\n`);
          res.end(JSON.stringify({ type: 'done', talk: true, kind: 'say' })); // the last line without a newline
        });
      });
      await new Promise(r => fake.listen(0, '127.0.0.1', r));
      const port = fake.address().port;
      const run = await new Promise(resolve => {
        const child = spawn(appBin, ['--test-voice-talk', String(port), '--text', 'Handry selam'], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        const timer = setTimeout(() => child.kill(), 15000);
        child.on('exit', code => { clearTimeout(timer); resolve({ code, out }); });
      });
      fake.close();
      const lines = run.out.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
      const body = seen.at(-1)?.body || {};
      const retried = seen.length === 2 && seen[0].token === 'aaaa' && seen[1].token === 'bbbb' && pages === 2;
      const sent = body.open === true && body.source === 'voice' && body.text === 'Handry selam' && body.fast === true && !('effort' in body) && typeof body.endedAt === 'number';
      const got = lines.map(l => l.type).join(' ') === 'reveal event event end done' && lines[2].event.kind === 'say';
      // no server at all
      const none = spawnSync(appBin, ['--test-voice-talk', String(port), '--text', 'Handry selam'], { encoding: 'utf-8', timeout: 15000 });
      const noneLines = String(none.stdout || '').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
      const quiet = none.status === 0 && noneLines.length === 1 && noneLines[0].type === 'done' && noneLines[0].shown === false;
      return { ok: run.code === 0 && retried && sent && got && quiet, note: `${JSON.stringify(seen.map(x => x.token))} · ${lines.map(l => l.type).join(' ')} · ${JSON.stringify(body)} · sunucusuz: ${JSON.stringify(noneLines)}` };
    });

    await check('Çubukta sayfa hatası yok; zamanlamalar sunucudan okunuyor', async () => {
      const lat = await page.evaluate(async () => (await (await api('/api/talk/latency')).json()));
      return { ok: !errors.length && lat.recent.length >= 4, note: errors.join(' | ') || JSON.stringify(lat.median) };
    });
  } finally {
    await browser.close();
    server.kill();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

try {
  // -------------------------------------------------------------------------------------------------------------
  console.log('Parçalar');

  await check('Cevap okuyucu: etiket ilk parçada belli, TASK hiç söylenmiyor (parça parça gelse de)', async () => {
    const kinds = [];
    let speech = '';
    const p = replyParser({ onKind: k => kinds.push(k), onSpeech: d => { speech += d; } });
    for (const piece of ['WO', 'RK: Ta', 'mam, bakı', 'yorum.\nTA', 'SK: Masaüstündeki ', 'PDF\'leri topla.']) p.feed(piece);
    const out = p.end();
    return { ok: kinds.join() === 'WORK' && speech.trim() === 'Tamam, bakıyorum.' && out.task === 'Masaüstündeki PDF\'leri topla.', note: JSON.stringify({ kinds, speech, out }) };
  });

  await check('Etiketsiz cevap: yazılan için SAY, sürekli dinlerken (strict) IGNORE', async () => {
    const a = replyParser(); a.feed('Merhaba! Ben buradayım.');
    const b = replyParser({ strict: true }); b.feed('Merhaba! Ben buradayım.');
    return { ok: a.end().kind === 'SAY' && b.end().kind === 'IGNORE' };
  });

  await check('Cümlelere bölme: ilk cümle bitince hazır, uzun cümle virgülde, "3." sayının ortasında bölünmüyor', async () => {
    const one = cut('Tamam. Hemen bak');
    const long = cut('Masaüstündeki bütün dosyalara tek tek bakıp, gerekenleri yeni klasöre taşıyorum ve');
    const num = cut('Sürüm 3.');
    return { ok: one.pieces.join('|') === 'Tamam.' && one.rest.trim() === 'Hemen bak' && long.pieces.length === 1 && long.pieces[0].endsWith(',') && num.pieces.length === 0, note: JSON.stringify({ one, long, num }) };
  });

  await check('Konuşan modelin claude ayarları: araç yok, MCP yok, CLAUDE.md/kanca yok, diske yok, düşünme kapalı; Haiku 4.5\'e effort yok', async () => {
    const a = cliArgs({ model: 'claude-haiku-4-5', system: 'x' });
    const b = cliArgs({ model: 'claude-haiku-5-5', system: 'x' });
    const val = (args, flag) => args[args.indexOf(flag) + 1];
    return {
      ok: val(a, '--tools') === '' && a.includes('--strict-mcp-config') && a.includes('--safe-mode') && a.includes('--no-session-persistence') && /"alwaysThinkingEnabled":false/.test(val(a, '--settings'))
        && val(a, '--input-format') === 'stream-json' && a.includes('--include-partial-messages') && !a.includes('--effort') && val(b, '--effort') === 'low',
      note: a.join(' ').slice(0, 200)
    };
  });

  await check('Hızlı yol verilen kararı kullanıyor, Jev\'e bir daha sormuyor (Jev ulaşılmaz bir adreste)', async () => {
    const prev = { jev: process.env.JEVIS_JEV, url: process.env.JEVIS_JEV_URL, key: process.env.JEV_KEY };
    process.env.JEVIS_JEV = 'on';
    process.env.JEVIS_JEV_URL = 'http://127.0.0.1:9/nowhere';
    process.env.JEV_KEY = process.env.JEV_KEY || 'test';
    try {
      const events = [];
      const decision = { route: 'needs_brain', confidence: 0.9, intent: 'chat', answers: { intent: { choice: 'chat' } }, ms: 0 };
      const started = Date.now();
      const out = await tryFast('bunu bir düşün', ev => events.push(ev), { decision: Promise.resolve(decision) });
      const ms = Date.now() - started;
      return { ok: !out.handled && !out.note && ms < 300 && events.some(e => e.route === 'needs_brain' && e.why === 'chat'), note: `${ms} ms, ${JSON.stringify(events)}` };
    } finally {
      process.env.JEVIS_JEV = prev.jev;
      if (prev.url === undefined) delete process.env.JEVIS_JEV_URL; else process.env.JEVIS_JEV_URL = prev.url;
      if (prev.key === undefined) delete process.env.JEV_KEY; else process.env.JEV_KEY = prev.key;
    }
  });

  await check('Kendi sesini duymak: duyulan Handry\'nin sözüyse yankı; araya "dur" girdiyse kalan "dur"', async () => {
    const a = echoCheck('Tamam raporu hazırlıyorum', 'Tamam, raporu hazırlıyorum. Bitince haber veririm.');
    const b = echoCheck('tamam raporu hazırlıyorum dur', 'Tamam, raporu hazırlıyorum. Bitince haber veririm.');
    const c = echoCheck('Spotify\'ı aç', 'Tamam, raporu hazırlıyorum.');
    return { ok: a.echo && !b.echo && b.residual === 'dur' && !c.echo && c.residual === 'Spotify\'ı aç', note: JSON.stringify({ a, b, c }) };
  });

  await check('Araya girmek mi: yeni sözler sayılıyor; Handry\'nin sesi biraz yanlış yazılınca susmuyor, uzun cümlenin sonunda kullanıcı konuşunca susuyor', async () => {
    const said = 'Tamam, masaüstündeki PDF\'leri bir klasöre topluyorum. Bitince sana kısaca anlatırım, birkaç dakika sürebilir.';
    const misheard = talksOver('tamam masa üstündeki pdf leri bir klasöre toplu yorum', said);
    const ownOnly = talksOver('tamam masaüstündeki pdfleri bir klasöre topluyorum bitince sana kısaca anlatırım', said);
    const over = talksOver('tamam masaüstündeki pdfleri bir klasöre topluyorum bitince sana kısaca hayır hayır onu değil başka', said);
    const hush = talksOver('tamam masaüstündeki pdfleri bir klasöre dur', said);
    const named = talksOver('tamam masaüstündeki Handry bekle', said);
    return { ok: !misheard && !ownOnly && over && hush && named, note: JSON.stringify({ misheard, ownOnly, over, hush, named }) };
  });

  await check('Kendi sesi: çok uzun bir cümle (30 sn\'den önce başlamış) bitene kadar Handry\'nin sözü sayılıyor; biteli çok olan sayılmıyor', async () => {
    let t = 1_000_000;
    let started = null;
    const engine = ({ onStart, onDone }) => ({ speak(id) { started = { id, onDone }; onStart(id); }, stop() {} });
    const speaker = createSpeaker({ engine, now: () => t });
    speaker.say('Bu çok uzun bir cümle ve sonu gelmiyor');
    t += 40000;
    const still = speaker.recent(30000).includes('sonu gelmiyor');
    started.onDone(started.id);
    t += 31000;
    const gone = !speaker.recent(30000).includes('sonu gelmiyor');
    return { ok: still && gone, note: JSON.stringify({ still, gone }) };
  });

  // -------------------------------------------------------------------------------------------------------------
  console.log('Konuşma');

  await check('Sürekli dinlerken Handry\'ye söylenmeyen söz: hiçbir şey (ses yok, iş yok, kayıt yok, sözler zamanlamalarda yok)', async () => {
    const r = rig();
    r.model.replies.push('IGNORE');
    const out = await r.say('bu akşam yemekte ne var acaba', { open: true, confidence: 0.8 });
    const lat = r.talk.latency().recent.at(-1);
    return { ok: out.kind === 'ignore' && !r.voice.said.length && !r.worker.jobs.length && !r.records.length && r.model.calls.length === 1 && /sürekli dinlerken duyuldu/.test(r.model.calls[0]) && !JSON.stringify(lat).includes('yemek'), note: JSON.stringify(lat) };
  });

  await check('Sürekli dinlerken tek kelime ya da emin olunmayan tanıma modele hiç gitmiyor', async () => {
    const r = rig();
    const a = await r.say('evet', { open: true, confidence: 0.9 });
    const b = await r.say('şunu bir açsana bakalım', { open: true, confidence: 0.2 });
    return { ok: a.kind === 'ignore' && b.kind === 'unsure' && r.model.calls.length === 0 };
  });

  await check('Sürekli dinlerken dakikada en fazla birkaç söz (adı geçmeyen) modele gidiyor', async () => {
    const r = rig();
    for (let i = 0; i < 15; i++) { r.model.replies.push('IGNORE'); await r.say(`televizyonda biri konuşuyor ${i}`, { open: true }); }
    return { ok: r.model.calls.length === 12, note: `${r.model.calls.length} çağrı` };
  });

  await check('Sohbet: çalışan olmadan cevap, ilk cümle cevap bitmeden söyleniyor, sohbete yazılıyor', async () => {
    const r = rig();
    r.model.replies.push('SAY: İyiyim, sağ ol! Bugün neler yapıyoruz, bir şey açayım mı?');
    const first = { at: null };
    r.speaker.on(ev => { if (ev.type === 'audio' && first.at === null) first.at = Date.now(); });
    const started = Date.now();
    const out = await r.say('Handry nasılsın');
    const doneAt = Date.now();
    await waitFor(() => !r.speaker.speaking());
    const pieces = r.voice.said.map(s => s.text);
    return {
      ok: out.kind === 'say' && !r.worker.jobs.length && pieces[0] === 'İyiyim, sağ ol!' && pieces.length === 2 && first.at < doneAt && r.records[0]?.via === 'talk' && r.records[0].answer.startsWith('İyiyim'),
      note: `ilk ses ${first.at - started} ms, cevap ${doneAt - started} ms; parçalar: ${pieces.join(' | ')}`
    };
  });

  await check('Yazılan sohbet sesli söylenmiyor, çubukta görünüyor', async () => {
    const r = rig();
    r.model.replies.push('SAY: Canberra.');
    const out = await r.type('Avustralya\'nın başkenti ne');
    return { ok: out.kind === 'say' && !r.voice.said.length && r.events.some(e => e.type === 'talk' && e.phase === 'end' && e.text === 'Canberra.') && /çubuğa yazıldı/.test(r.model.calls[0]) };
  });

  // (2026-12-17: a plain command that worked says nothing; it said its result, "Ses %40.", before)
  await check('Basit komut: hızlı yolun kendi kararı konuşandan önce gelirse iş hemen başlıyor, konuşanın sözleri ve sonucu söylenmiyor', async () => {
    const decision = { route: 'volume', confidence: 0.9, intent: 'do_now' };
    const r = rig({ guess: async () => { await sleep(10); return { fast: true, decision }; } });
    r.model.first = 300;
    r.model.replies.push('SAY: Sesi kısıyorum.');
    r.worker.script.push({ fast: true, answer: 'Ses %40.' });
    const started = Date.now();
    const out = await r.say('sesi biraz kıs');
    const job = r.worker.jobs[0];
    const lat = r.talk.latency().recent.at(-1);
    return { ok: out.kind === 'fast' && job?.decision === decision && job.fast && spoken(r) === '' && lat.jobMs < 100, note: `iş ${lat.jobMs} ms'de başladı; söylenen: ${spoken(r)}; toplam ${Date.now() - started} ms` };
  });

  // (2026-12-17: the timer set is not said any more, "Kuruldu: …" stays in the bar)
  await check('Basit komut (DO): hızlı yola kullanıcının sözleriyle gidiyor, olan iş söylenmiyor', async () => {
    const r = rig({ guess: async () => ({ fast: false, decision: { route: 'needs_brain', intent: 'do_later' } }) });
    r.model.replies.push('DO: 10 dakika sonra hatırlat');
    r.worker.script.push({ fast: true, route: 'timer', answer: 'Kuruldu: 10 dakika sonra.' });
    const out = await r.say('10 dakika sonra bana çayı hatırlat');
    const job = r.worker.jobs[0];
    return { ok: out.kind === 'do' && job.text === '10 dakika sonra bana çayı hatırlat' && job.fast && job.decision?.intent === 'do_later' && spoken(r) === '' && r.events.some(e => e.type === 'done' && e.text === 'Kuruldu: 10 dakika sonra.'), note: spoken(r) };
  });

  await check('Sürekli dinlerken adsız söz (az önce konuşulmuş olsa da): hızlı yol konuşanı beklemeden yapmıyor, konuşan karar veriyor; adla söylenince yapıyor', async () => {
    const r = rig({ guess: async text => ({ fast: /kapat/.test(text), decision: { route: 'app_quit', confidence: 0.9, intent: 'do_now' } }) });
    r.model.replies.push('SAY: Selam!');
    await r.say('Handry selam');
    r.model.replies.push('IGNORE');
    const room = await r.say('kapat şunu artık', { open: true, confidence: 0.9 });
    const jobsAfterRoom = r.worker.jobs.length;
    r.worker.script.push({ fast: true, answer: 'Kapattım.' });
    r.model.first = 300;
    r.model.replies.push('DO: kapat');
    const named = await r.say('Handry kapat şunu', { open: true, confidence: 0.9 });
    return { ok: room.kind === 'ignore' && jobsAfterRoom === 0 && named.kind === 'fast' && r.worker.jobs.length === 1, note: `${room.kind} ${jobsAfterRoom} ${named.kind}` };
  });

  // (2026-12-17, real use in voice mode without the name: "Sağa bas", "şu Gezi klasörünü açsana" waited for the
  // talker although the sure rules knew them)
  /** A decision settled by the sure rules alone (every step certain), as core/router.js judge() gives it. */
  const notSure = { fast: false, decision: { route: 'needs_brain', intent: 'chat', confidence: 0.9 } };
  const sure = (route, text, args = {}) => ({ fast: true, decision: { fast: true, single: true, steps: [{ text, decision: { route, confidence: 1, intent: 'do_now', answers: {}, args, ms: 0, local: true, certain: true } }] } });
  await check('Sürekli dinlerken adsız söz, konuşma sürerken: kesin kuralın bildiği komut konuşana sorulmadan hemen; soğukken eskisi gibi konuşan karar veriyor', async () => {
    const r = rig({ guess: async text => /Gezi/.test(text) ? sure('open_item', text, { path: '~/Desktop/gezi' }) : notSure });
    r.model.replies.push('SAY: Selam!');
    await r.say('Handry selam');
    r.worker.script.push({ fast: true, route: 'open_item', answer: 'Açtım.' });
    const callsBefore = r.model.calls.length;
    const warm = await r.say('Tamam şu Gezi klasörünü açsana bir', { open: true, confidence: 0.9 });
    const warmCalls = r.model.calls.length - callsBefore;
    const job = r.worker.jobs[0];
    // cold: nothing said to Handry lately → the talker alone (strict), the fast path's judgment isn't even asked
    let guessed = 0;
    const c = rig({ guess: async text => { guessed++; return /Gezi/.test(text) ? sure('open_item', text, { path: '~/Desktop/gezi' }) : notSure; } });
    c.model.replies.push('IGNORE');
    const cold = await c.say('Tamam şu Gezi klasörünü açsana bir', { open: true, confidence: 0.9 });
    return {
      ok: warm.kind === 'fast' && warmCalls === 0 && job?.decision?.steps?.[0]?.decision?.route === 'open_item' && job.fast && !/Açtım/.test(spoken(r))
        && cold.kind === 'ignore' && c.model.calls.length === 1 && guessed === 0 && c.worker.jobs.length === 0,
      note: `konuşmada: ${warm.kind}, konuşana ${warmCalls} soru · soğuk: ${cold.kind}, konuşana ${c.model.calls.length} soru, hızlı yol kararı ${guessed} · söylenen: ${spoken(r)}`
    };
  });

  await check('Yazan, gönderen, tekrarlayan kesin komutlar (type_text, claude_send, claude_start, loop, trigger_add) adsız sözde konuşanı bekliyor; yazılınca hemen', async () => {
    const bad = [];
    for (const route of ['type_text', 'claude_send', 'claude_start', 'loop', 'trigger_add']) {
      const r = rig({ guess: async text => /yaz/.test(text) ? sure(route, text) : notSure });
      r.model.replies.push('SAY: Selam!');
      await r.say('Handry selam');
      r.model.replies.push('IGNORE');
      const open = await r.say('şunu yaz: toplantı yarın', { open: true, confidence: 0.9 });
      const asked = r.model.calls.length;
      const jobsAfterOpen = r.worker.jobs.length;
      r.worker.script.push({ fast: true, route, answer: 'Tamam.' });
      const typed = await r.type('şunu yaz: toplantı yarın');
      if (open.kind !== 'ignore' || asked !== 2 || jobsAfterOpen !== 0 || typed.kind !== 'fast' || r.model.calls.length !== 2 || r.worker.jobs.length !== 1) bad.push(`${route}: adsız ${open.kind} (${asked} soru, ${jobsAfterOpen} iş) · yazılan ${typed.kind} (${r.model.calls.length} soru, ${r.worker.jobs.length} iş)`);
    }
    return { ok: !bad.length, note: bad.join(' | ') || 'beşi de adsızken konuşanı bekliyor, yazılınca hemen' };
  });

  await check('SAY cevabının sonundaki DO satırı ("Tamam, ben oynarım.\\n\\nDO: sağ tuşuna bas"): söylenmiyor, bir kez hızlı yoldan yapılıyor; soğuk adsız sözde yapılmıyor', async () => {
    const r = rig();
    r.model.replies.push('SAY: Tamam, ben oynarım. Bakalım kaç yapabilirim!\n\nDO: sağ tuşuna bas');
    r.worker.script.push({ fast: true, route: 'direction', answer: 'Sağ.' });
    const out = await r.say('Handry sen oyna', { open: true, confidence: 0.9 });
    await sleep(150);
    const job = r.worker.jobs[0];
    const c = rig();
    c.model.replies.push('SAY: Tamam.\n\nDO: sağ tuşuna bas');
    const cold = await c.say('sen bir oyna bakalım', { open: true, confidence: 0.9 });
    return {
      ok: out.kind === 'say' && r.worker.jobs.length === 1 && job?.command === 'sağ tuşuna bas' && job.fast && !/sağ tuşuna|DO/.test(spoken(r)) && /oynarım/i.test(spoken(r))
        && cold.kind === 'say' && c.worker.jobs.length === 0,
      note: `${out.kind} · iş: ${r.worker.jobs.map(j => j.command).join(', ')} · söylenen: ${spoken(r)} · soğuk: ${cold.kind}, ${c.worker.jobs.length} iş`
    };
  });

  await check('Tam ekran bloğu: konuşma sürerken adsız sözde de isteniyor; soğuk adsız sözde istenmiyor', async () => {
    const fulls = [];
    const model = fakeModel();
    const worker = fakeWorker();
    const talk = createTalk({
      talker: createTalker({ transport: model.transport }), speaker: createSpeaker({ engine: fakeVoice().engine }), startJob: worker.startJob,
      context: async ({ full } = {}) => { fulls.push(full); return { screen: 'Steam', ...(full ? { screenFull: 'Steam — "Mağaza"\n[button] Kütüphane', screenAgeMs: 300 } : {}) }; }
    });
    model.replies.push('SAY: Efendim?');
    const cold = await talk.handle({ text: 'ekranda ne var acaba', source: 'voice', open: true, confidence: 0.9 }, () => {});
    model.replies.push('SAY: Steam açık, Kütüphane düğmesi var.');
    const named = await talk.handle({ text: 'Handry ekranda ne var', source: 'voice', open: true, confidence: 0.9 }, () => {});
    model.replies.push('SAY: Mağaza sayfası.');
    const warm = await talk.handle({ text: 'peki hangi sayfa açık', source: 'voice', open: true, confidence: 0.9 }, () => {});
    const block = m => /Ekranda şu an/.test(m || '');
    return {
      ok: fulls.join() === 'false,true,true' && !block(model.calls[0]) && block(model.calls[1]) && block(model.calls[2]) && [cold.kind, named.kind, warm.kind].join() === 'say,say,say',
      note: `tam blok: ${fulls.join(', ')} · ${cold.kind} ${named.kind} ${warm.kind}`
    };
  });

  let workRig;
  // (the old talkative way, voice.confirmations: true; the quiet way is in tests/quiet-e2e.mjs)
  await check('Eski yol (voice.confirmations): iş: bir cümle hemen, çalışan arkada başlıyor (konuşanın anladığı not olarak), sonuç kısaca söyleniyor', () => talkative(async () => {
    const r = rig();
    workRig = r;
    r.model.replies.push('WORK: Tamam, masaüstündeki PDF\'leri bir klasöre topluyorum.\nTASK: Masaüstündeki bütün PDF dosyalarını yeni bir klasörde topla.');
    r.worker.script.push({ steps: [{ name: 'files_list', args: { path: '~/Desktop' } }, { name: 'files_make_folder' }, { name: 'files_move' }], ms: 300, answer: 'Masaüstündeki 4 PDF\'i Raporlar klasörüne taşıdım. Başka bir şey var mı diye de baktım, yok.' });
    const started = Date.now();
    let ackAt = null;
    r.speaker.on(ev => { if (ev.type === 'audio' && ackAt === null) ackAt = Date.now(); });
    const out = await r.say('Handry masaüstündeki pdfleri bir klasörde topla');
    const job = r.worker.jobs[0];
    const lat = r.talk.latency().recent.at(-1);
    return {
      ok: out.kind === 'work' && /PDF/.test(job.note) && !job.note.includes('WORK') && spoken(r).startsWith('Tamam, masaüstündeki PDF\'leri bir klasöre topluyorum.') && /4 PDF/.test(spoken(r)) && ackAt - started < 150 && lat.jobMs != null,
      note: `ilk ses ${ackAt - started} ms; söylenen: ${spoken(r)}`
    };
  }));

  await check('İş sürerken soru: son adımlarla cevap, iş sürüyor', async () => {
    const r = rig();
    r.worker.script.push({ steps: [{ name: 'browser_open', args: { url: 'appstoreconnect.apple.com' } }, { name: 'browser_read' }], ms: 600, answer: 'Fiyat ücretsiz yapıldı.' });
    r.model.replies.push('WORK: Tamam, fiyatı ücretsiz yapıyorum.\nTASK: App Store Connect\'te fiyatı ücretsiz yap.');
    r.model.replies.push(msg => (/İş sürüyor.*browser_open\(appstoreconnect/.test(msg) ? 'SAY: App Store Connect sayfasını açtım, şimdi okuyorum.' : 'SAY: Bilmiyorum.'));
    const first = r.say('fiyatı ücretsiz yap');
    await waitFor(() => r.talk.state().job?.steps.length >= 2);
    const out = await r.say('ne durumda');
    const answer = r.events.filter(e => e.type === 'talk' && e.phase === 'end').at(-1)?.text;
    const stillRunning = r.talk.state().job !== null;
    await first;
    return { ok: out.kind === 'say' && answer.startsWith('App Store Connect sayfasını açtım') && stillRunning && r.worker.jobs.length === 1, note: answer };
  });

  // (Handry speaking while a job runs: the old way says the WORK line at once)
  await check('Araya girmek: Handry konuşurken "dur" (canlı sözlerde) susturuyor; iş sürüyor', () => talkative(async () => {
    const r = rig();
    r.worker.script.push({ ms: 400, answer: 'Bitti.' });
    r.model.replies.push('WORK: Tamam, şimdi uzun bir iş yapıyorum, bu biraz sürebilir, bitince sana kısaca anlatırım, merak etme.\nTASK: x');
    const job = r.say('uzun bir iş yap');
    await waitFor(() => r.speaker.speaking() && r.talk.state().job);
    const partial = r.talk.partial('tamam şimdi uzun bir iş dur');
    const quiet = !r.speaker.speaking();
    const running = r.talk.state().job !== null;
    await job;
    return { ok: partial.hushed && quiet && running && r.voice.stops >= 1, note: JSON.stringify(partial) };
  }));

  await check('"dur" Handry konuşurken sadece susturuyor; "işi durdur" işi durduruyor; konuşmuyorken çubuktaki "dur" işi durduruyor', () => talkative(async () => {
    const r = rig();
    r.worker.script.push({ ms: 2000, answer: 'Bitti.' }, { ms: 2000, answer: 'Bitti.' });
    r.model.replies.push('WORK: Tamam, başlıyorum, birkaç dakika sürebilir, bitince haber veririm.\nTASK: x');
    const first = r.say('Handry şu işi yap');
    await waitFor(() => r.speaker.speaking() && r.talk.state().job);
    const hush = await r.say('dur');
    const stillRunning = r.talk.state().job !== null;
    const cancel = await r.say('işi durdur');
    const done = await first;
    const stopped = r.worker.jobs[0].aborted;
    // typed "dur" with Handry quiet stops the job (as the bar always did)
    r.model.replies.push('WORK: Tamam.\nTASK: y');
    const second = r.type('başka iş yap');
    await waitFor(() => r.talk.state().job);
    const typed = await r.type('dur');
    await second;
    return { ok: hush.kind === 'hush' && stillRunning && cancel.kind === 'cancel' && stopped && typed.kind === 'cancel' && r.worker.jobs[1].aborted, note: `${hush.kind} ${cancel.kind} ${typed.kind}` };
  }));

  // (2026-12-17: the new job's success is not said either: it was a command, not a question)
  await check('Yön değiştirmek: "vazgeç, onun yerine…" eski işi durduruyor (sonucu söylenmiyor), yenisi başlıyor (başarısı da söylenmiyor)', async () => {
    const r = rig();
    r.worker.script.push({ ms: 3000, answer: 'Eski iş bitti.' }, { ms: 50, answer: 'Yeni iş bitti.' });
    r.model.replies.push('WORK: Tamam, raporu hazırlıyorum.\nTASK: Raporu hazırla.');
    r.model.replies.push('NEW: Peki, raporu bırakıp sunumu açıyorum.\nTASK: Sunum dosyasını aç.');
    const first = r.say('raporu hazırla');
    await waitFor(() => r.talk.state().job);
    const out = await r.say('vazgeç onun yerine sunumu aç');
    const old = await first;
    return {
      ok: out.kind === 'new' && r.worker.jobs[0].aborted && r.worker.jobs.length === 2 && /Sunum dosyasını aç/.test(r.worker.jobs[1].note) && !/Eski iş bitti/.test(spoken(r)) && !/Yeni iş bitti/.test(spoken(r)) && r.events.some(e => e.type === 'done' && e.text === 'Yeni iş bitti.') && old.kind === 'work',
      note: spoken(r)
    };
  });

  // (2026-12-17: neither the side command's "Ses %30." nor the addition's success is said; the bar shows both)
  await check('Eklemek: "bir de…" iş bitince ayrı bir iş olarak yapılıyor; iş sürerken basit komut yanında hızlı yoldan; başarılar söylenmiyor', async () => {
    const side = async text => ({ handled: /ses/.test(text), text: 'Ses %30.' });
    const r = rig({ side });
    r.worker.script.push({ ms: 700, answer: 'Klasör hazır.' }, { ms: 30, answer: 'Adı Raporlar oldu.' });
    r.model.replies.push('WORK: Tamam, klasörü hazırlıyorum.\nTASK: Klasör hazırla.');
    r.model.replies.push('ADD: Tamam, bitince adını Raporlar yaparım.\nTASK: Klasörün adı Raporlar olsun.');
    r.model.replies.push('DO: sesi kıs');
    const first = r.say('bir klasör hazırla');
    await waitFor(() => r.talk.state().job);
    const add = r.say('bir de adına Raporlar de');
    await waitFor(() => r.talk.state().job?.queued === 1);
    const sideOut = await r.say('sesi kıs');
    const queuedWhile = r.talk.state().job?.queued;
    await first;
    const added = await add;
    await waitFor(() => !r.speaker.speaking());
    return {
      ok: sideOut.kind === 'do' && queuedWhile === 1 && r.worker.jobs.length === 2 && /Raporlar/.test(r.worker.jobs[1].note) && added.kind === 'add' && !/Ses %30/.test(spoken(r)) && !/Adı Raporlar oldu/.test(spoken(r)) && r.events.some(e => e.type === 'talk' && e.text === 'Ses %30.'),
      note: `${sideOut.kind} ${queuedWhile} ${added.kind} · ${r.worker.jobs.map(j => `${j.text} [${j.note}]`).join(' / ')} · ${spoken(r)}`
    };
  });

  await check('Onay penceresi açıkken "evet": pencereden ver deniyor; hiçbir şey onaylanmıyor, çalışana gitmiyor, konuşana sorulmuyor', async () => {
    const r = rig({ dialog: true });
    const out = await r.say('evet');
    const out2 = await r.type('onayla');
    return { ok: out.kind === 'dialog' && out2.kind === 'dialog' && !r.worker.jobs.length && !r.model.calls.length && /pencereden/.test(spoken(r)), note: spoken(r) };
  });

  await check('Çalışanın sorusu sesle soruluyor; cevap çalışana kelimesi kelimesine gidiyor (hızlı yola değil)', async () => {
    // the fast path would take "Belgeler" (opening the Documents folder): it must not get the job's answer
    const r = rig({ guess: async text => ({ fast: text === 'Belgeler', decision: { route: 'app_open', intent: 'do_now' } }) });
    r.worker.script.push({ ms: 30, answer: 'Hangi klasöre koyayım: Belgeler mi, Masaüstü mü?' }, { ms: 30, answer: 'Belgeler\'e koydum.' });
    r.model.replies.push('WORK: Tamam, dosyaları topluyorum.\nTASK: Dosyaları topla.');
    r.model.replies.push(msg => (/cevabını bekliyor/.test(msg) ? 'WORK: Tamam, Belgeler\'e koyuyorum.\nTASK: Belgeler' : 'SAY: ?'));
    await r.say('dosyaları topla');
    await waitFor(() => !r.speaker.speaking());
    const asked = /Hangi klasöre koyayım: Belgeler mi, Masaüstü mü\?/.test(spoken(r));
    const out = await r.say('Belgeler', { open: true });
    const second = r.worker.jobs[1];
    return { ok: asked && out.kind === 'work' && second && second.text === 'Belgeler' && second.fast === false && !second.decision, note: `${out.kind} · ${spoken(r)} · ikinci iş: ${JSON.stringify({ text: second?.text, fast: second?.fast })}` };
  });

  await check('Handry kendi sesini duyuyor: konuşurken gelen aynı sözler yok sayılıyor', async () => {
    const r = rig();
    r.model.replies.push('SAY: Tamam, raporu hazırlıyorum, bitince haber veririm, bu biraz sürebilir.');
    const job = r.say('Handry rapor ne olacak');
    await waitFor(() => r.speaker.speaking());
    const echo = await r.say('Tamam raporu hazırlıyorum bitince haber veririm', { open: true, startedAt: Date.now() - 500 });
    await job;
    return { ok: echo.kind === 'echo' && r.model.calls.length === 1 };
  });

  await check('Konuşan model yoksa: bugünkü gibi doğrudan yapıyor ve bunu söylüyor; sürekli dinlerken sadece adla başlayanlar', async () => {
    const r = rig();
    r.model.fail = 'bağlantı yok';
    const out = await r.say('Handry hesap makinesini aç');
    const note = r.events.find(e => e.type === 'talk' && e.phase === 'note')?.text;
    const job = r.worker.jobs[0];
    const before = r.model.calls.length;
    const open = await r.say('mutfaktan su getirir misin', { open: true });
    const named = await r.say('Handry Spotify\'ı aç', { open: true });
    return {
      ok: out.kind === 'fallback' && /Konuşan modele ulaşılamadı/.test(note) && job?.text === 'hesap makinesini aç' && /ulaşamadım/.test(spoken(r)) && open.kind === 'ignore' && named.kind === 'fallback' && r.model.calls.length === before && r.worker.jobs[1]?.text === 'Spotify\'ı aç',
      note: `${note} · ${spoken(r)}`
    };
  });

  await check('Konuşan model kapalıysa (ayar) hiç çağrılmadan bugünkü yol', async () => {
    const r = rig({ talkerOn: false });
    const out = await r.type('raporu hazırla');
    return { ok: out.kind === 'fallback' && r.worker.jobs[0]?.text === 'raporu hazırla' };
  });

  await check('Gözün "iki"si, kalem, tarif, "yeni sohbet": konuşana uğramadan eskisi gibi', async () => {
    const model = fakeModel();
    const worker = fakeWorker();
    const talk = createTalk({ talker: createTalker({ transport: model.transport }), speaker: createSpeaker({ engine: fakeVoice().engine }), startJob: worker.startJob, direct: (text, u) => u.marks || /^yeni sohbet$/.test(text) });
    const a = await talk.handle({ text: 'bu ne', source: 'bar', marks: true });
    const b = await talk.handle({ text: 'yeni sohbet', source: 'bar' });
    return { ok: a.kind === 'direct' && b.kind === 'direct' && model.calls.length === 0 && worker.jobs[0].marks === true };
  });

  await check('Zamanlamalar: söz bitişi → konuşan → ilk kelime → ilk ses → iş; sözlerin kendisi yok', async () => {
    const lat = workRig.talk.latency();
    const last = lat.recent.at(-1);
    const keys = ['heardMs', 'talkerFirstMs', 'tagMs', 'firstWordMs', 'audioMs', 'jobMs'];
    const r = rig();
    r.model.replies.push('SAY: Selam!');
    await r.say('Handry selam', { endedAt: Date.now() - 700 });
    await waitFor(() => !r.speaker.speaking());
    const l2 = r.talk.latency().recent.at(-1);
    return { ok: keys.slice(1).every(k => typeof last[k] === 'number') && l2.heardMs >= 690 && typeof l2.audioMs === 'number' && !JSON.stringify(lat).includes('pdf') && lat.median.talkerFirstMs != null, note: JSON.stringify(last) };
  });

  // -------------------------------------------------------------------------------------------------------------
  console.log('Gerçek çalıştırıcı ve sohbet (uydurma beyinle)');

  await check('İş gerçek çalıştırıcıdan: sohbette kullanıcının sözleri, beyne konuşanın anladığı not; sohbet cevabı "konuşan model" diye', async () => {
    const sent = [];
    const brain = { id: 'claude-code', label: 'Test beyni', run: async ({ text, sessionId }) => { sent.push(text); return { text: 'Tamam, yaptım.', sessionId: sessionId || 'sess-1' }; } };
    let busy = false;
    const startJob = ({ text, note, source, fast, decision, onEvent }) => {
      if (busy) return null;
      busy = true;
      const controller = new AbortController();
      const done = runCommand({ text, note, source, fast: false, decision, onEvent, signal: controller.signal, brainOverride: brain, brainId: 'claude-code' }).finally(() => { busy = false; });
      return { done, abort: () => controller.abort() };
    };
    const model = fakeModel();
    model.replies.push('WORK: Tamam, notu düzenliyorum.\nTASK: Alışveriş notunu düzenle ve süt ekle.');
    model.replies.push('SAY: Rica ederim!');
    const record = ({ text, answer, source, via, ms, model: m }) => { const chat = chats.currentChat(); chats.addUser(chat, text, source); chats.addAnswer(chat, { text: answer, via, ms, model: m, steps: [], ok: true }); };
    const talk = createTalk({ talker: createTalker({ transport: model.transport }), speaker: createSpeaker({ engine: fakeVoice().engine }), startJob, record });
    await talk.handle({ text: 'alışveriş notuna süt ekle', source: 'bar' }, () => {});
    await talk.handle({ text: 'teşekkürler', source: 'bar' }, () => {});
    const chat = chats.peekChat();
    const users = chat.entries.filter(e => e.role === 'user').map(e => e.text);
    const answers = chat.entries.filter(e => e.role === 'jevis').map(e => `${e.via}:${e.text}`);
    return { ok: users.join('|') === 'alışveriş notuna süt ekle|teşekkürler' && /konuşan yanı bunu şöyle anladı: Alışveriş notunu düzenle ve süt ekle/.test(sent[0]) && answers.join('|') === 'brain:Tamam, yaptım.|talk:Rica ederim!', note: `${users.join('|')} · ${answers.join('|')}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  console.log('Ses yardımcısı (dosyaya; hoparlörden hiçbir şey çıkmaz)');

  await check('Sıcak ses yardımcısı: ilk parça hemen başlıyor (say her cümlede ~0,5 sn)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-voice-'));
    const starts = [];
    const speaker = createSpeaker({ engine: opts => helperEngine({ ...opts, fileDir: dir }), onEvent: ev => { if (ev.type === 'audio') starts.push(ev.at); } });
    speaker.warm();
    await sleep(1500); // the helper starts and loads the voice (done when voice mode comes on)
    const t0 = Date.now();
    speaker.say('Tamam, hemen bakıyorum.');
    const ok = await waitFor(() => starts.length >= 1 && !speaker.speaking(), 8000);
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.aiff'));
    speaker.close();
    const ms = starts[0] - t0;
    return { ok: ok && speaker.engineName() === 'handry-say' && ms < 200 && files.length >= 1, note: `ilk parça ${ms} ms'de başladı (dosyaya), motor: ${speaker.engineName()}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  console.log('Çubuk (görünmez Chrome, ayrı sunucu, uydurma konuşan ve beyin, ses sadece kayda)');
  await barChecks();

  // -------------------------------------------------------------------------------------------------------------
  if (LIVE) {
    console.log('Canlı (iki çok kısa gerçek konuşan model turu)');
    const { settings } = await import('../core/talker.js');
    const talker = createTalker({ log: m => console.log(`          ${m}`) });
    talker.warm();
    await sleep(2500);
    const live = createTalk({ talker, speaker: createSpeaker({ engine: fakeVoice().engine }), startJob: () => null, context: async () => ({}) });
    await check(`Canlı: yazılan selam (${settings().model}) → SAY, ilk kelime ölçüldü`, async () => {
      const ev = [];
      const out = await live.handle({ text: 'Merhaba, nasılsın?', source: 'voice', endedAt: Date.now() }, e => ev.push(e));
      const lat = live.latency().recent.at(-1);
      return { ok: out.kind === 'say', note: `${JSON.stringify(lat)} · "${ev.find(e => e.phase === 'end')?.text}"` };
    });
    await check('Canlı: sürekli dinlerken başkasına söylenen söz → IGNORE', async () => {
      const out = await live.handle({ text: 'Anne akşam yemeğinde ne var, makarna mı?', source: 'voice', open: true, confidence: 0.9 }, () => {});
      const lat = live.latency().recent.at(-1);
      return { ok: out.kind === 'ignore', note: JSON.stringify(lat) };
    });
    talker.stop();
  }
} finally {
  console.log(`\n${passed}/${total} geçti`);
  fs.rmSync(process.env.JEVIS_HOME, { recursive: true, force: true });
  process.exit(passed === total ? 0 : 1);
}
