// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Instant words (S19, core/instant.js, core/talk.js › instant / instantList, app/macos/Listener.swift › checkInstant,
// VoiceMode.swift › InstantWords). With stand-ins only: made-up profiles (agent A's core/profiles.js contract:
// instantWords(app), runProfileCommand(id, commandId, { backMs })), a made-up front app, voice mode and card, a fake
// clock, a speaker that only writes down, a job that never ends by itself, a loop whose beats never come. Throwaway
// Handry home; no server, no tool, no key, no sound, no model.
//   - the list: empty without a profile app, with voice mode off, with a card open, with the setting off;
//   - a fire runs the command once with the right backMs, the final with instantDone is dropped, a final with more
//     words goes on without the phrase; a phrase not in the list is refused; at most 3 a second;
//   - Handry speaking: hush wins and the command doesn't run; Handry's own word is an echo;
//   - a running job is not cancelled by the app's "dur", nor by its final; a loop's "dur" stays the loop's;
//   - the route record (kind instant, numbers only) and the latency lane;
//   - with Handry silent, a typed "dur" that is the front app's word goes on to the rules (not swallowed by hush);
//   - the app (compiled to a temp folder): Handry --test-instant (partials → what is posted, Turkish folding, one fire
//     per phrase, at most 3 a second, the final's instantDone) and Handry --test-listener-sim still as before.
// Usage: node tests/instant-e2e.mjs [--no-swift]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-instant-'));
const home = path.join(root, 'jevis');
fs.mkdirSync(home, { recursive: true });
Object.assign(process.env, { JEVIS_HOME: home, JEVIS_JEV: 'off', JEVIS_LANG: 'tr', JEVIS_NO_CHAT: '1', JEVIS_SCREEN: 'off', JEVIS_TALKER: 'off', JEVIS_PILOT: 'off' });
delete process.env.JEVIS_INSTANT;

const { resetConfig } = await import('../core/config.js');
const { createInstant, foldWords, stripPhrase, backMsFor, instantEnabled } = await import('../core/instant.js');
const { createTalk } = await import('../core/talk.js');
const loop = await import('../core/loop.js');
resetConfig();

let passed = 0, total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false, note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack?.split('\n').slice(0, 4).join(' ') || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${note}` : ''}`);
}
const tick = () => new Promise(r => setImmediate(r));

// ------------------------------------------------------------------------------------------------------------
// The rig: fake clock, profiles, front app, voice mode, card, speaker, job

let T = 5_000_000;
const now = () => T;
const state = { front: 'DaVinci Resolve', voice: true, dialog: false };
const runs = [];
// (core/profiles.js's contract, faked: instantWords(front) → [{ phrase, commandId, profileId }], runProfileCommand(id,
// commandId, { backMs, app, callTool, onEvent }) → { ok, text }; profileCommand(text, { front }) the sure rule)
const appOf = f => (typeof f === 'string' ? f : f?.app);
const FAKE_CMDS = { dur: 'stop', başlat: 'play', 'buradan kes': 'cut', sil: 'delete' };
const profiles = {
  instantWords: f => appOf(f) === 'DaVinci Resolve' ? [{ phrase: 'dur', commandId: 'stop', profileId: 'davinci' }, { phrase: 'başlat', commandId: 'play', profileId: 'davinci' }, { phrase: 'buradan kes', commandId: 'cut', profileId: 'davinci' }] : [],
  profileFor: f => appOf(f) === 'DaVinci Resolve' ? { id: 'davinci', name: 'DaVinci Resolve' } : null,
  effectiveFront: f => f,
  noteFront: () => {},
  getProfile: id => (id === 'davinci' ? { id, name: 'DaVinci Resolve' } : null),
  mayBeProfile: text => Boolean(FAKE_CMDS[String(text).toLocaleLowerCase('tr').replace(/[.!]/g, '').trim()]),
  profileCommand: (text, { front } = {}) => {
    const c = FAKE_CMDS[String(text).toLocaleLowerCase('tr').replace(/[.!]/g, '').trim()];
    return c && appOf(front) === 'DaVinci Resolve' ? { route: 'profile', args: { profile: 'davinci', kind: 'command', command: c } } : null;
  },
  runProfileCommand: async (id, commandId, opts) => { runs.push({ id, commandId, backMs: opts?.backMs, callTool: typeof opts?.callTool === 'function' }); return { ok: true, text: `DaVinci Resolve: ${commandId}.` }; }
};

