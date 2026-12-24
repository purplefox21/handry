// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The single mind as the main path (core/talk.js with a pilot, S14). Stand-ins only: a made-up pilot that follows
// the contract of core/pilot.js (scripted per utterance: words, tool calls, waits, WORK lines, rejecting), a made-up
// talker (the doorkeeper for cold unnamed speech, and the fallback), made-up jobs, a speaker that only writes down
// what it would say. Throwaway Handry home; no model, no tools, nothing on the Mac.
//   - the sure rules still come first (the pilot isn't asked), and what they did reaches the pilot's next message;
//   - a sentence said on purpose: one pilot turn, its words streamed to the speaker, its tools as steps, the lock
//     from the first tool to the end (also when it rejects), the latency entry (path pilot, firstToolMs), the chat
//     record with the steps; a silent turn says nothing and gets a "Yaptım: …" line;
//   - cold unnamed speech: the talker keeps the door (IGNORE → the pilot is never asked; anything else → the pilot);
//   - IGNORE / NOTE / WORK / ADD / NEW / CANCEL from the pilot; a tool while a job runs stops the turn;
//   - words during a turn join it (add), both requests end; "dur" and the Stop button interrupt it;
//   - a pilot that rejects or isn't available, fast: false, the pen or another brain: today's talker;
//   - busy elsewhere: a line in its message; a question from it keeps the next unnamed answer explicit.
// Usage: node tests/pilot-talk-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-pilot-talk-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'on';
delete process.env.JEVIS_ACT;
// the conversation window short (0.05 s), so unnamed speech is cold again a moment later
fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ voice: { mode: { conversationSeconds: 0.05, waitSeconds: 0.3 } } }));

const { resetConfig } = await import('../core/config.js');
const router = await import('../core/router.js');
const { createTalk } = await import('../core/talk.js');
const { createTalker } = await import('../core/talker.js');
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
  return sp;
}

/**
 * A made-up pilot (the contract of core/pilot.js). Each turn takes the next script: { steps: [{ say } | { tool, args,
 * isError } | { wait } | { reject }], ignore, note, work, reject }. interrupt() makes the running turn resolve
 * interrupted; add() joins a running turn.
 */
function fakePilot(scripts = []) {
  const p = { calls: [], adds: [], interrupts: 0, scripts: [...scripts], ok: true, model: 'claude-sonnet-5-5' };
  let cur = null;
  p.available = () => (p.ok ? { ok: true } : { ok: false, reason: 'kapalı' });
  p.warm = () => true;
  p.keepWarmWhile = () => {};
  p.stop = () => {};
  Object.defineProperty(p, 'running', { get: () => true });
  Object.defineProperty(p, 'busy', { get: () => Boolean(cur) });
  p.add = message => { if (!cur) return false; p.adds.push(message); cur.added = true; return true; };
  p.interrupt = async () => { p.interrupts++; cur?.stop(); };
  p.turn = async (message, { onSpeech = () => {}, onTool = () => {}, onToolResult = () => {} } = {}) => {
    p.calls.push(message);
    const sc = p.scripts.shift() || {};
    const t0 = Date.now();
    let stopped = false;
    let wake = null;
    const me = { added: false, stop: () => { stopped = true; wake?.(); } };
    cur = me;
    const pause = ms => new Promise(r => { wake = r; setTimeout(r, ms); });
    const tools = [];
    let firstToolMs = null;
    let say = '';
    try {
      if (sc.reject) { await pause(5); throw new Error(sc.reject); }
      for (const st of sc.steps || []) {
        if (stopped) break;
        if (st.wait) await pause(st.wait);
        if (stopped) break;
        if (st.reject) throw new Error(st.reject);
        if (st.say) { say += st.say; for (const piece of st.say.match(/[\s\S]{1,6}/g)) onSpeech(piece); }
        if (st.tool) {
          firstToolMs ??= Date.now() - t0;
          onTool({ name: st.tool, args: st.args || {} });
          tools.push({ name: st.tool, args: st.args || {}, isError: Boolean(st.isError) });
          await sleep(1);
          onToolResult({ name: st.tool, text: st.isError ? 'NOT_FOUND' : 'ok', isError: Boolean(st.isError) });
        }
        await sleep(1);
      }
    } finally {
      if (cur === me) cur = null;
    }
    if (stopped) return { say: '', ignore: false, work: null, note: '', tools, firstMs: 5, firstToolMs, ms: Date.now() - t0, rounds: 1, interrupted: true, added: me.added };
    return { say, ignore: Boolean(sc.ignore), work: sc.work || null, note: sc.note || '', tools, firstMs: 5, firstToolMs, ms: Date.now() - t0, rounds: 1, interrupted: false, added: me.added };
  };
  return p;
}

