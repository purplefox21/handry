// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Ben dur diyene kadar devam et" (core/loop.js) and standing spoken triggers (core/triggers.js), with stand-ins
// only (made-up tools, a made-up front app, a made-up talker and speaker, a made-up clock for the beat, a throwaway
// Handry home and Mac index): nothing on the Mac is touched, nothing is said, no model is asked.
//   - the rules: loop sentences (Turkish and English, the speed words, the command inside) and what must not be one
//     ("devam et", "sürekli böyle yapma", "her zaman böyle yap"…); trigger sentences (add, list, remove);
//   - the loop: N beats call the tool N times on the beat; "dur" typed, an unnamed and unsure "dur" in voice mode, a
//     new command (which then runs), the app in front changing, the emergency stop, a failing beat, 500 beats, 5
//     minutes stop it; a command that isn't plain is refused; the bar line and the voice say the end once;
//   - triggers: defined → the phrase said unnamed in voice mode fires the tool, a longer sentence doesn't, unsure
//     speech doesn't, a confirmation dialog blocks it, at most 2 a second; refused phrases and commands; list,
//     remove one, remove all, at most 8, cleared at start (app/server.js).
// Usage: node tests/loop-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-loop-'));
const HOMEDIR = path.join(root, 'home');
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_INDEX_HOME = HOMEDIR;
process.env.JEVIS_APP_DIRS = path.join(root, 'Applications');
process.env.JEVIS_CLAUDE_PROJECTS_DIR = path.join(HOMEDIR, '.claude', 'projects');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'on';

const mk = p => fs.mkdirSync(p, { recursive: true });
for (const [name, id] of [['Spotify', 'com.spotify.client'], ['Safari', 'com.apple.Safari'], ['Finder', 'com.apple.finder'], ['Keynote', 'com.apple.iWork.Keynote']]) {
  mk(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents'));
  fs.writeFileSync(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents', 'Info.plist'), `<?xml version="1.0"?><plist><dict><key>CFBundleIdentifier</key>\n<string>${id}</string></dict></plist>`);
}
for (const d of ['Desktop', 'Documents', 'Downloads']) mk(path.join(HOMEDIR, d));

const computer = await import('../core/computer.js');
const quick = await import('../core/quick.js');
const router = await import('../core/router.js');
const loop = await import('../core/loop.js');
const triggers = await import('../core/triggers.js');
const { createTalk } = await import('../core/talk.js');
const { createTalker } = await import('../core/talker.js');
const { runCommand } = await import('../core/runner.js');
const { requestStop, clearStop } = await import('../guard/stop.js');
await computer.buildIndex({ reason: 'test' });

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
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 24).join('\n            ')}` : ''}`);
}

// The beat's clock: time moves only when the test says so (minutes in milliseconds)
const clock = {
  t: 1_000_000, q: [],
  now: () => clock.t,
  setTimeout(fn, ms) { const h = { fn, at: clock.t + ms }; clock.q.push(h); return h; },
  clearTimeout(h) { clock.q = clock.q.filter(x => x !== h); }
};
async function advance(ms) {
  const until = clock.t + ms;
  for (;;) {
    clock.q.sort((a, b) => a.at - b.at);
    const h = clock.q[0];
    if (!h || h.at > until) break;
    clock.q.shift();
    clock.t = Math.max(clock.t, h.at);
    await h.fn();
  }
  clock.t = until;
}
loop.useLoopClock(clock);

const FINDER = { app: 'Finder', bundleId: 'com.apple.finder', window: 'Masaüstü', pid: 1 };
/** Stand-in tools: every call is written down; `fail` names tools that answer with an error. */
function fakeTools({ fail = [], front = FINDER } = {}) {
  const t = { calls: [], front, fail };
  t.callTool = async (name, args) => {
    t.calls.push({ name, args });
    if (t.fail.includes(name)) return { content: [{ type: 'text', text: 'NOT_FOUND: yok' }], isError: true };
    return { content: [{ type: 'text', text: name === 'mac_action' ? `ok ${args.action} ${args.value ?? ''}` : `ok ${name}` }] };
  };
  t.frontmost = async () => t.front;
  return t;
}
const callText = tools => tools.calls.map(c => `${c.name}:${c.args.keys || c.args.direction || c.args.action || c.args.target || ''}`).join(' ');