function fakeSpeaker() {
  const sp = { said: [], hushes: 0, talking: false, words: '', spokeAt: 0 };
  sp.say = text => { sp.said.push(String(text)); };
  sp.stream = () => ({ push() {}, end() {}, cancel() {} });
  sp.speaking = () => sp.talking;
  // (hushes: the times it was really talking)
  sp.hush = () => { const was = sp.talking; if (was) { sp.talking = false; sp.spokeAt = T; sp.hushes++; } return was; };
  sp.recent = () => sp.words;
  sp.lastSpokeAt = () => (sp.talking ? T : sp.spokeAt);
  sp.on = () => {};
  return sp;
}

function rig() {
  const r = { speaker: fakeSpeaker(), routes: [], guesses: [], direct: [], jobs: [] };
  r.instant = createInstant({ frontApp: () => state.front, voiceMode: () => state.voice, dialogOpen: () => state.dialog, profiles: async () => profiles, callTool: async () => ({ content: [] }), now });
  r.talk = createTalk({
    speaker: r.speaker,
    instant: r.instant,
    now,
    talkLog: line => r.routes.push(line),
    dialogOpen: () => state.dialog,
    guessFast: async text => { r.guesses.push(text); return { fast: false }; },
    direct: text => { r.direct.push(text); return false; },
    startJob: args => {
      let end;
      const job = { args, aborted: false, done: new Promise(res => { end = res; }) };
      job.end = () => end({ type: 'done', text: 'bitti' });
      r.jobs.push(job);
      return { done: job.done, abort() { job.aborted = true; end({ type: 'done', text: 'durduruldu', stopped: true }); } };
    },
    log: () => {}
  });
  // an utterance's final as the app sends it
  r.final = (text, extra = {}) => r.talk.handle({ text, source: 'voice', open: true, confidence: 0.9, startedAt: extra.startedAt ?? T - 1500, endedAt: T - 700, ...extra }, () => {});
  // the app's post: the word began `word` ms before wordAt, written `since` ms ago
  let u = 0;
  r.fire = (phrase, { since = 150, word = 600, alone = true, utteranceAt } = {}) => {
    const wordAt = T - since;
    const at = utteranceAt ?? (wordAt - word - 600 - (++u));
    return r.talk.instant({ phrase, heardAt: wordAt - word, wordAt, utteranceAt: at, confidence: -1, alone }).then(out => ({ ...out, utteranceAt: at }));
  };
  return r;
}
const later = (ms = 1100) => { T += ms; };