const BLOCK = 'TextEdit — "Adsız"\n[button] İptal\n[button] Kaydet';

/** The talk with a made-up pilot, talker (its replies in order), jobs and fast path. */
function rig({ scripts = [], replies = [], jobText = 'Bitti.', jobMs = 30, busyElsewhere = false, lockFree = true, defaultBrain = 'claude-code', pilot = true } = {}) {
  const talkerCalls = [];
  const queue = [...replies];
  const transport = async (message, { onDelta }) => {
    talkerCalls.push(message);
    const reply = queue.shift() ?? 'IGNORE';
    await sleep(5);
    for (let i = 0; i < reply.length; i += 5) onDelta(reply.slice(i, i + 5));
    return { firstMs: 5, ms: 10 };
  };
  const r = { speaker: fakeSpeaker(), jobs: [], locks: [], records: [], facts: [], talkerCalls, side: [], guesses: [] };
  r.pilot = pilot ? fakePilot(scripts) : null;
  r.busy = busyElsewhere;
  r.talk = createTalk({
    talker: createTalker({ transport }),
    speaker: r.speaker,
    pilot: r.pilot,
    pilotActing: (on, extra) => { r.locks.push(on); if (on) r.abort = extra?.abort; return on ? lockFree : true; },
    busyElsewhere: () => r.busy,
    defaultBrain: () => defaultBrain,
    startJob: args => {
      r.jobs.push(args);
      const fast = Boolean(args.decision);
      let end;
      const done = new Promise(res => {
        const t = setTimeout(() => res(fast ? { type: 'done', text: 'Ses %40.', fast: true } : { type: 'done', text: typeof jobText === 'function' ? jobText(args) : jobText, brain: 'test' }), fast ? 5 : jobMs);
        end = () => { clearTimeout(t); res({ type: 'done', text: 'Durduruldu.', stopped: true }); };
      });
      return { done, abort: () => { r.aborted = (r.aborted || 0) + 1; end(); } };
    },
    sideFast: async text => { r.side.push(text); return { handled: true, text: 'ok' }; },
    guessFast: (text, opts) => { r.guesses.push(opts?.sureOnly ? 'sure' : 'full'); return router.judge(text, opts); },
    context: async ({ full } = {}) => ({ screen: 'TextEdit — "Adsız"', ...(full ? { screenFull: BLOCK, screenAgeMs: 400, screenCheckedMs: 100, screenRead: true } : {}) }),
    record: entry => r.records.push(entry),
    memorize: fact => r.facts.push(fact),
    dialogOpen: () => false
  });
  r.events = [];
  r.say = (text, extra = {}) => r.talk.handle({ text, source: 'voice', ...extra }, ev => r.events.push(ev));
  r.type = (text, extra = {}) => r.talk.handle({ text, source: 'bar', ...extra }, ev => r.events.push(ev));
  return r;
}
const said = r => r.speaker.said.join(' | ');
const NO_RULE = 'Handry şu raporu Ali için biraz daha resmi hale getirir misin';

router.useFakes({ callTool: async () => ({ content: [{ type: 'text', text: 'ok' }] }), frontmost: async () => ({ app: 'TextEdit', bundleId: 'com.apple.TextEdit', pid: 1 }) });