const notices = [];
let brainRuns = 0;
const rigs = [];
function fakeSpeaker() {
  const s = { said: [] };
  Object.assign(s, { on() {}, speaking: () => false, hush: () => false, say: text => { s.said.push(text); }, recent: () => '', lastSpokeAt: () => 0, stream: () => ({ push() {}, end() {} }), engineName: () => 'test' });
  return s;
}
/** The talk with a made-up talker (always IGNORE unless told), stand-in tools and the real fast path. */
function talkRig({ replies = [], front = FINDER, speaker = null, dialog = () => false } = {}) {
  const model = { calls: [], replies };
  const transport = async (message, { onDelta }) => {
    model.calls.push(message);
    const reply = model.replies.shift() ?? 'IGNORE';
    await sleep(5);
    onDelta(reply);
    return { firstMs: 5, ms: 6 };
  };
  const tools = fakeTools({ front });
  router.useFakes(tools);
  // one talk listens to the loop at a time, as in the server
  while (rigs.length) rigs.pop().dispose();
  const talk = createTalk({
    talker: createTalker({ transport }),
    speaker,
    startJob: args => {
      const done = runCommand({ text: args.text, command: args.command, decision: args.decision, fast: args.fast, onEvent: args.onEvent, chat: false, source: args.source,
        brainOverride: { id: 'test', label: 'Test', run: async () => { brainRuns++; return { text: 'beyin', sessionId: 's' }; } } });
      return { done, abort() {} };
    },
    sideFast: async (text, { decision, onEvent }) => { const q = await router.tryFast(text, onEvent, { decision }); return q.handled ? { handled: true, text: q.text } : { handled: false }; },
    guessFast: text => router.judge(text),
    context: async () => ({}),
    dialogOpen: dialog,
    notice: text => notices.push(text)
  });
  rigs.push(talk);
  const say = (text, u = {}) => { const events = []; return talk.handle({ text, source: 'bar', ...u }, ev => events.push(ev)).then(done => ({ ...done, events })); };
  return { talk, tools, model, say };
}
const lineOf = done => done.text || done.events?.find(e => e.type === 'done' && !e.talk)?.text || done.events?.filter(e => e.type === 'talk' && e.text).map(e => e.text).join(' ') || '';

