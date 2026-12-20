// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Speaking only when there is something to tell (core/talk.js, core/router.js ANSWERS; 2026-12-17, the user: "her
// şeye kutuyla cevap vermesine, 'tamam' demesine gerek yok; kutuyu anlama göre, ben bir şey sorduğumda kullanalım").
// With stand-ins only: a made-up talker that streams its replies, the real fast path with made-up tools, the real
// runner with a made-up brain, a speaker that only writes down what it would say (and the silent-mode wrapper with a
// made-up note drawer). Throwaway Handry home; nothing on the Mac, no sound, no model.
//   - a fast command that worked says nothing; one that failed (the brain says it couldn't) is said;
//     "hangi uygulamalar açık" (apps_list) is said; ACT that worked says nothing, one the user refused is said;
//   - WORK with ANSWER: no: nothing at the start, one line once the job runs a while, nothing at a good end,
//     said when it fails; ANSWER: yes: the result is said;
//   - a SAY that is only "Tamam." is dropped, a leading "Tamam," is cut, a real answer is said;
//   - voice.confirmations: true is the old talkative way;
//   - silent mode (notes instead of a voice) follows the same rules;
//   - the island at the notch (~/.jevis/activity.json) gets the end of a fast command, an ACT and a loop.
// Usage: node tests/quiet-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-quiet-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'on';
delete process.env.JEVIS_ACT;
const CONFIG = path.join(root, 'config.json');
// the wait line after 0.3 s instead of 4 s
const QUIET_CONFIG = { voice: { mode: { waitSeconds: 0.3 } } };
fs.writeFileSync(CONFIG, JSON.stringify(QUIET_CONFIG));

const { resetConfig } = await import('../core/config.js');
const router = await import('../core/router.js');
const { runCommand } = await import('../core/runner.js');
const { createTalk, ackOnly, dropAck } = await import('../core/talk.js');
const { createTalker } = await import('../core/talker.js');
const { actJob } = await import('../core/act.js');
const loop = await import('../core/loop.js');
const { createSilentSpeaker } = await import('../voice/silent-speaker.js');
resetConfig();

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

/** A speaker that only writes down what it would say (say() and streamed answers, one entry per answer). */
function fakeSpeaker() {
  const sp = { said: [] };
  sp.say = text => { sp.said.push(String(text)); };
  sp.stream = () => { let buf = ''; return { push: d => { buf += d; }, end: () => { if (buf.trim()) sp.said.push(buf.trim()); buf = ''; }, cancel: () => { buf = ''; } }; };
  sp.speaking = () => false;
  sp.hush = () => false;
  sp.recent = () => '';
  sp.lastSpokeAt = () => 0;
  sp.on = () => {};
  sp.warm = () => {};
  sp.engineName = () => 'fake';
  return sp;
}

/** Stand-in tools; fail: tool names that answer with an error; deny: the user says no. */
function fakeTools({ fail = [], deny = [] } = {}) {
  const t = { calls: [] };
  t.callTool = async (name, args) => {
    t.calls.push({ name, args });
    if (deny.includes(name)) return { content: [{ type: 'text', text: `Kullanıcı izin vermedi: ${args.target || ''}` }], isError: true };
    if (fail.includes(name)) return { content: [{ type: 'text', text: 'NOT_FOUND: pencere yok' }], isError: true };
    if (name === 'desktop_apps') return { content: [{ type: 'text', text: '▶ Finder (com.apple.finder)\nSafari (com.apple.Safari)' }] };
    return { content: [{ type: 'text', text: `ok ${name}` }] };
  };
  t.frontmost = async () => ({ app: 'Finder', bundleId: 'com.apple.finder', pid: 1 });
  return t;
}

const BLOCK = 'TextEdit — "Adsız"\n[button] İptal\n[button] Kaydet';