try {
  // ----------------------------------------------------------------------------------------------------------
  await check('Katlama ve kesme: "DUR" / "Dur." / "İleri SAR" kelimeleri; final sözden anında kelime çıkarılıyor', () => {
    const f = [foldWords('DUR'), foldWords('Dur.'), foldWords('İleri SAR'), foldWords('başlat'), foldWords('BAŞLAT!')].map(w => w.join(' '));
    const s = [stripPhrase('Dur.', 'dur'), stripPhrase('dur bir saniye şunu sil', 'dur'), stripPhrase('tamam dur, şunu sil', 'dur'), stripPhrase('Buradan kes.', 'buradan kes'), stripPhrase('durum nedir', 'dur')];
    const ok = f.join('|') === 'dur|dur|ileri sar|baslat|baslat' && s[0] === '' && s[1] === 'bir saniye şunu sil' && s[2] === 'tamam şunu sil' && s[3] === '' && s[4] === 'durum nedir';
    return { ok, note: `${f.join(' · ')} — ${s.map(x => JSON.stringify(x)).join(' · ')}` };
  });

  await check('backMs: tek kelimede sesin başladığı andan, değilse 300 ms tahminle; en çok 3000', () => {
    const a = backMsFor({ heardAt: 1000, wordAt: 1500, now: 1650, alone: true });
    const b = backMsFor({ heardAt: 1000, wordAt: 1500, now: 1650, alone: false });
    const c = backMsFor({ heardAt: 0, wordAt: 1500, now: 9000, alone: true });
    return { ok: a === 650 && b === 450 && c === 3000, note: `${a} · ${b} · ${c}` };
  });

  // ----------------------------------------------------------------------------------------------------------
  await check('Liste: profil uygulaması önde + ses modu → 3 kelime; Finder / ses modu kapalı / onay kartı / ayar kapalı → boş', async () => {
    const r = rig();
    const got = [];
    const look = async () => { later(); const l = await r.talk.instantList(); got.push(`${l.words.length}${l.reason ? `:${l.reason}` : ''}`); return l; };
    const on = await look();
    state.front = 'Finder'; await look(); state.front = 'DaVinci Resolve';
    state.voice = false; await look(); state.voice = true;
    state.dialog = true; await look(); state.dialog = false;
    process.env.JEVIS_INSTANT = 'off'; await look(); delete process.env.JEVIS_INSTANT;
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ voice: { instant: false } })); resetConfig();
    const cfgOff = !instantEnabled(); await look();
    fs.rmSync(path.join(home, 'config.json')); resetConfig();
    const back = await look();
    const ok = on.words.map(w => w.phrase).join(',') === 'dur,başlat,buradan kes' && got.slice(1, 6).join(' ') === '0:no_profile 0:voice_off 0:dialog 0:off 0:off' && cfgOff && back.words.length === 3 && !('profileId' in on.words[0]);
    return { ok, note: got.join(' · ') };
  });

  await check('Ateşleme: komut bir kez, doğru backMs ile (sahte saat); aynı sözün instantDone finali sessizce düşüyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    const out = await r.fire('dur', { since: 150, word: 600 });
    const fin = await r.final('Dur.', { startedAt: out.utteranceAt, instantDone: true });
    const ok = out.ran && runs.length === 1 && runs[0].id === 'davinci' && runs[0].commandId === 'stop' && runs[0].backMs === 750 && runs[0].callTool && out.backMs === 750
      && fin.kind === 'instant_done' && !r.guesses.length && !r.direct.length && r.speaker.hushes === 0;
    return { ok, note: `${JSON.stringify(out)} → ${JSON.stringify(runs)} · final: ${fin.kind}` };
  });

  await check('Ateşleme "tamam dur" içinden (tek başına değil): backMs = geçen süre + 300 ms', async () => {
    const r = rig();
    runs.length = 0;
    later();
    const out = await r.fire('dur', { since: 200, word: 900, alone: false });
    return { ok: out.ran && runs.length === 1 && runs[0].backMs === 500, note: JSON.stringify(runs) };
  });

  await check('Fazla kelimeli final ("dur bir saniye şunu sil"): "dur" bir daha çalışmıyor, gerisi normal söz olarak gidiyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    const out = await r.fire('dur');
    const fin = await r.final('dur bir saniye şunu sil', { startedAt: out.utteranceAt, instantDone: true });
    const ok = runs.length === 1 && fin.kind !== 'instant_done' && r.direct.join('|') === 'bir saniye şunu sil';
    return { ok, note: `final: ${fin.kind} · devam eden: ${JSON.stringify(r.direct)}` };
  });

  await check('Listede olmayan söz reddediliyor; instantDone ama hiç çalışmamış finali normal işleniyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    const out = await r.fire('sil');
    const fin = await r.final('sil', { startedAt: out.utteranceAt, instantDone: true });
    return { ok: !out.ran && out.reason === 'not_listed' && !runs.length && fin.kind !== 'instant_done', note: `${out.reason} · final: ${fin.kind}` };
  });

  await check('Saniyede en çok 3: dördüncüsü reddediliyor, bir saniye sonra yine çalışıyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    const outs = [];
    for (let i = 0; i < 4; i++) { outs.push(await r.fire('başlat')); T += 100; }
    later(1000);
    outs.push(await r.fire('başlat'));
    const ok = outs.map(o => o.ran ? 'ran' : o.reason).join(',') === 'ran,ran,ran,rate,ran' && runs.length === 4;
    return { ok, note: outs.map(o => o.ran ? 'ran' : o.reason).join(', ') };
  });

  await check('Handry konuşurken "dur": susturma kazanıyor, uygulamanın komutu çalışmıyor; finali de bir şey çalıştırmıyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    r.speaker.talking = true;
    r.speaker.words = 'Videonun ilk kısmını kestim, şimdi devam ediyorum.';
    const out = await r.fire('dur');
    const fin = await r.final('dur', { startedAt: out.utteranceAt, instantDone: true });
    const ok = !out.ran && out.reason === 'hush' && r.speaker.hushes === 1 && !r.speaker.talking && !runs.length && fin.kind !== 'instant_done' && !r.guesses.length;
    return { ok, note: `${out.reason} · susturma ${r.speaker.hushes} · final: ${fin.kind}` };
  });

  await check('Handry kendi söylediği kelimeyi duyuyor ("başlat" diyor): yankı, çalışmıyor; konuşurken başka kelime çalışıyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    r.speaker.talking = true;
    r.speaker.words = 'Oynatmayı başlat diyorsan söyle.';
    const echo = await r.fire('başlat');
    r.speaker.words = 'Bir saniye bakıyorum.';
    const other = await r.fire('başlat');
    return { ok: echo.reason === 'echo' && other.ran && runs.length === 1 && r.speaker.hushes === 0, note: `${echo.reason} · ${other.ran ? 'ran' : other.reason}` };
  });

  await check('Handry\'nin işi sürerken uygulamanın "dur"u işi durdurmuyor (anında da, finalde de); adsız eski "dur" da durdurmuyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    const work = r.talk.handle({ text: 'masaüstündeki dosyaları düzenle', source: 'bar' }, () => {});
    await tick(); await tick();
    const job = r.jobs[0];
    const busy = Boolean(r.talk.state().job);
    const out = await r.fire('dur');
    const fin = await r.final('dur', { startedAt: out.utteranceAt, instantDone: true });
    const plain = await r.final('dur');
    const still = Boolean(r.talk.state().job) && !job.aborted;
    job.end();
    await work;
    const ok = busy && out.ran && runs.length === 1 && fin.kind === 'instant_done' && plain.kind !== 'cancel' && still;
    return { ok, note: `iş: ${busy} · anında: ${out.ran ? 'ran' : out.reason} · final: ${fin.kind} · adsız "dur": ${plain.kind} · iş hâlâ: ${still}` };
  });

  await check('Döngü sürerken "dur" döngünün: anında çalışmıyor, finali döngüyü durduruyor; "başlat" döngüyü bozmadan çalışıyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    loop.useLoopClock({ now, setTimeout: () => 0, clearTimeout: () => {} });
    loop.startLoop({ run: async () => ({ text: 'ok' }), delayMs: 1e9, label: 'aşağı kaydır' });
    const play = await r.fire('başlat');
    const stillAfterPlay = Boolean(loop.looping());
    const out = await r.fire('dur');
    const fin = await r.final('dur', { startedAt: out.utteranceAt, instantDone: true });
    const stopped = !loop.looping();
    loop.stopLoop('test', { quiet: true });
    loop.useLoopClock(null);
    const ok = play.ran && stillAfterPlay && out.reason === 'loop' && fin.kind === 'loop_stop' && stopped && runs.length === 1 && runs[0].commandId === 'play';
    return { ok, note: `başlat: ${play.ran ? 'ran' : play.reason} · dur: ${out.reason} · final: ${fin.kind}` };
  });

  await check('Kayıt: yol satırı kind "instant" (sayılar, söz yok) ve gecikme yolu "instant"', async () => {
    const r = rig();
    later();
    await r.fire('buradan kes');
    const line = r.routes.find(l => l.kind === 'instant');
    const words = line && Object.values(line).some(v => typeof v === 'string' && /kes|buradan/i.test(v));
    const lat = r.talk.latency();
    const ok = line && line.path === 'instant' && line.source === 'voice' && line.words === 2 && !words && lat.paths.instant?.n === 1 && lat.recent.some(l => l.lane === 'instant' && typeof l.backMs === 'number');
    return { ok, note: JSON.stringify(line) };
  });

  await check('Ayar kapalı (JEVIS_INSTANT=off): liste boş, ateşleme reddediliyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    process.env.JEVIS_INSTANT = 'off';
    const l = await r.talk.instantList();
    const out = await r.fire('dur');
    delete process.env.JEVIS_INSTANT;
    return { ok: !l.words.length && l.reason === 'off' && !out.ran && out.reason === 'off' && !runs.length, note: `${l.reason} · ${out.reason}` };
  });

  await check('Handry susarken önde profil uygulaması varken yazılan "dur" susturmada yutulmuyor, kurallara gidiyor; profil yokken eskisi gibi', async () => {
    const r = rig();
    later();
    await r.talk.instantList(); // the list, as the app's poll keeps it fresh
    // (no talker here: it goes the old way, to the runner, whose fast path has the rules; the job is ended here)
    const pa = r.talk.handle({ text: 'dur', source: 'bar' }, () => {});
    for (let i = 0; i < 20 && !r.jobs.length; i++) await tick();
    r.jobs.forEach(j => j.end());
    const a = await pa;
    const guessed = [...r.guesses, ...r.jobs.map(j => j.args.text)];
    const jobsBefore = r.jobs.length;
    state.front = 'Finder';
    later();
    await r.talk.instantList();
    r.guesses.length = 0;
    const b = await r.talk.handle({ text: 'dur', source: 'bar' }, () => {});
    state.front = 'DaVinci Resolve';
    return { ok: a.kind !== 'hush' && guessed.includes('dur') && b.kind === 'hush' && !r.guesses.length && r.jobs.length === jobsBefore, note: `profil: ${a.kind} (kurallara giden: ${guessed.join(',')}) · profilsiz: ${b.kind}` };
  });

  await check('Komut çalışmadan hemen önce öndeki uygulamaya yeniden bakılıyor: araya Finder girdiyse çalışmıyor, finali de düşmüyor', async () => {
    const r = rig();
    runs.length = 0;
    later();
    await r.talk.instantList(); // (the list was made with DaVinci in front)
    let first = true;
    const inst = createInstant({ frontApp: () => { const f = first ? 'DaVinci Resolve' : 'Finder'; first = false; return f; }, voiceMode: () => true, profiles: async () => profiles, now, cacheMs: 1e9 });
    await inst.current();
    const out = await inst.run({ phrase: 'dur', commandId: 'stop', profileId: 'davinci' }, { backMs: 0 });
    return { ok: !out.ok && out.reason === 'front_changed' && !runs.length, note: JSON.stringify(out) };
  });

  // ----------------------------------------------------------------------------------------------------------
  // S19-C with the real core/profiles.js (DaVinci Resolve), the real fast path and runner, made-up tools and front app
  {
    const router = await import('../core/router.js');
    const { runCommand } = await import('../core/runner.js');
    const pr = await import('../core/profiles.js');
    const { createTalker } = await import('../core/talker.js');
    // a made-up talker that never asks for anything (what the sure rules don't take ends as IGNORE)
    process.env.JEVIS_TALKER = 'on';
    process.env.JEVIS_ACT = 'off';
    // (a made-up job: "masaüstündeki dosyaları düzenle" is WORK)
    const talker = () => createTalker({ transport: async (message, { onDelta }) => { onDelta(/dosyaları düzenle/.test(message) ? 'WORK:\nTASK: Masaüstündeki dosyaları düzenle.\nANSWER: no' : 'IGNORE'); return { firstMs: 1, ms: 1 }; } });
    const RESOLVE = { app: 'DaVinci Resolve', bundleId: 'com.blackmagic-design.DaVinciResolve', pid: 11, window: 'Proje 1 - Edit' };
    const tools = { calls: [], front: RESOLVE };
    tools.callTool = async (name, args) => { tools.calls.push({ name, args }); return { content: [{ type: 'text', text: `ok ${name}` }] }; };
    tools.frontmost = async () => tools.front;
    const keys = () => tools.calls.filter(c => c.name === 'desktop_key').map(c => c.args.keys).join(' ');
    const realRig = () => {
      router.useFakes(tools);
      tools.calls.length = 0;
      const r = { speaker: fakeSpeaker(), jobs: [], events: [] };
      r.instant = createInstant({ frontApp: () => tools.front, voiceMode: () => true, dialogOpen: () => false, callTool: tools.callTool, now });
      r.talk = createTalk({
        talker: talker(), speaker: r.speaker, instant: r.instant, now, talkLog: () => {},
        guessFast: (text, o) => router.judge(text, o),
        sideFast: async (text, { decision, onEvent }) => { const q = await router.tryFast(text, onEvent, { decision }); return q.handled ? { handled: true, text: q.text } : { handled: false }; },
        startJob: args => {
          // a fast decision runs on the real runner (made-up brain); anything else is a job that waits to be ended
          if (args.decision && !/dosyaları düzenle/i.test(args.text)) return { done: runCommand({ text: args.text, command: args.command, decision: args.decision, fast: true, onEvent: args.onEvent, chat: false, source: args.source, brainOverride: { id: 'test', label: 'Test', run: async () => ({ text: 'beyin', sessionId: 's' }) } }), abort() {} };
          let end;
          const job = { args, aborted: false, done: new Promise(res => { end = res; }) };
          job.end = () => end({ type: 'done', text: 'bitti' });
          r.jobs.push(job);
          return { done: job.done, abort() { job.aborted = true; end({ type: 'done', text: 'durduruldu', stopped: true }); } };
        },
        log: () => {}
      });
      r.say = (text, extra = {}) => r.talk.handle({ text, source: 'voice', open: true, confidence: 0.9, startedAt: T - 1500, endedAt: T - 700, ...extra }, ev => r.events.push(ev));
      r.type = text => r.talk.handle({ text, source: 'bar' }, ev => r.events.push(ev));
      let u = 0;
      r.fire = (phrase, extra = {}) => { const at = T - 2000 - (++u); return r.talk.instant({ phrase, heardAt: T - 700, wordAt: T - 150, utteranceAt: at, alone: true, ...extra }).then(o => ({ ...o, utteranceAt: at })); };
      return r;
    };
    const done = () => { router.useFakes(null); pr.forgetFront(); };

    await check('Gerçek sözleşme: anında "dur" DaVinci\'nin tuşu (k), araç uydurma; liste tam olarak instantSay sözleri ("bekle" yok)', async () => {
      const r = realRig();
      later();
      const l = await r.talk.instantList();
      const out = await r.fire('dur');
      done();
      const phrases = l.words.map(w => w.phrase).sort().join(',');
      const want = ['dur', 'durdur', 'stop', 'başlat', 'oynat', 'play', 'kes', 'buradan kes', 'cut', 'cut here', 'geri al', 'undo'].sort().join(',');
      // ("bekle" / "devam" are everyday words: not instant, so refused from live speech)
      const bekle = await r.fire('bekle');
      return { ok: out.ran && keys() === 'k' && phrases === want && bekle.reason === 'not_listed', note: `${keys()} · ${l.words.map(w => w.phrase).join(', ')} · bekle: ${bekle.reason}` };
    });

    await check('Kurgu penceresi: soğuk adsız "bir kare ileri" çalışmıyor; anında komuttan sonra 60 sn adsız "bir kare ileri" / "sil" hemen çalışıyor, sonra çalışmıyor', async () => {
      const r = realRig();
      later();
      const cold = await r.say('bir kare ileri');
      const coldKeys = keys();
      await r.fire('dur');
      later(5000);
      const a = await r.say('bir kare ileri');
      later(20000);
      const b = await r.say('sil');
      later(61000);
      const c = await r.say('sil');
      done();
      const ok = cold.kind !== 'fast' && coldKeys === '' && a.kind === 'fast' && b.kind === 'fast' && keys() === 'k right delete' && c.kind !== 'fast';
      return { ok, note: `soğuk: ${cold.kind} · pencerede: ${a.kind}, ${b.kind} · 61 sn sonra: ${c.kind} · tuşlar: ${keys()}` };
    });

    await check('Kurgu penceresi her profil komutuyla yenileniyor; tanıyıcı güveni 0,5\'in altındaysa çalışmıyor, bilinmiyorsa çalışıyor', async () => {
      const r = realRig();
      later();
      await r.type('sil');           // a typed profile command opens the window too
      later(50000);
      const a = await r.say('bir kare ileri');   // renews it
      later(50000);
      const low = await r.say('bir kare geri', { confidence: 0.4 });
      const unknown = await r.say('bir kare geri', { confidence: -1 });
      done();
      const ok = a.kind === 'fast' && low.kind !== 'fast' && unknown.kind === 'fast' && keys() === 'delete right left';
      return { ok, note: `${a.kind} · güven 0,4: ${low.kind} · bilinmiyor: ${unknown.kind} · ${keys()}` };
    });

    await check('Adla ya da yazarak söylenen profil komutu pencere dışında da çalışıyor', async () => {
      const r = realRig();
      later(200000);
      const named = await r.say('Handry bir kare ileri');
      const typed = await r.type('sil');
      done();
      return { ok: named.kind === 'fast' && typed.kind === 'fast' && keys() === 'right delete', note: `${named.kind} · ${typed.kind} · ${keys()}` };
    });

    await check('"dur" ve profil: Handry konuşurken susturma (tuş yok); susarken pencerede tuş; döngü sürerken döngünün', async () => {
      const r = realRig();
      later();
      await r.fire('başlat');
      r.speaker.talking = true;
      r.speaker.words = 'Klibi kestim, devam ediyorum.';
      const talking = await r.say('dur');
      later(3000);
      const silent = await r.say('dur');
      loop.useLoopClock({ now, setTimeout: () => 0, clearTimeout: () => {} });
      loop.startLoop({ run: async () => ({ text: 'ok' }), delayMs: 1e9, label: 'kare ileri' });
      const looped = await r.say('dur');
      const stillLooping = Boolean(loop.looping());
      loop.stopLoop('test', { quiet: true });
      loop.useLoopClock(null);
      done();
      const ok = talking.kind === 'hush' && r.speaker.hushes === 1 && silent.kind === 'fast' && looped.kind === 'loop_stop' && !stillLooping && keys() === 'space k';
      return { ok, note: `konuşurken: ${talking.kind} · susarken: ${silent.kind} · döngü: ${looped.kind} · tuşlar: ${keys()}` };
    });

    await check('İş sürerken: adsız "dur" (pencerede) DaVinci\'yi durduruyor, iş sürüyor; yazılan "dur" işi durduruyor ve çubuk bunu söylüyor', async () => {
      const r = realRig();
      later();
      await r.fire('başlat');
      const work = r.type('masaüstündeki dosyaları düzenle');
      for (let i = 0; i < 20 && !r.jobs.length; i++) await tick();
      const job = r.jobs[0];
      const unnamed = await r.say('dur');
      const stillRunning = Boolean(r.talk.state().job) && !job.aborted;
      const typed = await r.type('dur');
      await work;
      done();
      const cancelLine = r.events.filter(e => e.kind === 'CANCEL').map(e => e.text).join(' ');
      const ok = unnamed.kind === 'fast' && stillRunning && typed.kind === 'cancel' && job.aborted && keys() === 'space k' && /DaVinci Resolve için değil/.test(cancelLine);
      return { ok, note: `adsız: ${unnamed.kind} (iş sürüyor: ${stillRunning}) · yazılan: ${typed.kind} "${cancelLine}" · tuşlar: ${keys()}` };
    });

    await check('Çift çalışma yok: anında "dur" çalıştıktan sonra "dur" / "dur dur" finali (instantDone) tuşa bir daha basmıyor; Handry konuşurken reddedilen anındanın finali de basmıyor', async () => {
      const r = realRig();
      later();
      const a = await r.fire('dur');
      const f1 = await r.say('dur', { startedAt: a.utteranceAt, instantDone: true });
      later();
      const b = await r.fire('dur');
      const f2 = await r.say('dur dur', { startedAt: b.utteranceAt, instantDone: true });
      later();
      r.speaker.talking = true;
      r.speaker.words = 'Bir saniye.';
      const c = await r.fire('dur');
      later(400);
      const f3 = await r.say('dur', { startedAt: c.utteranceAt, instantDone: true });
      done();
      const ok = a.ran && b.ran && c.reason === 'hush' && f1.kind === 'instant_done' && f2.kind === 'instant_done' && f3.kind !== 'fast' && keys() === 'k k';
      return { ok, note: `${f1.kind} · ${f2.kind} · konuşurken: ${c.reason} → final ${f3.kind} · tuşlar: ${keys()}` };
    });

    await check('profile check: uydurma yardımcı çıktısındaki "shortcut" alanı (cmd+shift+z, cmd+b, delete) profile karşılaştırılıyor', () => {
      const tree = { elements: [
        { role: 'MenuItem', name: 'Razor', ctx: 'Timeline', shortcut: 'cmd+b' },
        { role: 'MenuItem', name: 'Redo', ctx: 'Edit', shortcut: 'cmd+shift+z' },
        { role: 'MenuItem', name: 'Undo', ctx: 'Edit', shortcut: 'cmd+z' },
        { role: 'MenuItem', name: 'Delete Selected', ctx: 'Edit', shortcut: 'delete' },
        { role: 'MenuItem', name: 'Ripple Delete', ctx: 'Edit', shortcut: 'cmd+delete' },
        { role: 'MenuItem', name: 'Play', ctx: 'Playback', shortcut: 'space' }
      ] };
      // (the same mapping as `node cli.js profile check`)
      const items = tree.elements.filter(e => e.role === 'MenuItem' && e.name).map(e => ({ path: e.ctx ? `${e.ctx} > ${e.name}` : e.name, ...(e.shortcut ? { shortcut: e.shortcut } : {}) }));
      const res = pr.checkProfile('davinci-resolve', items);
      const row = id => res.rows.find(x => x.id === id);
      const ok = res.shortcutsKnown && row('cut').status === 'ok' && row('redo').status === 'ok' && row('play').status === 'ok' && row('delete').status === 'ok' && row('ripple_delete').status === 'different' && row('mark_in').status === 'missing';
      return { ok, note: ['cut', 'redo', 'play', 'delete', 'ripple_delete', 'mark_in'].map(id => `${id}: ${row(id)?.status}`).join(' · ') };
    });
  }

  // ----------------------------------------------------------------------------------------------------------
  if (!process.argv.includes('--no-swift')) {
    const { APP_SOURCES, APP_FRAMEWORKS } = await import('../app/macos/build.js');
    const bin = path.join(root, 'Handry');
    await check('Uygulama derleniyor (geçici klasör, macOS 13 hedefi)', () => {
      execFileSync('swiftc', ['-O', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13.0`, '-o', bin, ...APP_SOURCES, ...APP_FRAMEWORKS], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
      return fs.existsSync(bin);
    });
    const caseDir = path.join(root, 'cases');
    fs.mkdirSync(caseDir, { recursive: true });
    const utterances = [
      { partials: ['dur'] }, { partials: ['DUR'] }, { partials: ['Dur.'] },
      { partials: ['durum', 'durum nedir'] },
      { partials: ['bunu', 'bunu ne', 'bunu ne zaman', 'bunu ne zaman artık', 'bunu ne zaman artık bitireceğiz', 'bunu ne zaman artık bitireceğiz dur'] },
      { partials: ['dur', 'dur dur', 'dur dur bir saniye'] },
      { partials: ['tamam', 'tamam dur'] },
      { partials: ['buradan', 'buradan kes'] },
      { partials: ['BAŞLAT'] },
      { partials: ['başlat'], gapMs: 100 }, { partials: ['başlat'], gapMs: 100 }, { partials: ['başlat'], gapMs: 100 }, { partials: ['başlat'], gapMs: 100 }
    ];
    fs.writeFileSync(path.join(caseDir, 'instant-cases.json'), JSON.stringify({ phrases: ['dur', 'başlat', 'buradan kes'], utterances }));
    let lines = [];
    await check('Handry --test-instant: "dur" ateşliyor, "durum nedir" ve 6 kelimeli "… dur" ateşlemiyor, "DUR" / "Dur." katlanıyor, söz başına bir kez, saniyede 3, final instantDone', () => {
      const run = spawnSync(bin, ['--test-instant', caseDir], { encoding: 'utf-8', timeout: 30000 });
      lines = String(run.stdout || '').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
      const c = lines.filter(l => typeof l.case === 'number');
      const counters = lines.find(l => l.case === 'counters');
      const fired = c.map(l => l.posts.length);
      const p = i => c[i]?.posts?.[0];
      const ok = run.status === 0
        && fired.join('') === '1110011111110'
        && [0, 1, 2, 5, 6].every(i => p(i)?.phrase === 'dur' && c[i].instantDone === true && c[i].instantPhrase === 'dur')
        && p(7)?.phrase === 'buradan kes' && p(7).alone === true && p(6).alone === false && p(0).alone === true
        && p(0).wordAt - p(0).heardAt === 120 && p(0).heardAt - p(0).utteranceAt === 600
        && !c[3].instantDone && !c[4].instantDone && !c[12].instantDone
        && counters?.instantFired === 10 && counters?.phrasesBegun === 13;
      const ms = c.flatMap(l => l.checkMs);
      return { ok, note: `ateşleyenler ${fired.join('')} · sayaç instantFired ${counters?.instantFired} · canlı yazı → gönderim ${ms.length ? `${Math.min(...ms).toFixed(3)}–${Math.max(...ms).toFixed(3)} ms` : '?'}${run.status ? ` · çıkış ${run.status} ${run.stderr}` : ''}` };
    });
    await check('Yardımcı (geçici yere derlenir, sadece kuru "shortcut" komutu): menü kısayolu yazısı (değiştiriciler, glif, tuş kodu, sembol)', () => {
      const ax = path.join(root, 'jevis-ax');
      execFileSync('swiftc', ['-O', '-o', ax, path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'hands', 'ax-helper', 'main.swift')], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
      const one = a => JSON.parse(execFileSync(ax, ['shortcut', ...a], { encoding: 'utf-8' })).shortcut;
      const got = [one(['--char', 'Z', '--mods', '1']), one(['--char', 'b', '--mods', '0']), one(['--char', 'x', '--mods', '6']), one(['--glyph', '23', '--mods', '0']), one(['--vkey', '123', '--mods', '8']), one(['--char', '⎋', '--mods', '2']), one(['--char', ' ', '--mods', '8']), one(['--mods', '0'])];
      const want = ['cmd+shift+z', 'cmd+b', 'cmd+ctrl+option+x', 'cmd+delete', 'left', 'cmd+option+escape', 'space', null];
      return { ok: JSON.stringify(got) === JSON.stringify(want), note: got.map(String).join(' · ') };
    });
    await check('Handry --test-listener-sim eskisi gibi (sayaçlar, bekçi, duraksız ses) ve sayaçta instantFired 0', () => {
      const run = spawnSync(bin, ['--test-listener-sim'], { encoding: 'utf-8', timeout: 30000 });
      const cases = Object.fromEntries(String(run.stdout || '').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).map(c => [c.case, c]));
      const q = cases['quiet-then-speech'], bed = cases['noise-bed'], ad = cases['speech-over-ad'], long = cases['long-speech'], stall = cases['stalled-tap'];
      const bedFloor = bed?.floorEachSecond || [];
      const ok = q?.phrasesDelivered === 1 && q.watchdogRestarts === 0
        && bed?.phrasesBegunNoPause >= 1 && bedFloor.findIndex(f => f >= -32 - 6) >= 0 && bedFloor.findIndex(f => f >= -32 - 6) <= 10
        && ad?.phrasesBegunNoPause >= 1 && ad.phrasesDelivered === 1
        && long?.phrasesDelivered === 1 && Math.max(...long.floorEachSecond) - long.floorEachSecond[0] < 6
        && stall?.watchdogRestarts === 3 && stall.buffersInLast5s === 0
        && Object.values(cases).every(c => c.instantFired === 0);
      return { ok, note: `durumlar: ${Object.keys(cases).join(', ')}${run.status ? ` · çıkış ${run.status}` : ''}` };
    });
  }
} finally {
  try { loop.stopLoop('test', { quiet: true }); loop.useLoopClock(null); } catch {}
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