try {
  // -------------------------------------------------------------------------------------------------------------
  await check('Kurallar: "dur diyene kadar …" cümleleri (Türkçe, İngilizce, hız, içindeki komut); döngü olmayanlar yakalanmıyor', async () => {
    const YES = [
      ['dur diyene kadar devam et', 600, null], ['ben dur diyene kadar devam et', 600, null], ['ben dur diyene kadar tekrarla', 600, null], ['ben dur diyene kadar bas', 600, null],
      ['durana kadar tekrarla', 600, null], ['sürekli yap', 600, null], ['devam et durma', 600, null],
      ['ben dur diyene kadar aşağı kaydır', 600, 'aşağı kaydır'], ['sürekli sağa bas', 600, 'sağa bas'], ['dur diyene kadar aşağı ok', 600, 'aşağı ok'],
      ['dur diyene kadar aşağı kaydırmaya devam et', 600, 'aşağı kaydır'],
      ['yavaşça dur diyene kadar aşağı kaydır', 1200, 'aşağı kaydır'], ['dur diyene kadar hızlı sağa bas', 300, 'sağa bas'], ['saniyede bir sağa bas dur diyene kadar', 1000, 'sağa bas'],
      ['iki saniyede bir aşağı kaydır dur diyene kadar', 2000, 'aşağı kaydır'], ['3 saniyede bir sağa bas sürekli', 3000, 'sağa bas'],
      ['keep going until I say stop', 600, null], ['keep scrolling down until I say stop', 600, 'scroll down'], ["don't stop until I say stop", 600, null],
      ['every 2 seconds press the right arrow until I say stop', 2000, 'press the right arrow'], ['keep pressing right until I say stop', 600, 'press right']
    ];
    const NO = ['devam et', 'sürekli böyle yapma', "her gün 9'da hatırlat", 'her zaman böyle yap', 'dur bir dakika düşüneyim', 'dur', 'sürekli', 'sürekli bana mesaj atıyor',
      'keep going', "don't stop the music", 'devam', 'aşağı kaydır', 'bir daha', 'dur diyene kadar ne yapacaksın?', 'sesi kıs'];
    const bad = [];
    for (const [text, ms, inner] of YES) {
      const d = router.sureDecision(text);
      if (d?.route !== 'loop' || d.args.everyMs !== ms || (d.args.inner ?? null) !== inner || quick.splitSteps(text).length !== 1) bad.push(`"${text}" → ${d ? `${d.route} ${JSON.stringify(d.args)}` : 'yok'}`);
    }
    for (const text of NO) { const d = router.sureDecision(text); if (d?.route === 'loop') bad.push(`yakalanmamalıydı: "${text}" → ${JSON.stringify(d.args)}`); }
    // the commands inside still read as before
    const inner = { 'aşağı kaydır': 'direction', 'sağa bas': 'direction', 'aşağı ok': 'direction', 'scroll down': 'direction', 'press the right arrow': 'window_action' };
    for (const [t, r] of Object.entries(inner)) if (router.sureDecision(t)?.route !== r) bad.push(`iç komut "${t}" → ${router.sureDecision(t)?.route}`);
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${YES.length} döngü cümlesi, ${NO.length} döngü olmayan` };
  });

  await check('Kurallar: tetikleyici tanımla, listele, sil (Türkçe, İngilizce); tuş birleşimi "cmd+k\'ye bas"', async () => {
    const ADD = [
      ["her 'sonraki' dediğimde sağ ok'a bas", 'sonraki', "sağ ok'a bas"], ["her yolla dediğimde Gönder'e bas", 'yolla', "Gönder'e bas"],
      ["ne zaman 'geç' desem sağa kaydır", 'geç', 'sağa kaydır'], ["'kes' deyince cmd+k'ye bas", 'kes', "cmd+k'ye bas"],
      ['whenever I say next press the right arrow', 'next', 'press the right arrow'], ['every time I say send it press Send', 'send it', 'press Send'],
      ['bundan sonra her "ileri" dediğimde aşağı kaydır', 'ileri', 'aşağı kaydır']
    ];
    const LIST = ['tetikleyiciler neler', 'hangi tetikleyiciler var', 'tetikleyicileri göster', 'list the triggers'];
    const REMOVE = [['tetikleyiciyi kapat', null], ['tetikleyicileri sil', null], ["'sonraki' tetikleyicisini sil", 'sonraki'], ['sonraki tetikleyicisini kaldır', 'sonraki'], ['stop the triggers', null], ["remove the 'next' trigger", 'next']];
    const NO = ['her zaman böyle yap', "her gün 9'da hatırlat", 'ne zaman gelecek?', 'sonraki', 'tetik'];
    const bad = [];
    for (const [text, phrase, command] of ADD) {
      const d = router.sureDecision(text);
      if (d?.route !== 'trigger_add' || d.args.phrase !== phrase || d.args.command !== command || quick.splitSteps(text).length !== 1) bad.push(`"${text}" → ${d ? `${d.route} ${JSON.stringify(d.args)}` : 'yok'}`);
    }
    for (const text of LIST) if (router.sureDecision(text)?.route !== 'trigger_list') bad.push(`liste: "${text}" → ${router.sureDecision(text)?.route}`);
    for (const [text, phrase] of REMOVE) { const d = router.sureDecision(text); if (d?.route !== 'trigger_remove' || (d.args.phrase ?? null) !== phrase) bad.push(`sil: "${text}" → ${d ? `${d.route} ${JSON.stringify(d.args)}` : 'yok'}`); }
    for (const text of NO) { const d = router.sureDecision(text); if (d?.route?.startsWith('trigger_')) bad.push(`yakalanmamalıydı: "${text}" → ${d.route}`); }
    const combo = router.sureDecision("cmd+k'ye bas");
    if (combo?.route !== 'window_action' || combo.args.keys !== 'cmd+k') bad.push(`cmd+k → ${JSON.stringify(combo)}`);
    const keys = router.sureDecision("sağ ok'a bas");
    if (keys?.route !== 'direction' || !keys.args.keys) bad.push(`sağ ok'a bas → ${JSON.stringify(keys?.args)}`);
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${ADD.length} tanım, ${LIST.length} liste, ${REMOVE.length} silme, ${NO.length} başka` };
  });

  await check('İngilizce döngü ve tetikleyici cümleleri zamanlayıcı sanılıp beyne gitmiyor ("until", "whenever")', async () => {
    const tools = fakeTools();
    router.useFakes(tools);
    const a = await router.tryFast('keep scrolling down until I say stop', () => {});
    const b = await router.tryFast('whenever I say next press the right arrow', () => {});
    loop.stopLoop('test', { quiet: true });
    triggers.removeTriggers();
    return { ok: a.handled && /Başladım/.test(a.text) && b.handled && /Tamam/.test(b.text), note: `"${a.text}" · "${b.text}"` };
  });

  // -------------------------------------------------------------------------------------------------------------
  await check('Döngü: ritimde N vuruş = araç N kez; "iki saniyede bir" 2 sn; komutsuz "devam et" son komutu sürdürür', async () => {
    const tools = fakeTools();
    router.useFakes(tools);
    const out = await router.tryFast('dur diyene kadar aşağı kaydır', () => {});
    await advance(0);
    const first = tools.calls.length;
    await advance(599);
    const before = tools.calls.length;
    await advance(1);
    await advance(600 * 3);
    const five = tools.calls.length;
    const state = loop.looping();
    loop.stopLoop('test', { quiet: true });
    await advance(5000);
    const after = tools.calls.length;
    // every two seconds
    const t2 = fakeTools();
    router.useFakes(t2);
    await router.tryFast('iki saniyede bir sağa bas dur diyene kadar', () => {});
    await advance(0); await advance(1999);
    const slow1 = t2.calls.length;
    await advance(1); await advance(2000);
    const slow3 = t2.calls.length;
    loop.stopLoop('test', { quiet: true });
    // "ben dur diyene kadar devam et": the last plain command ("sola") again and again
    const t3 = fakeTools();
    router.useFakes(t3);
    await router.tryFast('sola', () => {});
    const go = await router.tryFast('ben dur diyene kadar devam et', () => {});
    await advance(0); await advance(1200);
    const again = callText(t3);
    loop.stopLoop('test', { quiet: true });
    const ok = /Başladım/.test(out.text) && first === 1 && before === 1 && five === 5 && after === 5 && tools.calls.every(c => c.name === 'desktop_scroll' && c.args.direction === 'down')
      && state?.beats >= 4 && slow1 === 1 && slow3 === 3 && /Başladım/.test(go.text) && again === 'desktop_scroll:left desktop_scroll:left desktop_scroll:left desktop_scroll:left';
    return { ok, note: `"${out.text}" · ilk vuruş ${first}, 599 ms'de ${before}, 5 vuruşta ${five}, durunca ${after} · 2 sn: ${slow1} → ${slow3} · devam et: ${again}` };
  });

  await check('Döngü: yazılan "dur" durdurur ("Durdum: N kez."); /api/talk/state döngüyü gösterir', async () => {
    const r = talkRig();
    const start = await r.say('dur diyene kadar aşağı kaydır');
    await advance(0); await advance(600 * 4);
    const state = r.talk.state().loop;
    const n = r.tools.calls.length;
    const stop = await r.say('dur');
    await advance(3000);
    const ok = start.kind === 'fast' && state?.beats === 5 && n === 5 && stop.kind === 'loop_stop' && stop.text === 'Durdum: 5 kez.' && r.tools.calls.length === 5 && !loop.looping() && !r.model.calls.length;
    return { ok, note: `başlat: ${start.kind} · state ${JSON.stringify(state)} · "${stop.text}" (${stop.kind}) · sonra ${r.tools.calls.length} çağrı · konuşan ${r.model.calls.length} kez soruldu` };
  });

  await check('Döngü: ses modunda adsız ve tanıma emin değilken "dur" da durdurur; sesle başlayan döngünün sonu bir kez söylenir', async () => {
    const speaker = fakeSpeaker();
    const r = talkRig({ speaker });
    await r.say('Handry, dur diyene kadar aşağı kaydır', { source: 'voice' });
    await advance(0); await advance(600);
    const stop = await r.say('Dur.', { source: 'voice', open: true, confidence: 0.2 });
    const yeter = [];
    for (const word of ['yeter', 'sus', 'stop', 'tamam yeter']) {
      await r.say('dur diyene kadar aşağı kaydır');
      await advance(0);
      yeter.push((await r.say(word, { source: 'voice', open: true, confidence: 0.3 })).kind);
    }
    // each loop's end is said once (five loops here, the first one 2 beats)
    const ends = speaker.said.filter(s => /^Durdum/.test(s));
    const ok = stop.kind === 'loop_stop' && stop.text === 'Durdum: 2 kez.' && ends.length === 5 && ends.filter(s => s === 'Durdum: 2 kez.').length === 1 && yeter.every(k => k === 'loop_stop') && !loop.looping();
    return { ok, note: `"Dur." → ${stop.kind} "${stop.text}" · söylenen: ${JSON.stringify(speaker.said)} · yeter/sus/stop/tamam yeter: ${yeter.join(', ')}` };
  });

  await check('Döngü: yeni komut durdurur, sonra o komut yapılır; adsız oda konuşması durdurmaz', async () => {
    const r = talkRig({ replies: ['IGNORE', 'IGNORE'] });
    await r.say('dur diyene kadar aşağı kaydır');
    await advance(0); await advance(600);
    const cmd = await r.say('sesi biraz kıs');
    await advance(3000);
    const calls = callText(r.tools);
    // voice mode, unnamed talk in the room (not a stop word): the loop goes on
    await r.say('dur diyene kadar aşağı kaydır');
    await advance(0);
    await r.say('bu akşam ne yiyelim', { source: 'voice', open: true, confidence: 0.9 });
    const still = Boolean(loop.looping());
    loop.stopLoop('test', { quiet: true });
    const ok = cmd.kind === 'fast' && calls === 'desktop_scroll:down desktop_scroll:down mac_action:volume_down' && cmd.events.some(e => e.type === 'talk' && /Durdum \(yeni komut\): 2 kez/.test(e.text || '')) && still;
    return { ok, note: `${calls} · ${cmd.events.filter(e => e.type === 'talk').map(e => e.text).join(' | ')} · oda konuşmasından sonra sürüyor: ${still}` };
  });

  await check('Döngü: öndeki uygulama değişince durur (Handry\'nin kendi çubuğu sayılmaz); çubukta bir satır, sesle başladıysa bir kez söylenir', async () => {
    const speaker = fakeSpeaker();
    const r = talkRig({ speaker });
    notices.length = 0;
    await r.say('Handry, dur diyene kadar aşağı kaydır', { source: 'voice' });
    await advance(0); await advance(600);
    r.tools.front = { app: 'Handry', bundleId: 'studio.purpfox.foxie', window: '', pid: 5 };
    await advance(600);
    r.tools.front = FINDER;
    await advance(600);
    const n = r.tools.calls.length;
    r.tools.front = { app: 'Safari', bundleId: 'com.apple.Safari', window: 'YouTube', pid: 6 };
    await advance(600);
    const ok = n === 4 && r.tools.calls.length === 4 && !loop.looping() && notices.join() === 'Durdum (öndeki uygulama değişti): 4 kez.' && speaker.said.filter(s => /^Durdum/.test(s)).length === 1;
    return { ok, note: `Handry önde de sürdü: ${n} vuruş · Safari önde: ${r.tools.calls.length} · çubuk: ${JSON.stringify(notices)} · ses: ${JSON.stringify(speaker.said)}` };
  });

  await check('Döngü: acil durdurma, olmayan vuruş, 500 vuruş, 5 dakika durdurur', async () => {
    notices.length = 0;
    const run = async (text, setup = () => {}, ms = 0) => {
      const tools = fakeTools();
      router.useFakes(tools);
      await router.tryFast(text, () => {});
      setup(tools);
      await advance(0);
      if (ms) await advance(ms);
      return tools;
    };
    const flag = await run('dur diyene kadar aşağı kaydır', () => {}, 600);
    requestStop('test');
    await advance(600);
    clearStop();
    const flagCalls = flag.calls.length;
    const fail = await run('dur diyene kadar aşağı kaydır', t => { t.fail.push('desktop_scroll'); });
    await advance(1200);
    const failCalls = fail.calls.length;
    const fast = await run('dur diyene kadar hızlı aşağı kaydır', () => {}, 6 * 60 * 1000);
    const slow = await run('iki saniyede bir aşağı kaydır dur diyene kadar', () => {}, 6 * 60 * 1000);
    // (the first beat ran when the loop started; the second fails)
    const want = ['Durdum (acil durdurma): 2 kez.', 'Durdum (bir adım olmadı): 1 kez.', 'Durdum (500 kez oldu): 500 kez.', 'Durdum (5 dakika doldu): 150 kez.'];
    const ok = flagCalls === 2 && failCalls === 2 && fast.calls.length === 500 && slow.calls.length === 150 && notices.join('|') === want.join('|') && !loop.looping();
    return { ok, note: `acil: ${flagCalls} · olmayan: ${failCalls} · hızlı: ${fast.calls.length} · 2 sn: ${slow.calls.length} · ${JSON.stringify(notices)}` };
  });

  await check('Döngü: basit olmayan komut tekrar edilmez (yazma, sekme kapatma, uygulama açma), son komut yoksa söylenir; hiçbiri beyne düşmez', async () => {
    const tools = fakeTools();
    router.useFakes(tools);
    const outs = [];
    for (const t of ['dur diyene kadar şunu yaz: merhaba', 'dur diyene kadar sekmeyi kapat', "dur diyene kadar Spotify'ı aç", 'ben dur diyene kadar devam et']) outs.push(await router.tryFast(t, () => {}));
    await advance(5000);
    const ok = outs.slice(0, 3).every(o => o.handled && /Sadece basit komutları/.test(o.text)) && outs[3].handled && /Neyi tekrarlayacağımı bilmiyorum/.test(outs[3].text) && !tools.calls.length && !loop.looping();
    return { ok, note: outs.map(o => `${o.handled ? '✓' : '✗'} ${o.text}`).join(' | ') };
  });

  // -------------------------------------------------------------------------------------------------------------
  await check('Tetikleyici: tanımlanır; ses modunda adsız söylenen söz aracı çalıştırır; daha uzun cümle, emin olunmayan tanıma, onay penceresi çalıştırmaz', async () => {
    triggers.removeTriggers();
    let dialog = false;
    const r = talkRig({ dialog: () => dialog });
    const add = await r.say("her 'sonraki' dediğimde sağ ok'a bas");
    const saved = triggers.listTriggers();
    const fire = await r.say('Sonraki.', { source: 'voice', open: true, confidence: 0.8 });
    const one = callText(r.tools);
    const longer = await r.say('sonraki slayta geçelim mi', { source: 'voice', open: true, confidence: 0.9 });
    const unsure = await r.say('sonraki', { source: 'voice', open: true, confidence: 0.4 });
    dialog = true;
    const blocked = await r.say('sonraki', { source: 'voice', open: true, confidence: 0.9 });
    dialog = false;
    await sleep(1100);
    const typed = await r.say('sonraki');
    const ok = /Tamam: "sonraki"/.test(lineOf(add)) && saved.length === 1 && saved[0].route === 'direction' && fire.kind === 'trigger' && one === 'desktop_key:right'
      && longer.kind !== 'trigger' && unsure.kind === 'unsure' && blocked.kind !== 'trigger' && typed.kind === 'trigger' && callText(r.tools) === 'desktop_key:right desktop_key:right';
    return { ok, note: `"${lineOf(add)}" · adsız: ${fire.kind} ${one} · uzun: ${longer.kind} · %40: ${unsure.kind} · onay penceresi: ${blocked.kind} · yazılan: ${typed.kind} · ${callText(r.tools)}` };
  });

  await check('Olmayan iş beyne gitmez: tetikleyicinin komutu olmazsa kısa satır (seste bir kez), döngünün ilk vuruşu olmazsa döngü başlamaz', async () => {
    triggers.removeTriggers();
    const speaker = fakeSpeaker();
    const r = talkRig({ speaker });
    await r.say("her yolla dediğimde Gönder'e bas");
    r.tools.fail.push('desktop_click');
    brainRuns = 0;
    const fired = await r.say('yolla', { source: 'voice', open: true, confidence: 0.9 });
    const line = fired.events.find(e => e.type === 'done' && !e.talk)?.text || '';
    const saidFail = speaker.said.filter(s => /tetikleyicisi olmadı/.test(s));
    // a loop whose first beat fails: no loop, one line, no brain
    r.tools.fail.push('desktop_scroll');
    const start = await r.say('dur diyene kadar aşağı kaydır');
    await advance(5000);
    const loopLineText = start.events.find(e => e.type === 'done' && !e.talk)?.text || '';
    triggers.removeTriggers();
    const ok = fired.kind === 'trigger' && /^"yolla" tetikleyicisi olmadı: NOT_FOUND/.test(line) && saidFail.length === 1 && brainRuns === 0
      && /^"aşağı kaydır" olmadı: NOT_FOUND/.test(loopLineText) && !loop.looping() && r.tools.calls.filter(c => c.name === 'desktop_scroll').length === 1;
    return { ok, note: `"${line}" · söylenen: ${JSON.stringify(saidFail)} · döngü: "${loopLineText}" · beyin ${brainRuns} kez` };
  });

  await check('Döngünün başlangıcı sessiz (kaydırma cevaptır); eski yolda (voice.confirmations) sesli başlangıç "dur" gibi bir söz içermiyor; çubukta ipucuyla tam satır', async () => {
    // (2026-12-17: a loop that started says nothing now, the scrolling is the answer; the old talkative way,
    // voice.confirmations: true, says "Başladım." without the "dur" hint)
    const { resetConfig } = await import('../core/config.js');
    const cfg = path.join(process.env.JEVIS_HOME, 'config.json');
    const run = async () => {
      const speaker = fakeSpeaker();
      const r = talkRig({ speaker });
      const start = await r.say('Handry, dur diyene kadar aşağı kaydır', { source: 'voice' });
      loop.stopLoop('test', { quiet: true });
      return { said: speaker.said, bar: start.events.find(e => e.type === 'done' && !e.talk)?.text || '' };
    };
    const quiet = await run();
    fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });
    fs.writeFileSync(cfg, JSON.stringify({ voice: { confirmations: true } }));
    resetConfig();
    let old;
    try { old = await run(); } finally { fs.rmSync(cfg, { force: true }); resetConfig(); }
    const HUSHY = /(?<![\p{L}])(?:dur|sus|yeter|kes|stop|quiet|enough)(?![\p{L}])/iu;
    const ok = quiet.said.length === 0 && old.said.length === 1 && old.said[0] === 'Başladım.' && !old.said.some(s => HUSHY.test(s)) && /Başladım; durdurmak için "dur" de\./.test(quiet.bar);
    return { ok, note: `söylenen: ${JSON.stringify(quiet.said)} (eski yol: ${JSON.stringify(old.said)}) · çubuk: "${quiet.bar}"` };
  });

  await check('Tetikleyici: düğme basma yazılan komutla aynı yoldan (desktop_click, bekçi sorar); İngilizce; saniyede en çok 2', async () => {
    triggers.removeTriggers();
    const r = talkRig();
    await r.say("her yolla dediğimde Gönder'e bas");
    await r.say('whenever I say next press the right arrow');
    const a = await r.say('yolla', { source: 'voice', open: true, confidence: 0.7 });
    const b = await r.say('next', { source: 'voice', open: true, confidence: 0.7 });
    await sleep(1100);
    const burst = [];
    for (let i = 0; i < 4; i++) burst.push((await r.say('next', { source: 'voice', open: true, confidence: 0.9 })).kind);
    const calls = callText(r.tools);
    const ok = a.kind === 'trigger' && b.kind === 'trigger' && r.tools.calls[0]?.name === 'desktop_click' && r.tools.calls[0].args.target === 'Gönder'
      && burst.filter(k => k === 'trigger').length === 2 && calls === 'desktop_click:Gönder desktop_key:right desktop_key:right desktop_key:right';
    return { ok, note: `${calls} · peş peşe 4: ${burst.join(', ')}` };
  });

  await check('Tetikleyici: "dur" gibi sözler ve basit olmayan komutlar reddedilir; listele, birini sil, hepsini sil; en çok 8; sunucu açılışında silinir', async () => {
    triggers.removeTriggers();
    const tools = fakeTools();
    router.useFakes(tools);
    const say = async t => (await router.tryFast(t, () => {})).text;
    const refusedWord = await say("her 'dur' dediğimde aşağı kaydır");
    const refusedYes = await say('her evet dediğimde aşağı kaydır');
    const refusedLong = await say("her 'bir iki üç dört beş' dediğimde aşağı kaydır");
    const refusedCmd = await say("her 'rapor' dediğimde Ali'ye mesaj at");
    const refusedLoop = await say("her 'ileri' dediğimde dur diyene kadar aşağı kaydır");
    const refusedMem = await say("her 'not' dediğimde bunu unutma: süt al");
    const none = triggers.listTriggers().length;
    await say("her 'sonraki' dediğimde sağ ok'a bas");
    await say("her 'önceki' dediğimde sol ok'a bas");
    const list = await say('tetikleyiciler neler');
    const one = await say("'sonraki' tetikleyicisini sil");
    const left = triggers.listTriggers().map(t => t.phrase);
    const all = await say('tetikleyicileri sil');
    const empty = await say('tetikleyiciler neler');
    for (let i = 1; i <= 8; i++) await say(`her 'kelime ${i}' dediğimde aşağı kaydır`);
    const ninth = await say("her 'dokuzuncu' dediğimde aşağı kaydır");
    const again = await say("her 'kelime 3' dediğimde yukarı kaydır");
    const eight = triggers.listTriggers().length;
    // app/server.js clears them when it starts (the one line next to clearNoAsk())
    const server = fs.readFileSync(new URL('../app/server.js', import.meta.url), 'utf8');
    const listen = server.slice(server.indexOf('server.listen('));
    triggers.clearTriggers();
    const cleared = triggers.listTriggers().length;
    const ok = /tetikleyici olamaz/.test(refusedWord) && /tetikleyici olamaz/.test(refusedYes) && /en çok 4 kelime/.test(refusedLong)
      && [refusedCmd, refusedLoop, refusedMem].every(t => /Bunu tetikleyici yapamam/.test(t)) && none === 0
      && /"sonraki" → sağ ok'a bas/.test(list) && /"önceki"/.test(list) && /Silindi: "sonraki"/.test(one) && left.join() === 'önceki' && /Silindi: "önceki"/.test(all) && /Tetikleyici yok/.test(empty)
      && /En çok 8/.test(ninth) && /Eskisinin yerine/.test(again) && eight === 8 && /clearTriggers\(\)/.test(listen.slice(0, 600)) && /import \{ clearTriggers \} from '\.\.\/core\/triggers\.js'/.test(server)
      && cleared === 0 && !tools.calls.length;
    return { ok, note: [refusedWord, refusedLong, refusedCmd, list, one, all, ninth, again, `8 → ${eight}, açılışta → ${cleared}`].join(' | ') };
  });

  await check('Tetikleyici döngüyü durdurur (yeni komut); döngü sürerken "kes" tetikleyici değil, durdurma', async () => {
    triggers.removeTriggers();
    const r = talkRig();
    await r.say("her 'sonraki' dediğimde sağ ok'a bas");
    await r.say("'kes' deyince cmd+k'ye bas");
    await r.say('dur diyene kadar aşağı kaydır');
    await advance(0);
    const fired = await r.say('sonraki', { source: 'voice', open: true, confidence: 0.9 });
    const stopped = !loop.looping();
    await r.say('dur diyene kadar aşağı kaydır');
    await advance(0);
    const kes = await r.say('kes', { source: 'voice', open: true, confidence: 0.9 });
    await sleep(1100);
    const kesAlone = await r.say('kes', { source: 'voice', open: true, confidence: 0.9 });
    const calls = callText(r.tools);
    triggers.removeTriggers();
    const ok = fired.kind === 'trigger' && stopped && kes.kind === 'loop_stop' && kesAlone.kind === 'trigger' && calls === 'desktop_scroll:down desktop_key:right desktop_scroll:down desktop_key:cmd+k';
    return { ok, note: `${calls} · sonraki: ${fired.kind}, döngü durdu: ${stopped} · döngüde kes: ${kes.kind} · sonra kes: ${kesAlone.kind}` };
  });
} finally {
  while (rigs.length) rigs.pop().dispose();
  loop.stopLoop('test', { quiet: true });
  loop.useLoopClock(null);
  router.useFakes(null);
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