/** The whole talk: made-up talker (its replies in order), the real fast path and runner, a made-up brain. */
function rig({ replies = [], speaker = fakeSpeaker(), tools = fakeTools(), brain = 'Bitti.', brainMs = 20 } = {}) {
  const model = { calls: [], replies: [...replies] };
  const transport = async (message, { onDelta }) => {
    model.calls.push(message);
    const reply = model.replies.shift() ?? 'IGNORE';
    await sleep(20);
    for (let i = 0; i < reply.length; i += 5) { onDelta(reply.slice(i, i + 5)); await sleep(1); }
    return { firstMs: 20, ms: 30 };
  };
  router.useFakes(tools);
  const r = { model, speaker, tools, jobs: [] };
  r.talk = createTalk({
    talker: createTalker({ transport }),
    speaker,
    startJob: args => {
      r.jobs.push(args);
      const done = runCommand({ text: args.text, command: args.command, decision: args.decision, fast: args.fast, note: args.note, onEvent: args.onEvent, chat: false, source: args.source,
        brainOverride: { id: 'test', label: 'Test', run: async () => { await sleep(brainMs); return { text: typeof brain === 'function' ? brain() : brain, sessionId: 's' }; } } });
      return { done, abort() {} };
    },
    startActs: args => ({ done: actJob({ actions: args.actions, text: args.text, callTool: tools.callTool, onEvent: args.onEvent, worker: async () => ({ type: 'done', text: 'beyin', brain: 'test' }) }), abort() {} }),
    guessFast: text => router.judge(text),
    context: async ({ full } = {}) => ({ screen: 'TextEdit — "Adsız"', ...(full ? { screenFull: BLOCK, screenAgeMs: 500 } : {}) })
  });
  r.say = (text, extra = {}) => r.talk.handle({ text, source: 'voice', ...extra }, () => {});
  return r;
}
const said = r => r.speaker.said.join(' | ');

async function withConfig(cfg, fn) {
  fs.writeFileSync(CONFIG, JSON.stringify(cfg));
  resetConfig();
  try { return await fn(); } finally { fs.writeFileSync(CONFIG, JSON.stringify(QUIET_CONFIG)); resetConfig(); }
}