try {
  await check('Kesin kural önce: "sesi biraz kıs" hızlı yoldan, pilot sorulmuyor; yaptığı pilotun sonraki mesajına gidiyor', async () => {
    const r = rig({ scripts: [{ steps: [{ say: 'Tamam.' }] }] });
    const a = await r.type('sesi biraz kıs');
    const callsAfterRule = r.pilot.calls.length;
    await r.type(NO_RULE);
    return { ok: a.kind === 'fast' && callsAfterRule === 0 && r.jobs[0]?.decision && /hızlı yol "sesi biraz kıs"/.test(r.pilot.calls[0] || ''), note: `${a.kind} · pilot ${callsAfterRule} · ${clip(r.pilot.calls[0])}` };
  });

  await check('Bilerek söylenen cümle: tek pilot turu, sözler sese akıyor, araçlar adım, kilit ilk araçta alınıp sonda bırakılıyor; gecikme ve sohbet kaydı', async () => {
    const r = rig({ scripts: [{ steps: [{ tool: 'desktop_type', args: { text: 'rapor' } }, { tool: 'desktop_click', args: { target: 'Kaydet' } }, { say: 'Rapor adıyla kaydettim.' }] }] });
    const out = await r.say('Handry bu dosyanın adını rapor yap ve sakla lütfen');
    const tools = r.events.filter(e => e.type === 'tool').map(e => e.name);
    const deltas = r.events.filter(e => e.type === 'talk' && e.phase === 'reply').map(e => e.delta).join('');
    const lat = r.talk.latency();
    const last = lat.recent.at(-1);
    const rec = r.records[0];
    const ok = out.kind === 'pilot' && out.path === 'pilot' && out.model === 'claude-sonnet-5-5' && r.pilot.calls.length === 1
      && /Ekranda şu an/.test(r.pilot.calls[0]) && /Duyulan: "/.test(r.pilot.calls[0])
      && said(r) === 'Rapor adıyla kaydettim.' && deltas === 'Rapor adıyla kaydettim.' && tools.join() === 'desktop_type,desktop_click'
      && r.locks.join() === 'true,false' && last.path === 'pilot' && typeof last.firstToolMs === 'number' && typeof lat.median.firstToolMs === 'number'
      && rec?.via === 'pilot' && rec.steps?.length === 2 && rec.model === 'claude-sonnet-5-5' && rec.answer === 'Rapor adıyla kaydettim.' && !r.jobs.length;
    return { ok, note: `${out.kind}/${out.path} · söz "${said(r)}" · araçlar ${tools} · kilit ${r.locks} · gecikme ${JSON.stringify(last)} · kayıt ${JSON.stringify(rec)}` };
  });

  await check('Sessiz tur (araç kullandı, söz yok): söylenmiyor, çubukta ve kayıtta "Yaptım: …" satırı', async () => {
    const r = rig({ scripts: [{ steps: [{ tool: 'desktop_click', args: { target: 'Mağaza' } }] }] });
    const out = await r.say('Handry mağazaya bir girelim bakalım');
    const end = r.events.find(e => e.type === 'talk' && e.phase === 'end');
    return { ok: out.kind === 'pilot' && !r.speaker.said.length && /^Yaptım: desktop_click\(Mağaza\)/.test(end?.text || '') && /^Yaptım/.test(r.records[0]?.answer || ''), note: `söz "${said(r)}" · çubuk "${end?.text}" · kayıt "${r.records[0]?.answer}"` };
  });

  await check('Arkada çalış açılınca açık oturum da duyar: her mesajda satır; kapalıyken yok', async () => {
    const ask = async mode => {
      process.env.JEVIS_BACKGROUND = mode;
      try { const r = rig({ scripts: [{ steps: [{ say: 'Olur.' }] }] }); await r.say('Handry bu dosyanın adını rapor yap ve sakla lütfen'); return r.pilot.calls[0] || ''; } finally { delete process.env.JEVIS_BACKGROUND; }
    };
    const on = await ask('on'), off = await ask('off');
    return { ok: /\[Arkada çalış açık:/.test(on) && off.length > 0 && !/Arkada çalış/.test(off), note: clip(on.match(/\[Arkada[^\]]*\]/)?.[0]) };
  });
  await check('Soğuk adsız söz: kapıcı (konuşan) IGNORE derse pilot hiç sorulmuyor', async () => {
    const r = rig({ replies: ['IGNORE'], scripts: [{ steps: [{ say: 'Olmamalı.' }] }] });
    const out = await r.say('akşam ne yesek ya bilmiyorum', { open: true, confidence: 0.9 });
    return { ok: out.kind === 'ignore' && r.pilot.calls.length === 0 && r.talkerCalls.length === 1 && !r.speaker.said.length, note: `${out.kind} · pilot ${r.pilot.calls.length} · konuşan ${r.talkerCalls.length}` };
  });

  await check('Soğuk adsız söz: kapıcı SAY derse sözleri kullanılmıyor, pilot soruluyor', async () => {
    const r = rig({ replies: ['SAY: Merhaba, buradayım.'], scripts: [{ steps: [{ say: 'Saat üçte toplantın var.' }] }] });
    const out = await r.say('bugün toplantım var mıydı acaba', { open: true, confidence: 0.9 });
    return { ok: out.kind === 'pilot' && r.pilot.calls.length === 1 && said(r) === 'Saat üçte toplantın var.' && !/Merhaba/.test(said(r)), note: `${out.kind} · söz "${said(r)}"` };
  });

  await check('Pilot IGNORE: yazılan söz için "Bunu tam anlayamadım…", adsız için sessiz', async () => {
    const r = rig({ scripts: [{ ignore: true }] });
    const out = await r.type('hmm şey yani');
    const end = r.events.find(e => e.type === 'talk' && e.phase === 'end');
    return { ok: out.kind === 'unclear' && /tam anlayamadım/.test(end?.text || ''), note: `${out.kind} · ${end?.text}` };
  });

  await check('Pilot NOTE: hafızaya yazılıyor', async () => {
    const r = rig({ scripts: [{ steps: [{ say: 'Güzel.' }], note: 'Kullanıcı kahveyi sütsüz içer.' }] });
    await r.type('kahveyi hep sütsüz içerim bu arada');
    return { ok: r.facts.join() === 'Kullanıcı kahveyi sütsüz içer.', note: r.facts.join(' | ') };
  });

  await check('Pilot WORK: çalışan işi kullanıcının sözleriyle başlıyor (görev notu, hızlı yol yok); söylenen söz tekrar edilmiyor, ANSWER: yes sonucu söylüyor', async () => {
    const r = rig({ jobText: 'Form gönderildi.', scripts: [{ steps: [{ say: 'Formu dolduruyorum, biraz sürer.' }], work: { kind: 'WORK', task: 'kargo formunu doldur', answer: true } }] });
    const out = await r.say('Handry kargo formunu benim bilgilerimle doldur');
    const job = r.jobs[0];
    return {
      ok: out.kind === 'work' && job?.text === 'kargo formunu benim bilgilerimle doldur' && /kargo formunu doldur/.test(job.note || '') && job.fast === false
        && said(r) === 'Formu dolduruyorum, biraz sürer. | Form gönderildi.',
      note: `${out.kind} · iş ${JSON.stringify({ text: job?.text, note: job?.note, fast: job?.fast })} · söz "${said(r)}"`
    };
  });

  await check('İş sürerken ADD / NEW / CANCEL: sıraya ekleniyor, yerine geçiyor, durduruluyor', async () => {
    const r = rig({ jobMs: 200, scripts: [
      { work: { kind: 'WORK', task: 'tabloyu doldur', answer: false } },
      { steps: [{ say: 'Onu da eklerim.' }], work: { kind: 'ADD', task: 'bir de kaydet', answer: false } }
    ] });
    const first = r.type('tabloyu bu verilerle doldurur musun lütfen');
    await sleep(40);
    const add = await r.type('bir de onu bitirince masaüstüne kopyala');
    await first;
    const addOk = add.kind === 'add' && r.jobs.length === 2 && /bir de/.test(r.jobs[1].text);

    const n = rig({ jobMs: 300, scripts: [{ work: { kind: 'WORK', task: 'a', answer: false } }, { work: { kind: 'NEW', task: 'yerine b', answer: false } }] });
    const old = n.type('uzun bir işi başlat şimdi lütfen');
    await sleep(40);
    const nw = await n.type('vazgeçtim onun yerine başka birini yapalım');
    const oldDone = await old;
    const newOk = nw.kind === 'new' && n.aborted === 1 && n.jobs.length === 2 && /yerine b/.test(n.jobs[1].note || '') && oldDone.kind === 'work';

    const c = rig({ jobMs: 300, scripts: [{ work: { kind: 'WORK', task: 'a', answer: false } }, { steps: [{ say: 'Durdurdum.' }], work: { kind: 'CANCEL', task: '', answer: null } }] });
    const run = c.type('uzun bir işi başlat şimdi lütfen');
    await sleep(40);
    const cn = await c.type('tamam o işi artık bırakabilirsin');
    await run;
    const cancelOk = cn.kind === 'cancel' && c.aborted === 1 && c.jobs.length === 1;
    return { ok: addOk && newOk && cancelOk, note: `ADD ${add.kind}/${r.jobs.map(j => j.text).join(' // ')} · NEW ${nw.kind}/${n.aborted} · CANCEL ${cn.kind}/${c.aborted}` };
  });

  await check('İş sürerken pilot ekrana dokunan araç çağırırsa tur kesiliyor ve sonraki mesajına not; memory_save serbest', async () => {
    const r = rig({ jobMs: 400, lockFree: false, scripts: [
      { work: { kind: 'WORK', task: 'a', answer: false } },
      { steps: [{ tool: 'memory_save', args: { text: 'x' } }, { wait: 20 }, { tool: 'desktop_click', args: { target: 'Kaydet' } }, { wait: 200 }, { say: 'Olmamalı.' }] },
      { steps: [{ say: 'Tamam.' }] }
    ] });
    const run = r.type('uzun bir işi başlat şimdi lütfen');
    await sleep(40);
    const mid = await r.type('şu düğmeye de bir bakıver bakalım');
    await r.type('ne durumdayız peki şimdi');
    await run;
    return { ok: mid.kind === 'cancel' && r.pilot.interrupts === 1 && /iş sürerken desktop_click/i.test(r.pilot.calls[2] || '') && !/Olmamalı/.test(said(r)), note: `${mid.kind} · kesme ${r.pilot.interrupts} · ${clip(r.pilot.calls[2], 400)}` };
  });

  await check('Tur sürerken gelen söz turа katılıyor (add); iki istek de bitiyor', async () => {
    const r = rig({ scripts: [{ steps: [{ tool: 'desktop_open_app', args: { name: 'TextEdit' } }, { wait: 150 }, { say: 'İkisini de yaptım.' }] }] });
    const a = r.type('TextEdit\'i aç ve oraya bir şeyler yazalım');
    await sleep(40);
    const b = await r.type('bir de başlığı büyük harfle yazıver');
    const first = await a;
    return { ok: r.pilot.adds.length === 1 && r.pilot.calls.length === 1 && b.kind === 'pilot' && b.added === true && first.kind === 'pilot' && /bir de başlığı/.test(r.records[0]?.text || ''), note: `ekleme ${r.pilot.adds.length} · ${first.kind}/${b.kind} · kayıt "${r.records[0]?.text}"` };
  });

  await check('"dur" (söylenen bir şey yokken) ve Durdur düğmesi turu kesiyor (interrupt)', async () => {
    const r = rig({ scripts: [{ steps: [{ tool: 'desktop_click', args: { target: 'A' } }, { wait: 400 }, { say: 'Olmamalı.' }] }] });
    const a = r.type('sırayla bütün sekmeleri gezelim istersen');
    await sleep(40);
    const d = await r.type('dur');
    const first = await a;
    const s = rig({ scripts: [{ steps: [{ tool: 'desktop_click', args: { target: 'A' } }, { wait: 400 }, { say: 'Olmamalı.' }] }] });
    const b = s.type('sırayla bütün sekmeleri gezelim istersen');
    await sleep(40);
    s.talk.stopped();
    const second = await b;
    return { ok: d.kind === 'cancel' && r.pilot.interrupts === 1 && first.kind === 'cancel' && s.pilot.interrupts >= 1 && second.kind === 'cancel' && !said(r) && !said(s) && r.locks.join() === 'true,false', note: `dur ${d.kind}/${first.kind} · stop ${second.kind} · kilit ${r.locks}` };
  });

  await check('Acil durdurmadan sonraki yeni söz araçları açar; hazırlanırken basılan ⌥Esc turu başlatmaz; "vazgeç"in bayrağı iş bitince kalkar', async () => {
    const stop = await import('../guard/stop.js');
    const r = rig({ scripts: [{ steps: [{ tool: 'desktop_click', args: { target: 'A' } }] }] });
    stop.requestStop('arayüz');
    await sleep(15);
    const before = stop.isStopped();
    const d = await r.type('şuraya bir tıklayıver bakalım');
    const after = stop.isStopped();
    // pressed after the request began: it stays, nothing may start
    const since = Date.now();
    await sleep(5);
    stop.requestStop('arayüz');
    const late = stop.liftStop(since) === false && stop.isStopped();
    stop.endCancel(); // (not a cancelled job's flag: stays)
    const kept = stop.isStopped();
    stop.requestStop(stop.CANCELLED);
    stop.endCancel();
    const lifted = !stop.isStopped();
    return { ok: before && d.kind === 'pilot' && !after && late && kept && lifted, note: `${d.kind} · önce ${before}, sonra ${after}` };
  });

  await check('Pilot reddederse (hiç adım yoksa) bugünkü konuşan cevaplıyor; bir adımdan sonra reddederse kilit yine bırakılıyor', async () => {
    const r = rig({ replies: ['SAY: Buradayım.'], scripts: [{ reject: 'sınır doldu' }] });
    const out = await r.say('Handry orada mısın acaba duyuyor musun');
    const f = rig({ scripts: [{ steps: [{ tool: 'desktop_click', args: { target: 'A' } }, { reject: 'boom' }] }] });
    const half = await f.type('şuraya bir tıklayıver bakalım');
    return { ok: out.kind === 'say' && /Buradayım/.test(said(r)) && half.kind === 'pilot' && half.failed === true && f.locks.join() === 'true,false', note: `${out.kind} "${said(r)}" · yarıda ${half.kind}/${half.failed} · kilit ${f.locks}` };
  });

  await check('Pilot hazır değil / fast: false / kalem / başka beyin: bugünkü konuşan', async () => {
    const kinds = [];
    const a = rig({ replies: ['SAY: Tamam.'] }); a.pilot.ok = false; kinds.push((await a.type('orada mısın acaba duyuyor musun')).kind, a.pilot.calls.length);
    const b = rig({ replies: ['SAY: Tamam.'] }); kinds.push((await b.type('orada mısın acaba duyuyor musun', { fast: false })).kind, b.pilot.calls.length);
    const c = rig({ replies: ['SAY: Tamam.'] }); kinds.push((await c.type('bu çizdiğim ne', { marks: true })).kind, c.pilot.calls.length);
    const d = rig({ replies: ['SAY: Tamam.'] }); kinds.push((await d.type('orada mısın acaba duyuyor musun', { brainId: 'google' })).kind, d.pilot.calls.length);
    const e = rig({ replies: ['SAY: Tamam.'], defaultBrain: 'google' }); kinds.push((await e.type('orada mısın acaba duyuyor musun')).kind, e.pilot.calls.length);
    return { ok: kinds.join() === 'say,0,say,0,say,0,say,0,say,0', note: kinds.join() };
  });

  await check('Başka bir iş çalışırken (zamanlayıcı, pencere) mesajda "araç kullanma" satırı', async () => {
    const r = rig({ busyElsewhere: true, scripts: [{ steps: [{ say: 'Tamam.' }] }] });
    await r.type(NO_RULE);
    return { ok: /Başka bir iş çalışıyor; şimdi araç kullanma, sadece konuş/.test(r.pilot.calls[0] || ''), note: clip(r.pilot.calls[0], 300) };
  });

  await check('Pilot soru sorduysa sonraki adsız cevap 2 dk açık sayılıyor (kapıcı yok); düz cevaptan sonra kapıcıya gidiyor', async () => {
    const r = rig({ replies: ['IGNORE'], scripts: [{ steps: [{ say: 'Hangi klasöre taşıyayım?' }] }, { steps: [{ tool: 'files_move', args: { target: 'masaüstü' } }] }, { steps: [{ say: 'Tamam.' }] }, { steps: [{ say: 'x' }] }] });
    await r.type('bu dosyayı bir yere taşı');
    await sleep(120);
    const ans = await r.say('masaüstüne koy', { open: true, confidence: 0.9 });
    const pilotCalls = r.pilot.calls.length;
    await r.type('teşekkürler bu kadar');
    await sleep(120);
    const cold = await r.say('masaüstüne koy bunu da', { open: true, confidence: 0.9 });
    return { ok: ans.kind === 'pilot' && pilotCalls === 2 && r.talkerCalls.length === 1 && cold.kind === 'ignore' && r.pilot.calls.length === 3, note: `cevap ${ans.kind} · pilot ${pilotCalls}→${r.pilot.calls.length} · kapıcı ${r.talkerCalls.length} · soğuk ${cold.kind}` };
  });

  await check('Pilot kullanılırken hızlı yolun yargısı sadece kesin kurallar (Jev ve gevşek okuma yok); pilot yokken tam yargı', async () => {
    const r = rig({ scripts: [{ steps: [{ say: 'Tamam.' }] }] });
    await r.type('sesi biraz kıs');
    await r.type(NO_RULE);
    const off = rig({ replies: ['SAY: Tamam.'] }); off.pilot.ok = false;
    await off.type(NO_RULE);
    // the router itself: sureOnly gives the sure rule's decision or a plain needs_brain, never a loose reading
    const sure = await router.judge('sesi biraz kıs', { sureOnly: true });
    // ("biraz müzik çalsana": no sure rule; the loose reading (core/nojev.js) says spotify_play)
    const loose = await router.judge('biraz müzik çalsana', { sureOnly: true });
    const full = await router.judge('biraz müzik çalsana');
    const d = loose.decision.steps[0].decision;
    const ok = r.guesses.join() === 'sure,sure' && off.guesses.join() === 'full' && sure.fast && sure.decision.steps[0].decision.certain
      && !loose.fast && d.sureOnly === true && d.route === 'needs_brain' && full.decision.steps[0].decision.route === 'spotify_play' && full.fast;
    return { ok, note: `pilot: ${r.guesses} · pilotsuz: ${off.guesses} · kesin ${sure.fast} · gevşek ${d.route}/${d.sureOnly} · tam ${full.decision.steps[0].decision.route}` };
  });

  await check('Durum: tur sürerken state().pilotTurn ve busy dolu, bitince boş', async () => {
    const r = rig({ scripts: [{ steps: [{ tool: 'desktop_click', args: { target: 'A' } }, { wait: 100 }, { say: 'Tamam.' }] }] });
    const a = r.type('şuraya bir tıklayıver bakalım');
    await sleep(40);
    const during = r.talk.state();
    await a;
    const after = r.talk.state();
    return { ok: during.pilotTurn?.steps?.length === 1 && during.busy === true && !('pilot' in during) && after.pilotTurn === null && after.busy === false, note: `${JSON.stringify(during.pilotTurn)} · sonra ${after.pilotTurn}/${after.busy}` };
  });

  await check('Pilot yokken eski yol aynen: konuşan SAY', async () => {
    const r = rig({ pilot: false, replies: ['SAY: Buradayım.'] });
    const out = await r.say('Handry orada mısın acaba duyuyor musun');
    return { ok: out.kind === 'say' && out.path === 'talker' && /Buradayım/.test(said(r)), note: `${out.kind}/${out.path}` };
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

function clip(s, n = 160) { const t = String(s ?? '').replace(/\s+/g, ' '); return t.length > n ? `${t.slice(0, n)}…` : t; }

console.log(`\n${passed}/${total}`);
process.exit(passed === total ? 0 : 1);
