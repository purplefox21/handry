// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// S15 (real use 3, 2026-12-17): what the user says while a job runs reaches the job. Stand-ins only: the worker is
// brain/claude-code.js run() with the made-up `claude` (tests/fixtures/fake-claude.mjs: no model, no MCP server, no
// tool runs), or made-up jobs; a made-up talker and speaker. Throwaway Handry home; nothing on the Mac.
//   - ADD while the worker runs goes into it (stream-json input, folded at the next tool boundary), never again after;
//   - a brain without input: queued until the job ends, as before; an ADD the job never took: runs once after it;
//   - unnamed speech while a job runs: the talker without strict mode, told a job runs; cold unnamed speech: strict;
//   - the worker's session: a new one (with a short recap) when the last grew big or went cold; the window resumes;
//   - a stopped run's usage is written once; a finished run's only from its result;
//   - the "Sormadan Yap" line only when the mode is on; the routing record has numbers only.
// Usage: node tests/s15-talk-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-s15-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'on';
fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ voice: { mode: { conversationSeconds: 0.05, waitSeconds: 5 } } }));

const { resetConfig } = await import('../core/config.js');
const router = await import('../core/router.js');
const { createTalk } = await import('../core/talk.js');
const { createTalker } = await import('../core/talker.js');
const { run } = await import('../brain/claude-code.js');
const chats = await import('../core/chats.js');
const usage = await import('../core/usage.js');
resetConfig();

const FAKE = path.join(here, 'fixtures', 'fake-claude.mjs');
const MCP = path.join(root, 'no-mcp.json');
fs.writeFileSync(MCP, '{"mcpServers":{}}');
const FAKE_LOG = path.join(root, 'fake-claude.jsonl');
process.env.FAKE_CLAUDE_LOG = FAKE_LOG;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const clip = s => String(s ?? '').replace(/\s+/g, ' ').slice(0, 160);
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

function fakeSpeaker() {
  const sp = { said: [] };
  sp.say = text => { sp.said.push(String(text)); };
  sp.stream = () => { let buf = ''; return { push: d => { buf += d; }, end: () => { if (buf.trim()) sp.said.push(buf.trim()); buf = ''; }, cancel: () => { buf = ''; } }; };
  sp.speaking = () => false;
  sp.hush = () => false;
  sp.recent = () => '';
  sp.lastSpokeAt = () => 0;
  sp.on = () => {};
  return sp;
}

/** The worker through the made-up `claude`: brain/claude-code.js run() as core/runner.js would call it. */
function fakeClaudeJob(script) {
  return args => {
    process.env.FAKE_CLAUDE_SCRIPT = JSON.stringify(script);
    const ac = new AbortController();
    const done = run({ text: args.text + (args.note ? `\n\n${args.note}` : ''), onEvent: args.onEvent, signal: ac.signal, bin: FAKE, mcpConfig: MCP })
      .then(o => ({ type: 'done', text: o.text, brain: 'claude-code', stopped: Boolean(o.stopped) }), err => ({ type: 'error', message: err.message }));
    return { done, abort: () => ac.abort() };
  };
}

/** A made-up job: ms long; input: 'none' (no input event), 'taken' or 'late' (its add() is never taken in). */
function madeJob({ ms = 250, input = 'none', text = 'Bitti.' } = {}) {
  return args => {
    let end;
    const done = new Promise(res => { const t = setTimeout(() => res({ type: 'done', text, brain: 'test' }), ms); end = () => { clearTimeout(t); res({ type: 'done', text: 'Durduruldu.', stopped: true }); }; });
    if (input !== 'none') {
      setTimeout(() => args.onEvent({
        type: 'input',
        add: msg => { (args.added ||= []).push(msg); return { ok: true, taken: input === 'taken' ? Promise.resolve(true) : done.then(() => false) }; }
      }), 5);
    }
    return { done, abort: end };
  };
}