try {
  await check('Onay sözcükleri: "Tamam." / "Hemen!" / "On it." yalnız başına hiç, "Tamam, …" baştan kırpılıyor; gerçek cevap kalıyor', async () => {
    const cases = { a: dropAck('Tamam.'), b: dropAck('Hemen!'), c: dropAck('On it.'), d: dropAck('Tamam, yarın saat üçte toplantın var.'), e: dropAck('Anladım. Tamam, Canberra.'), f: dropAck('Canberra.'), g: dropAck('Tamam mı, emin misin?') };
    const ok = !cases.a && !cases.b && !cases.c && cases.d === 'Yarın saat üçte toplantın var.' && cases.e === 'Canberra.' && cases.f === 'Canberra.' && cases.g === 'Tamam mı, emin misin?' && ackOnly('sure, will do') && !ackOnly('sesi kıstım');
    return { ok, note: JSON.stringify(cases) };
  });

  await check('Hızlı komut olunca sessiz; olmayınca (beyin yapamadığını söyler) söyleniyor; "hangi uygulamalar açık" söyleniyor', async () => {
    const a = rig();
    const ok1 = await a.say('Handry sesi biraz kıs');
    const b = rig({ tools: fakeTools({ fail: ['mac_action'] }), brain: 'Yapamadım: ses ayarına ulaşılamadı.' });
    await b.say('Handry sesi biraz kıs');
    const c = rig();
    await c.say('Handry hangi uygulamalar açık');
    return {
      ok: ok1.kind === 'fast' && a.tools.calls[0]?.name === 'mac_action' && !a.speaker.said.length && /Yapamadım/.test(said(b)) && /Açık uygulamalar: Finder, Safari/.test(said(c)),
      note: `olan: "${said(a)}" · olmayan: "${said(b)}" · uygulamalar: "${said(c)}"`
    };
  });

  await check('ACT olunca sessiz; kullanıcı "hayır" derse söyleniyor', async () => {
    const a = rig({ replies: ['ACT: Kaydet\nclick "Kaydet"'] });
    const outA = await a.say('Handry şunu bir kaydediver');
    const b = rig({ replies: ['ACT: Kaydet\nclick "Kaydet"'], tools: fakeTools({ deny: ['desktop_click'] }) });
    const outB = await b.say('Handry şunu bir kaydediver');
    return { ok: outA.kind === 'act' && !a.speaker.said.length && outB.kind === 'act' && /yapmadım/.test(said(b)), note: `olan: "${said(a)}" · reddedilen: "${said(b)}"` };
  });

  await check('WORK (ANSWER: no): başta hiçbir şey, iş sürerse bir kez kısa satır, iyi bitince sessiz; olmazsa söyleniyor', async () => {
    const a = rig({ replies: ['WORK:\nTASK: Masaüstündeki PDF\'leri bir klasörde topla.\nANSWER: no'], brainMs: 700, brain: 'PDF\'leri Raporlar klasörüne taşıdım.' });
    const job = a.say('Handry masaüstündeki pdfleri bir klasörde topla');
    await sleep(150);
    const atStart = [...a.speaker.said];
    const out = await job;
    const b = rig({ replies: ['WORK: Topluyorum.\nTASK: PDF\'leri topla.\nANSWER: no'], brain: 'Maalesef yapamadım: masaüstüne erişim yok.' });
    await b.say('Handry pdfleri topla');
    return {
      ok: out.kind === 'work' && !atStart.length && a.speaker.said.length === 1 && a.speaker.said[0] === 'Bakıyorum.' && /yapamadım/.test(said(b)) && !/Topluyorum/.test(said(b)),
      note: `başta: ${JSON.stringify(atStart)} · sonra: ${JSON.stringify(a.speaker.said)} · olmayan: "${said(b)}"`
    };
  });

  await check('WORK (ANSWER: yes): sonuç söyleniyor; konuşanın kendi satırı uzun beklemede söyleniyor', async () => {
    const a = rig({ replies: ['WORK: Sayıyorum.\nTASK: Masaüstündeki dosyaları say.\nANSWER: yes'], brainMs: 600, brain: 'Masaüstünde 12 dosya var.' });
    await a.say('Handry masaüstümde kaç dosya var');
    return { ok: a.speaker.said.join('|') === 'Sayıyorum.|Masaüstünde 12 dosya var.', note: said(a) };
  });

  await check('SAY: sadece "Tamam." söylenmiyor, gerçek cevap söyleniyor', async () => {
    const a = rig({ replies: ['SAY: Tamam.', 'SAY: Tamam, Canberra.', 'SAY: Avustralya\'nın başkenti Canberra.'] });
    await a.say('Handry şunu bil');
    const first = [...a.speaker.said];
    await a.say('Handry Avustralya\'nın başkenti ne');
    await a.say('Handry Avustralya\'nın başkenti neresiydi');
    return { ok: !first.length && a.speaker.said.join('|') === 'Canberra.|Avustralya\'nın başkenti Canberra.', note: `${JSON.stringify(first)} · ${said(a)}` };
  });

  await check('İş sürerken yandaki hızlı komut: olunca sessiz, olmayınca (sideFast failed) söyleniyor', async () => {
    const speaker = fakeSpeaker();
    let release;
    const side = { next: [] };
    const talk = createTalk({
      talker: createTalker({ transport: async (m, { onDelta }) => { onDelta(side.next.shift() || 'IGNORE'); return { firstMs: 1, ms: 2 }; } }),
      speaker,
      startJob: () => ({ done: new Promise(r => { release = () => r({ type: 'done', text: 'Bitti.', brain: 'test' }); }), abort() {} }),
      sideFast: async text => (/kıs/.test(text) ? { handled: true, text: 'Ses %30.', answer: false, failed: false } : { handled: true, text: '"Kaydet" bulunamadı.', answer: false, failed: true })
    });
    side.next.push('WORK:\nTASK: uzun iş\nANSWER: no');
    const job = talk.handle({ text: 'Handry uzun bir iş yap', source: 'voice' }, () => {});
    await sleep(30);
    side.next.push('DO: sesi kıs');
    await talk.handle({ text: 'Handry sesi kıs', source: 'voice' }, () => {});
    const afterOk = [...speaker.said];
    side.next.push('DO: Kaydet\'e bas');
    await talk.handle({ text: 'Handry Kaydet\'e bas', source: 'voice' }, () => {});
    release();
    await job;
    return { ok: !afterOk.length && speaker.said.includes('"Kaydet" bulunamadı.'), note: `olan: ${JSON.stringify(afterOk)} · sonra: ${JSON.stringify(speaker.said)}` };
  });

  await check('voice.confirmations: true eski yol: hızlı komutun sonucu, WORK satırı hemen ve iyi sonuç söyleniyor', () => withConfig({ voice: { confirmations: true } }, async () => {
    const a = rig();
    await a.say('Handry sesi biraz kıs');
    const b = rig({ replies: ['WORK: Tamam, topluyorum.\nTASK: PDF\'leri topla.'], brain: 'PDF\'leri topladım.' });
    await b.say('Handry pdfleri topla');
    return { ok: /ok mac_action/.test(said(a)) && b.speaker.said[0] === 'Tamam, topluyorum.' && /PDF'leri topladım/.test(said(b)), note: `${said(a)} · ${said(b)}` };
  }));

  await check('Sessiz mod (not kutusu): aynı kurallar: hızlı komutta not yok, soru cevabında var', async () => {
    const notes = [];
    const speaker = createSilentSpeaker(fakeSpeaker(), { on: () => true, draw: async o => { notes.push(o.text); return `n${notes.length}`; }, clear: () => {} });
    const a = rig({ speaker, replies: ['SAY: Tamam.'] });
    await a.say('Handry sesi biraz kıs');
    await a.say('Handry aşağı kaydır');
    await a.say('Handry şunu bil');
    const quietNotes = notes.length;
    await a.say('Handry hangi uygulamalar açık');
    await sleep(50);
    return { ok: quietNotes === 0 && notes.length === 1 && /Açık uygulamalar/.test(notes[0]), note: `komut ve "Tamam.": ${quietNotes} not · soru: ${JSON.stringify(notes)}` };
  });

  await check('Çentikteki ada: hızlı komut, ACT ve döngünün sonu activity.json\'a yazılıyor (olmayan tetikleyici adımı: hata)', async () => {
    const file = path.join(root, 'activity.json');
    const last = () => JSON.parse(fs.readFileSync(file, 'utf8')).kind;
    const tools = fakeTools();
    router.useFakes(tools);
    fs.writeFileSync(file, JSON.stringify({ kind: 'tool' }));
    await runCommand({ text: 'aşağı kaydır', chat: false, onEvent: () => {} });
    const fast = last();
    router.useFakes(fakeTools({ fail: ['desktop_scroll'] }));
    fs.writeFileSync(file, JSON.stringify({ kind: 'tool' }));
    const plan = { steps: [{ text: 'aşağı kaydır', decision: { route: 'scroll', confidence: 1, intent: 'do_now', answers: {}, args: { direction: 'down' }, ms: 0, local: true, certain: true } }], fast: true, single: true, trigger: 'sonraki' };
    await runCommand({ text: 'sonraki', command: 'aşağı kaydır', decision: plan, chat: false, onEvent: () => {} });
    const failed = last();
    fs.writeFileSync(file, JSON.stringify({ kind: 'tool' }));
    await actJob({ actions: [{ op: 'click', target: 'Kaydet' }], text: 'kaydet', callTool: tools.callTool });
    const act = last();
    fs.writeFileSync(file, JSON.stringify({ kind: 'tool' }));
    loop.startLoop?.({ label: 'x', everyMs: 60000, run: async () => ({ text: 'ok' }), front: async () => ({ bundleId: 'a' }), stopped: () => false });
    await sleep(30);
    fs.writeFileSync(file, JSON.stringify({ kind: 'tool' }));
    loop.stopLoop('hush', { quiet: true });
    const looped = last();
    return { ok: fast === 'done' && failed === 'error' && act === 'done' && looped === 'done', note: `hızlı: ${fast} · olmayan tetikleyici: ${failed} · ACT: ${act} · döngü sonu: ${looped}` };
  });
} finally {
  router.useFakes(null);
  try { loop.stopLoop('test', { quiet: true }); } catch {}
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