/** The talk with a made-up talker (replies in order; its calls with strict), jobs and speaker. */
function rig({ replies = [], startJob, noAsk = () => false, talkLog = null, pilot = null } = {}) {
  const queue = [...replies];
  const calls = [];
  const transport = async (message, { onDelta }) => {
    const reply = queue.shift() ?? 'IGNORE';
    await sleep(3);
    for (let i = 0; i < reply.length; i += 5) onDelta(reply.slice(i, i + 5));
    return { firstMs: 3, ms: 6 };
  };
  const base = createTalker({ transport });
  const talker = Object.create(base);
  talker.reply = (message, opts = {}) => { calls.push({ message, strict: Boolean(opts.strict) }); return base.reply(message, opts); };
  const r = { speaker: fakeSpeaker(), jobs: [], calls, events: [] };
  r.talk = createTalk({
    talker,
    speaker: r.speaker,
    pilot,
    startJob: args => { r.jobs.push(args); return startJob(args); },
    sideFast: async () => ({ handled: false }),
    guessFast: (text, opts) => router.judge(text, opts),
    context: async () => ({ screen: 'Chess.com — oyun' }),
    noAsk,
    talkLog,
    dialogOpen: () => false
  });
  r.type = (text, extra = {}) => r.talk.handle({ text, source: 'bar', ...extra }, ev => r.events.push(ev));
  r.hear = (text, extra = {}) => r.talk.handle({ text, source: 'voice', open: true, confidence: 0.9, ...extra }, ev => r.events.push(ev));
  return r;
}
const fakeLog = () => { try { return fs.readFileSync(FAKE_LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const usageLines = () => { try { return fs.readdirSync(path.join(root, 'usage')).flatMap(f => fs.readFileSync(path.join(root, 'usage', f), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))); } catch { return []; } };

router.useFakes({ callTool: async () => ({ content: [{ type: 'text', text: 'ok' }] }), frontmost: async () => ({ app: 'Safari', bundleId: 'com.apple.Safari', pid: 1 }) });

try {
  await check('İş sürerken ADD işe hemen gidiyor (sahte claude, stream-json): bir sonraki araç sınırında katılıyor, iş bitince yeni iş yok', async () => {
    fs.rmSync(FAKE_LOG, { force: true });
    const r = rig({
      replies: ['WORK: Chess.com\'da oyna.\nANSWER: no', 'ADD: a3 sür.'],
      startJob: fakeClaudeJob([['oyna', [{ tool: 'desktop_click', args: { target: 'e4' }, ms: 150 }, { tool: 'desktop_click', args: { target: 'd4' }, ms: 150 }, { tool: 'desktop_click', args: { target: 'c4' }, ms: 150 }, { say: 'Oyun bitti.' }]], ['a3', [{ tool: 'desktop_click', args: { target: 'a3' } }]]])
    });
    const first = r.type('Handry satranç oyna');
    await sleep(200);
    const t = Date.now();
    const add = await r.hear('a3 sür lütfen');
    const addMs = Date.now() - t;
    const done = await first;
    await sleep(100);
    const msgs = fakeLog().filter(l => l.msg).map(l => l.msg);
    const tools = r.events.filter(e => e.type === 'tool').map(e => e.args?.target);
    const strictOfAdd = r.calls[1]?.strict;
    return {
      ok: add.kind === 'add' && addMs < 400 && msgs.length === 2 && /Kullanıcı iş sürerken ekledi: "a3 sür lütfen"/.test(msgs[1]) && tools.includes('a3') && tools.indexOf('a3') < tools.length
        && r.jobs.length === 1 && done.kind === 'work' && strictOfAdd === false && !r.speaker.said.some(s => /ekledim/i.test(s)),
      note: `add ${add.kind} ${addMs} ms · mesajlar ${msgs.length}: ${clip(msgs[1])} · araçlar ${tools} · işler ${r.jobs.length} · strict ${strictOfAdd} · söz ${r.speaker.said.join(' | ')}`
    };
  });

  await check('Girdi almayan beyin: ADD eskisi gibi iş bitince ayrı iş olarak (notuyla)', async () => {
    const r = rig({ replies: ['WORK: Uzun iş.\nANSWER: no', 'ADD: Bir de kaydet.'], startJob: madeJob({ ms: 250 }) });
    const first = r.type('Handry uzun bir iş yap');
    await sleep(60);
    const add = r.hear('bir de kaydet bunu');
    await first;
    await add;
    return { ok: r.jobs.length === 2 && /Az önceki işe ek olarak istendi/.test(r.jobs[1].note) && !/almadan bitti/.test(r.jobs[1].note), note: `işler ${r.jobs.length} · not ${clip(r.jobs[1]?.note)}` };
  });

  await check('İşe verilen ama iş almadan biten ADD: iş bitince bir kez çalışıyor (durum değişmiş olabilir notuyla); alınan ADD bir daha çalışmıyor', async () => {
    const late = rig({ replies: ['WORK: Uzun iş.\nANSWER: no', 'ADD: Bir de kaydet.'], startJob: madeJob({ ms: 250, input: 'late' }) });
    const a = late.type('Handry uzun bir iş yap');
    await sleep(60);
    const added = await late.hear('bir de kaydet bunu');
    await a;
    await sleep(80);
    const taken = rig({ replies: ['WORK: Uzun iş.\nANSWER: no', 'ADD: Bir de kaydet.'], startJob: madeJob({ ms: 250, input: 'taken' }) });
    const b = taken.type('Handry uzun bir iş yap');
    await sleep(60);
    await taken.hear('bir de kaydet bunu');
    await b;
    await sleep(80);
    return {
      ok: added.kind === 'add' && late.jobs.length === 2 && late.jobs[0].added?.length === 1 && /almadan bitti/.test(late.jobs[1].note) && taken.jobs.length === 1 && taken.jobs[0].added?.length === 1,
      note: `geç: işler ${late.jobs.length} not ${clip(late.jobs[1]?.note)} · alınan: işler ${taken.jobs.length}`
    };
  });

  await check('İş sürerken adsız söz sıkı değil, iş satırı ve "işi izliyor" satırıyla; işsiz soğuk adsız söz sıkı, o satır yok', async () => {
    const r = rig({ replies: ['WORK: Uzun iş.\nANSWER: no', 'IGNORE', 'IGNORE'], startJob: madeJob({ ms: 300 }) });
    const a = r.type('Handry uzun bir iş yap');
    await sleep(80);
    await r.hear('şimdi şuraya bir bak bakalım');
    await a;
    await sleep(80);
    await r.hear('akşam ne yesek acaba bugün');
    const during = r.calls[1];
    const cold = r.calls[2];
    return {
      ok: during?.strict === false && /İş sürüyor/.test(during.message) && /iş sürerken duyuldu/.test(during.message) && cold?.strict === true && !/iş sürerken duyuldu/.test(cold.message) && !/İş sürüyor/.test(cold.message),
      note: `iş sırasında strict ${during?.strict} · soğuk strict ${cold?.strict}`
    };
  });

  await check('Tek akıl: iş sürerken adsız sözde kapıcı sıkı değil', async () => {
    const pilot = { model: 'claude-sonnet-5-5', calls: [], available: () => ({ ok: true }), add: () => false, interrupt: async () => {}, turn: async m => { pilot.calls.push(m); return { say: '', ignore: false, work: pilot.calls.length === 1 ? { kind: 'WORK', task: 'Uzun iş', answer: false } : { kind: 'ADD', task: 'kaydet' }, note: '', tools: [], firstMs: 3, ms: 3 }; } };
    const r = rig({ replies: ['SAY: evet'], startJob: madeJob({ ms: 300, input: 'taken' }), pilot });
    const a = r.type('Handry uzun bir iş yap');
    await sleep(80);
    const b = await r.hear('bir de kaydet şunu');
    await a;
    return { ok: r.calls[0]?.strict === false && pilot.calls.length === 2 && b.kind === 'add' && r.jobs.length === 1, note: `kapıcı strict ${r.calls[0]?.strict} · pilot ${pilot.calls.length} · ${b.kind} · işler ${r.jobs.length}` };
  });

  await check('Sormadan Yap satırı sadece mod açıkken (konuşanın ve tek aklın mesajında)', async () => {
    const on = rig({ replies: ['SAY: Tamam.'], startJob: madeJob(), noAsk: () => true });
    await on.type('Handry masaüstündeki eski dosyaları sil');
    const off = rig({ replies: ['SAY: Tamam.'], startJob: madeJob(), noAsk: () => false });
    await off.type('Handry masaüstündeki eski dosyaları sil');
    const pilot = { model: 'claude-sonnet-5-5', calls: [], available: () => ({ ok: true }), add: () => false, interrupt: async () => {}, turn: async m => { pilot.calls.push(m); return { say: 'Tamam.', ignore: false, work: null, note: '', tools: [], firstMs: 3, ms: 3 }; } };
    const p = rig({ startJob: madeJob(), noAsk: () => true, pilot });
    await p.type('Handry masaüstündeki eski dosyaları sil');
    const has = m => /Sormadan Yap modunu açtı/.test(m || '') && /Para \(öde, satın al/.test(m || '');
    return { ok: has(on.calls[0]?.message) && !/Sormadan Yap/.test(off.calls[0]?.message || '') && has(pilot.calls[0]), note: `açık ${has(on.calls[0]?.message)} · kapalı ${/Sormadan Yap/.test(off.calls[0]?.message || '')} · tek akıl ${has(pilot.calls[0])}` };
  });

  await check('Söz yolu kaydı: her söz bir satır, sadece sayılar ve bayraklar (söz yok), geçici klasöre yazılıyor; 14 günden eskisi siliniyor', async () => {
    const lines = [];
    const r = rig({ replies: ['SAY: İyiyim.', 'IGNORE'], startJob: madeJob(), talkLog: l => { lines.push(l); usage.recordTalkRoute(l); } });
    const dir = path.join(root, 'talk');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '2020-01-01.jsonl'), '{}\n');
    await r.type('Handry nasılsın bugün');
    await sleep(100);
    await r.hear('akşam ne yesek acaba bugün');
    await usage.flushTalkRoutes();
    const disk = fs.readdirSync(dir).filter(f => f !== '2020-01-01.jsonl').flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').map(l => JSON.parse(l)));
    const raw = fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
    const onlyKeys = disk.every(l => Object.keys(l).every(k => usage.TALK_KEYS.includes(k)));
    const noWords = !/nasıls|akşam|yesek|İyiyim/i.test(raw);
    return {
      ok: disk.length === 2 && onlyKeys && noWords && disk[0].kind === 'say' && disk[0].explicit === true && disk[1].kind === 'ignore' && disk[1].strict === true && disk[1].open === true && disk[1].words === 5 && !fs.existsSync(path.join(dir, '2020-01-01.jsonl')),
      note: JSON.stringify(disk)
    };
  });

  await check('Çalışan oturumu: büyüyünce ve soğuyunca yeni oturum (kısa özetle); büyük pencere eskisi gibi sürdürüyor', async () => {
    const chat = chats.newChat();
    chats.addUser(chat, 'Steam\'i aç', 'voice');
    chats.addAnswer(chat, { text: 'Açtım.', via: 'brain' });
    const key = 'claude-code|claude-sonnet-5-5';
    chats.noteSession('s-big', { context: 70000 });
    chats.brainDone(chat, { sessionId: 's-big', key, fresh: true });
    chats.addUser(chat, 'aşağı kaydır', 'voice');
    const big = chats.brainTurn(chat, 'aşağı kaydır', { key });
    chat.entries.at(-1).source = 'window';
    const win = chats.brainTurn(chat, 'aşağı kaydır', { key });
    chats.noteSession('s-small', { context: 20000 });
    chats.brainDone(chat, { sessionId: 's-small', key, fresh: true });
    chat.entries.at(-1).source = 'bar';
    const warm = chats.brainTurn(chat, 'aşağı kaydır', { key });
    const almost = (chat.claude.at = Date.now() - 20 * 60 * 1000, chats.brainTurn(chat, 'aşağı kaydır', { key }));
    chat.claude.at = Date.now() - 31 * 60 * 1000;
    const cold = chats.brainTurn(chat, 'aşağı kaydır', { key });
    delete chat.claude.at;
    const legacy = chats.brainTurn(chat, 'aşağı kaydır', { key });
    return {
      ok: big.fresh && big.rotated === 'size' && !big.sessionId && /Bu sohbette daha önce/.test(big.message) && /Steam'i aç/.test(big.message)
        && !win.fresh && win.sessionId === 's-big' && !warm.fresh && warm.sessionId === 's-small' && chat.claude.context === 20000
        && !almost.fresh && cold.fresh && cold.rotated === 'idle' && legacy.rotated === 'idle',
      note: `20 dk ${almost.fresh} · büyük ${big.rotated}/${big.fresh} · pencere ${win.sessionId} · sıcak ${warm.sessionId} · soğuk ${cold.rotated} · eski ${legacy.rotated}`
    };
  });

  await check('Durdurulan işin kullanımı bir kez yazılıyor; biten işin kullanımı sadece sonucundan', async () => {
    fs.rmSync(path.join(root, 'usage'), { recursive: true, force: true });
    process.env.FAKE_CLAUDE_SCRIPT = JSON.stringify([['uzun', [{ tool: 'desktop_click', ms: 60 }, { tool: 'desktop_click', ms: 60 }, { tool: 'desktop_click', ms: 2000 }, { say: 'bitti' }]], ['kısa', [{ say: 'tamam' }]]]);
    const ac = new AbortController();
    let tools = 0;
    const stopped = await run({ text: 'uzun iş', bin: FAKE, mcpConfig: MCP, signal: ac.signal, onEvent: ev => { if (ev.type === 'tool' && ++tools === 3) ac.abort(); } });
    await usage.flushUsage();
    const afterStop = usageLines().filter(l => l.who === 'worker');
    const done = await run({ text: 'kısa iş', bin: FAKE, mcpConfig: MCP, onEvent: () => {} });
    await usage.flushUsage();
    const all = usageLines().filter(l => l.who === 'worker');
    return {
      ok: stopped.stopped && afterStop.length === 1 && afterStop[0].cr > 0 && afterStop[0].n === 1 && done.text === 'tamam' && all.length === 2 && typeof done.context === 'number' && done.context > 0,
      note: `durduruldu ${stopped.stopped} · satır ${JSON.stringify(afterStop)} · sonra ${all.length} · bağlam ${done.context}`
    };
  });

  await check('Kapanış gidiş-dönüşünde yazılan söz kendi turu oluyor (alındı), cevapları birleşiyor; süreç bitince yazılan alınmıyor', async () => {
    process.env.FAKE_CLAUDE_SCRIPT = JSON.stringify([['^selam', [{ say: 'merhaba' }]], ['sayı', [{ say: '8 büyük' }]]]);
    let add = null;
    let r1 = null;
    const out = await run({ text: 'selam', bin: FAKE, mcpConfig: MCP, onEvent: ev => { if (ev.type === 'input') { add = ev.add; r1 = add('bir sayı söyle'); } } });
    const taken = await r1.taken;
    const after = add('geç kaldım');
    return { ok: r1.ok && taken === true && /merhaba/.test(out.text) && /8 büyük/.test(out.text) && after.ok === false && (await after.taken) === false, note: `${JSON.stringify(out.text)} · alındı ${taken} · sonra ${after.ok}` };
  });

  await check('İş sonucunda bitiyor, sürecin kapanmasını beklemiyor (sahte claude sonuçtan sonra 500 ms kalıyor); sonra add olmuyor', async () => {
    process.env.FAKE_CLAUDE_SCRIPT = JSON.stringify([['kısa', [{ say: 'tamam' }]]]);
    process.env.FAKE_LINGER_MS = '500';
    fs.rmSync(FAKE_LOG, { force: true });
    let add = null;
    const t = Date.now();
    try {
      const out = await run({ text: 'kısa iş', bin: FAKE, mcpConfig: MCP, onEvent: ev => { if (ev.type === 'input') add = ev.add; } });
      const ms = Date.now() - t;
      const pid = fakeLog().find(l => l.pid)?.pid;
      const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
      const aliveAtResolve = alive();
      const late = add('geç kaldım');
      await sleep(700);
      return { ok: out.text === 'tamam' && aliveAtResolve && !alive() && late.ok === false && (await late.taken) === false, note: `${ms} ms · çözülünce süreç ${aliveAtResolve ? 'açık' : 'kapalı'} · sonra ${alive() ? 'açık' : 'kapandı'} · add ${late.ok}` };
    } finally {
      delete process.env.FAKE_LINGER_MS;
    }
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
