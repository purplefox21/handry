// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The brake for stuck jobs (S20-C, core/brake.js): a model that repeats an action that changes nothing is told, then
// refused, then stopped; what must never trip doesn't. Stand-ins only: a made-up clock, made-up tool results, made-up
// pages and trees, a made-up pilot and jobs; throwaway Handry home. No real app, mouse, key, screenshot, sound or model.
//   1. the state machine: the instruction at the 3rd unchanged action, the refusal of the same action the 4th time, the
//      stop at the 6th (refused ones count), the halted state afterwards; the same action by resolved target / by a point
//      within 1 % / by text and keys; unknown results (null) never count; a change resets;
//   2. what must never trip: scrolling and navigation keys (an instruction, never a refusal or a stop), games and
//      picture-only windows (changed unknown), calculator digits (they change), double clicks, volume / music / files /
//      memory / reading / looking tools, wait_for_user, many different actions that each change something;
//   3. waiting: the same text 3 times → instruction, then refusal; 60 s in all; a picture-change wait in a game gets
//      300 s; found / changed resets; a model that goes on after refusals is stopped;
//   4. resets: any change, a read that shows something new (not the same again), 90 s idle, a new turn; the pilot's
//      15-call note (never a refusal); the worker has no cap;
//   5. config: JEVIS_BRAKE=off, config numbers, enable() returns null when off;
//   6. through callTool (made-up tools in place of the real ones): the instruction at the end of the result, the refusal
//      without running the tool, the stop signal, tools run inside a tool (handry_do's fast path) never braked, the
//      app's own process (brake not enabled) never braked, the log rows carry no words;
//   7. the plumbing: hands/desktop.js › treeChanged on made-up trees, hands/browser.js's page fingerprint on a made-up
//      document (text, value, state, big canvas = unknown), the turn file and the signal file (markTurn / readTurn /
//      watchSignals: only pilot and worker signals, once each, never an older one);
//   8. the app side (core/talk.js › brake): the pilot's turn is interrupted (no STOP flag), the worker's job is halted
//      (halt, not abort), one line to the user, the new-turn mark, a signal with nothing running does nothing.
// Usage: node tests/brake-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-brake-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'off';
process.env.JEVIS_TEST_CONFIRM = 'deny';
delete process.env.JEVIS_BRAKE;

const brake = await import('../core/brake.js');
const { createBrake, brakeSettings, classify, actionKey } = brake;
const { callTool, TOOLS } = await import('../core/tools.js');
const desktop = await import('../hands/desktop.js');
const browserMod = await import('../hands/browser.js');
const { createTalk } = await import('../core/talk.js');
const { clearStop, isStopped } = await import('../guard/stop.js');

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
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 14).join('\n            ')}` : ''}`);
}

// ---------------------------------------------------------------------------------------------------------------
// A made-up brake with a made-up clock

function mk({ role = 'worker', turn = () => 0, cfg = {}, picture = { w: 1000, h: 1000 } } = {}) {
  const sigs = [];
  const events = [];
  const clock = { t: 1_000_000 };
  const b = createBrake({ now: () => clock.t, settings: brakeSettings({}, cfg), role, turn, pictureSize: () => picture, onSignal: s => sigs.push(s), onEvent: e => events.push(e) });
  /** One call as callTool would make it: before(), then after() unless refused. gap: seconds passed before it. */
  const call = (name, args = {}, res = {}, gap = 1) => {
    clock.t += gap * 1000;
    const gate = b.before(name, args);
    if (gate) return { refused: true, text: gate.refuse, kind: gate.kind };
    clock.t += (res.ms || 0);
    const v = b.after(name, args, { ok: true, ...res });
    return { refused: false, note: v?.note || '' };
  };
  return { b, sigs, events, clock, call };
}
const none = { changed: false, element: 'Kaydet' };
const click = target => ['desktop_click', { target }];

try {
  // ---------------------------------------------------------------------------------------------------------------
  // 1. The three steps

  await check('Üst üste 3 sonuçsuz hareket: 3.sünde sonuca açık söz; 1. ve 2.de yok', async () => {
    const m = mk();
    const a = m.call(...click('Kaydet'), none);
    const b = m.call(...click('Kaydet'), none);
    const c = m.call(...click('Kaydet'), none);
    return { ok: !a.note && !b.note && /üst üste 3|nothing has changed after 3|3 actions/.test(c.note) && /Aynısını tekrarlama|Do not repeat/.test(c.note), note: `${JSON.stringify([a.note, b.note, c.note])}` };
  });

  await check('Aynı hareket 4. kez sonuçsuz: çalıştırılmadan reddediliyor (araç çağrılmıyor)', async () => {
    const m = mk();
    for (let i = 0; i < 3; i++) m.call(...click('Kaydet'), none);
    const d = m.call(...click('Kaydet'), none);
    return { ok: d.refused && d.kind === 'same' && /Yapılmadı|Not done/.test(d.text) && !m.sigs.length, note: d.text };
  });

  await check('6. sonuçsuz hareket: iş durduruluyor (sinyal: araç, ne, rol), kullanıcıya tek kısa satır; sonrası "durduruldu" reddi', async () => {
    const m = mk();
    for (let i = 0; i < 3; i++) m.call(...click('Kaydet'), none);
    const d4 = m.call(...click('Kaydet'), none);
    const d5 = m.call(...click('Kaydet'), none);
    const d6 = m.call(...click('Kaydet'), none);
    const after = m.call('desktop_read', {}, { fingerprint: 'x' });
    const sig = m.sigs[0];
    const ok = d4.refused && d5.refused && /Bir tane daha|One more/.test(d5.text) && d6.refused && d6.kind === 'stop' && m.sigs.length === 1
      && sig.role === 'worker' && sig.tool === 'desktop_click' && /Kaydet/.test(sig.what) && /Takıldım|I got stuck/.test(sig.line) && sig.line.length < 120
      && after.refused && after.kind === 'halted';
    return { ok, note: `${JSON.stringify(sig)} · ${d5.text}` };
  });

  await check('Farklı hareketler de sayılır: 3.de söz, 5.te "bir tane daha", 6.da durur (çalışan 6.ncıyı yapmıştı)', async () => {
    const m = mk();
    const notes = [];
    for (const t of ['A', 'B', 'C', 'D', 'E']) notes.push(m.call(...click(t), { changed: false, element: t }).note);
    const f = m.call(...click('F'), { changed: false, element: 'F' });
    return { ok: !notes[0] && !notes[1] && notes[2] && !notes[3] && /Bir tane daha|One more/.test(notes[4]) && /durdurdu|stopped/.test(f.note) && m.sigs.length === 1, note: `${notes.map(n => n.slice(0, 20))} · ${f.note.slice(0, 60)}` };
  });

  await check('Aynı hareket: çözülen öğeye göre ("Kaydet" ve "Save" aynı düğme), noktaya göre (%1 içinde), yazıya göre (başka yazı aynı değil)', async () => {
    // resolved element: different words, same control → the same action (the 4th is refused by the words the model used last)
    const m = mk();
    m.call(...click('Kaydet'), none);
    m.call(...click('Save'), { changed: false, element: 'Kaydet' });
    m.call(...click('Kaydet'), none);
    const sameByName = m.call(...click('Kaydet'), none);
    // a point within 1 % of the picture
    const p = mk();
    const at = (x, y) => ['desktop_click_at', { x, y, description: 'oyun alanı' }];
    p.call(...at(500, 500), { changed: false });
    p.call(...at(505, 503), { changed: false });
    p.call(...at(496, 508), { changed: false });
    const near = p.call(...at(502, 501), { changed: false });
    const far = mk();
    for (const x of [100, 300, 500]) far.call(...at(x, 500), { changed: false });
    const farNext = far.call(...at(700, 500), { changed: false });
    // text: typing different text into the same field is not the same action
    const t = mk();
    for (const w of ['a', 'b', 'c']) t.call('desktop_type', { target: 'Ad', text: w }, { changed: false, element: 'Ad' });
    const typed = t.call('desktop_type', { target: 'Ad', text: 'd' }, { changed: false, element: 'Ad' });
    const same = mk();
    for (let i = 0; i < 3; i++) same.call('desktop_type', { target: 'Ad', text: 'x' }, { changed: false, element: 'Ad' });
    const sameTyped = same.call('desktop_type', { target: 'Ad', text: 'x' }, { changed: false, element: 'Ad' });
    // keys
    const k = mk();
    for (let i = 0; i < 3; i++) k.call('desktop_key', { keys: 'cmd+k' }, { changed: false });
    const keyRefused = k.call('desktop_key', { keys: 'cmd+k' }, { changed: false });
    const keyOther = k.call('desktop_key', { keys: 'cmd+j' }, { changed: false });
    return { ok: sameByName.refused && near.refused && !farNext.refused && !typed.refused && sameTyped.refused && keyRefused.refused && !keyOther.refused, note: `ad ${sameByName.refused} nokta ${near.refused} uzak ${farNext.refused} başka yazı ${typed.refused} aynı yazı ${sameTyped.refused} tuş ${keyRefused.refused}/${keyOther.refused}` };
  });

  await check('Nokta payı resmin boyuna göre: 2000 piksellik resimde 15 piksel aynı nokta, 1000\'de değil', async () => {
    const run = pic => { const m = mk({ picture: pic }); for (const x of [500, 506, 512]) m.call('desktop_click_at', { x, y: 400, description: 'd' }, { changed: false }); return m.call('desktop_click_at', { x: 515, y: 400, description: 'd' }, { changed: false }).refused; };
    return { ok: run({ w: 2000, h: 1200 }) === true && run({ w: 600, h: 400 }) === false, note: `2000: ${run({ w: 2000, h: 1200 })} · 600: ${run({ w: 600, h: 400 })}` };
  });

  await check('Bilinmeyen (changed null / yok / hata) hiç sayılmaz: 20 kez art arda bile söz yok, ret yok, durma yok', async () => {
    const m = mk();
    const all = [];
    for (let i = 0; i < 20; i++) all.push(m.call(...click('Oyun'), { changed: null }));
    for (let i = 0; i < 10; i++) all.push(m.call(...click('Oyun'), {}));
    for (let i = 0; i < 10; i++) { m.clock.t += 1000; m.b.before('desktop_click', { target: 'Oyun' }); all.push({ note: m.b.after('desktop_click', { target: 'Oyun' }, { ok: false, code: 'NOT_FOUND' })?.note || '' }); }
    return { ok: all.every(r => !r.refused && !r.note) && !m.sigs.length && m.b.state.streak === 0, note: `streak ${m.b.state.streak}` };
  });

  await check('Bir değişiklik her şeyi sıfırlar: 2 sonuçsuz + 1 değişen + 2 sonuçsuz → söz yok; sonra aynı hareket reddedilmez', async () => {
    const m = mk();
    m.call(...click('A'), { changed: false, element: 'A' });
    m.call(...click('A'), { changed: false, element: 'A' });
    const changed = m.call(...click('B'), { changed: true, element: 'B' });
    const a = m.call(...click('A'), { changed: false, element: 'A' });
    const b = m.call(...click('A'), { changed: false, element: 'A' });
    const c = m.call(...click('A'), { changed: false, element: 'A' });
    return { ok: !changed.note && !a.note && !b.note && !!c.note && m.b.state.streak === 3, note: `streak ${m.b.state.streak}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 2. Must never trip

  await check('Kaydırma: bir şey değişirken sayılmaz; listenin sonunda 3. kaydırmada tek söz, ret yok, durdurma yok (30 kez)', async () => {
    const m = mk();
    const moving = [];
    for (let i = 0; i < 10; i++) moving.push(m.call('desktop_scroll', { direction: 'down' }, { changed: true }));
    const notes = [];
    for (let i = 0; i < 30; i++) notes.push(m.call('desktop_scroll', { direction: 'down' }, { changed: false }));
    const first = notes.findIndex(n => n.note);
    const b = mk();
    const web = [];
    for (let i = 0; i < 12; i++) web.push(b.call('browser_scroll', {}, { changed: false }));
    return { ok: moving.every(r => !r.note && !r.refused) && first === 2 && notes.every(r => !r.refused) && !m.sigs.length && web.every(r => !r.refused) && !b.sigs.length && m.b.state.streak === 0, note: `ilk söz ${first + 1}. kaydırma · söz sayısı ${notes.filter(n => n.note).length}` };
  });

  await check('Ok tuşları, PageDown, Home / End, boşluk, Tab: sayılan değil "yumuşak"; ⌘K gibi tuşlar sayılan', async () => {
    const m = mk();
    const keys = ['down', 'pagedown', 'cmd+down', 'right', 'end', 'home', 'space', 'tab', 'shift+tab', 'pageup', 'up', 'left'];
    const results = keys.map(k => m.call('desktop_key', { keys: k }, { changed: false }));
    const web = ['ArrowDown', 'PageDown', 'End', 'Meta+ArrowDown'].map(k => m.call('browser_press', { key: k }, { changed: false }));
    return { ok: [...results, ...web].every(r => !r.refused) && !m.sigs.length && classify('desktop_key', { keys: 'cmd+k' }) === 'act' && classify('desktop_key', { keys: 'pagedown' }) === 'soft' && classify('browser_press', { key: 'Enter' }) === 'act' && classify('browser_press', { key: 'ArrowRight' }) === 'soft', note: `streak ${m.b.state.streak}` };
  });

  await check('Oyun ve görüntüden ibaret pencere (changed bilinmiyor): 100 tıklama, aynı noktaya da, hiçbir şey olmuyor', async () => {
    const m = mk();
    const r = [];
    for (let i = 0; i < 100; i++) r.push(m.call('desktop_click_at', { x: 300, y: 300, description: 'taş' }, { changed: null }));
    for (let i = 0; i < 30; i++) r.push(m.call('desktop_key', { keys: 'left' }, { changed: null }));
    return { ok: r.every(x => !x.refused && !x.note) && !m.sigs.length, note: '' };
  });

  await check('Hesap makinesi rakamları (ekran değişiyor), çift tıklama, art arda farklı değişen hareketler: hiç söz yok', async () => {
    const m = mk();
    const r = [];
    for (let i = 0; i < 40; i++) r.push(m.call(...click(String(i % 10)), { changed: true, element: String(i % 10) }));
    for (let i = 0; i < 10; i++) r.push(m.call('desktop_click_at', { x: 100, y: 100, description: 'öğe', double: true }, { changed: true }));
    return { ok: r.every(x => !x.refused && !x.note) && !m.sigs.length, note: '' };
  });

  await check('Ses, müzik, dosya, hafıza, okuma, bakma, kullanıcıyı bekleme, izleyici araçları sayılmaz; arada olmaları da sıfırlamaz ya da saymaz', async () => {
    const m = mk();
    const others = ['mac_action', 'spotify_play', 'music_play', 'files_list', 'files_move', 'files_trash', 'memory_save', 'memory_search', 'notes_add', 'calendar_events', 'schedule_task', 'watch_start', 'watch_list', 'watch_stop', 'desktop_look', 'screen_draw', 'handry_do', 'jev_ask', 'more_tools', 'desktop_open_app', 'desktop_space', 'browser_open'];
    const r = [];
    for (let i = 0; i < 5; i++) for (const n of others) r.push(m.call(n, {}, { changed: false }));
    const classes = others.map(n => classify(n, {}));
    // the stuck pattern with them between is still caught (they neither reset nor count)
    const s = mk();
    for (let i = 0; i < 2; i++) { s.call(...click('X'), none); s.call('memory_search', {}, {}); }
    const third = s.call(...click('X'), none);
    return { ok: r.every(x => !x.refused && !x.note) && !m.sigs.length && classes.every(c => c === 'other' || c === 'read') && !!third.note, note: `${classes.join(',')}` };
  });

  await check('wait_for_user sıfırlar (kullanıcı bir şey yaptı)', async () => {
    const m = mk();
    m.call(...click('A'), { changed: false, element: 'A' });
    m.call(...click('A'), { changed: false, element: 'A' });
    m.call('wait_for_user', {}, { changed: false });
    const n = m.call(...click('A'), { changed: false, element: 'A' });
    return { ok: !n.note && m.b.state.streak === 1, note: `streak ${m.b.state.streak}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 3. Waiting

  await check('Aynı yazıyı beklemek: 3.de açık söz, 4.te ret; farklı yazı aynı sayılmaz', async () => {
    const m = mk();
    const timeout = { ok: false, code: 'TIMEOUT', ms: 5000 };
    const w = (text, res = timeout) => m.call('desktop_wait', { text, seconds: 5 }, res);
    const a = w('zzzz'), b = w('zzzz'), c = w('zzzz');
    const d = w('zzzz');
    const other = w('başka');
    return { ok: !a.note && !b.note && /boşuna beklendi|of waiting/.test(c.note) && d.refused && d.kind === 'wait' && !other.refused, note: `${c.note.slice(0, 80)} · ${d.text?.slice(0, 60)}` };
  });

  await check('Toplam bekleme: farklı yazılarla bile ~60 sn boşa beklenince söz, sonra ret; bulunan yazı her şeyi sıfırlar', async () => {
    const m = mk();
    const timeout = text => m.call('desktop_wait', { text, seconds: 25 }, { ok: false, code: 'TIMEOUT', ms: 25000 });
    const a = timeout('bir'), b = timeout('iki'), c = timeout('üç');
    const d = timeout('dört');
    // (even a new text is refused now: look at the screen first; an action that changes something, or a read that shows
    // something new, lets waiting start again)
    const found = m.call('desktop_wait', { text: 'beş', seconds: 25 }, { ok: true, ms: 800 });
    const act = m.call(...click('Düğme'), { changed: true, element: 'Düğme' });
    const after = timeout('altı');
    const okFound = mk();
    okFound.call('desktop_wait', { text: 'x', seconds: 25 }, { ok: false, code: 'TIMEOUT', ms: 25000 });
    const hit = okFound.call('desktop_wait', { text: 'y', seconds: 25 }, { ok: true, ms: 800 });
    const clean = okFound.call('desktop_wait', { text: 'z', seconds: 25 }, { ok: false, code: 'TIMEOUT', ms: 25000 });
    return { ok: !a.note && !b.note && /boşuna beklendi|of waiting/.test(c.note) && d.refused && found.refused && !act.refused && !after.refused && !after.note && !hit.note && !clean.note && okFound.b.state.wait.ms === 25000, note: `${c.note.slice(0, 70)} · ${d.kind}` };
  });

  await check('Oyunda rakibi beklemek (change: true): 4 dk boyunca serbest, 300 sn dolunca söz (yine serbest), 600 sn dolunca ret; rakip oynayınca sıfırlanır', async () => {
    const m = mk();
    const wait = res => m.call('desktop_wait', { change: true, seconds: 60 }, { ...res, ms: 60000 });
    const r = [];
    for (let i = 0; i < 4; i++) r.push(wait({ changed: false }));
    const fifth = wait({ changed: false });
    const more = [];
    for (let i = 0; i < 5; i++) more.push(wait({ changed: false }));
    const refused = wait({ changed: false });
    const m2 = mk();
    for (let i = 0; i < 7; i++) m2.call('desktop_wait', { change: true, seconds: 60 }, { changed: false, ms: 60000 });
    const moved = m2.call('desktop_wait', { change: true, seconds: 60 }, { changed: true, ms: 12000 });
    const next = m2.call('desktop_wait', { change: true, seconds: 60 }, { changed: false, ms: 60000 });
    return { ok: r.every(x => !x.note && !x.refused) && /boşuna beklendi|of waiting/.test(fifth.note) && !fifth.refused && more.every(x => !x.refused && !x.note) && refused.refused && !moved.refused && !next.refused && !next.note && m2.b.state.wait.msChange === 60000, note: `${fifth.note.slice(0, 60)}` };
  });

  await check('Bekleme retlerine rağmen çağıran model durdurulur (4 ret) ve bir saniyelik bekleme gibi bilinmeyenler sayılmaz', async () => {
    const m = mk();
    const t = { ok: false, code: 'TIMEOUT', ms: 10000 };
    for (let i = 0; i < 3; i++) m.call('browser_wait', { text: 'x' }, t);
    const refusals = [1, 2, 3, 4].map(() => m.call('browser_wait', { text: 'x' }, t));
    const quiet = mk();
    const bad = [];
    for (let i = 0; i < 10; i++) bad.push(quiet.call('desktop_wait', { text: 'x' }, { ok: false, code: 'BAD_ARGS', ms: 5 }));
    for (let i = 0; i < 10; i++) bad.push(quiet.call('desktop_wait', { change: true }, { changed: null, ms: 5 }));
    return { ok: refusals.every(r => r.refused) && refusals[3].kind === 'stop' && m.sigs.length === 1 && m.sigs[0].reason === 'wait' && bad.every(r => !r.refused && !r.note), note: `${refusals.map(r => r.kind)} · ${m.sigs[0]?.line}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 4. Resets, the pilot's cap

  await check('Okuma yeni bir şey gösterirse sıfırlar; aynı okuma sıfırlamaz', async () => {
    const m = mk();
    m.call(...click('A'), { changed: false, element: 'A' });
    m.call(...click('A'), { changed: false, element: 'A' });
    m.call('desktop_read', {}, { fingerprint: 'ilk' }); // the first read of this tool shows something new
    const c1 = m.call(...click('A'), { changed: false, element: 'A' });
    m.call('desktop_read', {}, { fingerprint: 'ilk' }); // the same again: nothing new
    const c2 = m.call(...click('A'), { changed: false, element: 'A' });
    const c3 = m.call(...click('A'), { changed: false, element: 'A' });
    const n = mk();
    for (let i = 0; i < 2; i++) n.call(...click('A'), { changed: false, element: 'A' });
    n.call('desktop_read', {}, { fingerprint: 'bir' });
    const e1 = n.call(...click('A'), { changed: false, element: 'A' });
    n.call('desktop_read', {}, { fingerprint: 'iki' });
    n.call(...click('A'), { changed: false, element: 'A' });
    const e3 = n.call(...click('A'), { changed: false, element: 'A' });
    return { ok: !c1.note && !c2.note && !!c3.note && !e1.note && !e3.note, note: `streak ${m.b.state.streak}/${n.b.state.streak}` };
  });

  await check('90 sn işlemsiz kalınca sıfırlanır (ret ve sayaç); 89 sn kalınca sıfırlanmaz', async () => {
    const m = mk();
    for (let i = 0; i < 3; i++) m.call(...click('A'), { changed: false, element: 'A' });
    const quick = m.call(...click('A'), { changed: false, element: 'A' }, 89);
    const slow = mk();
    for (let i = 0; i < 3; i++) slow.call(...click('A'), { changed: false, element: 'A' });
    const later = slow.call(...click('A'), { changed: false, element: 'A' }, 91);
    return { ok: quick.refused && !later.refused && slow.b.state.streak === 1, note: `89 sn: ${quick.refused} · 91 sn: ${later.refused}` };
  });

  await check('Uzun bir bekleme (100 sn) kendi sonucundan önce "işlemsiz 90 sn" sayılıp sıfırlanmaz; navigasyon araçları yeni sayfa gösterirse sıfırlar, aynı sayfayı yeniden açmak sıfırlamaz', async () => {
    const m = mk();
    m.call(...click('A'), { changed: false, element: 'A' });
    m.call(...click('A'), { changed: false, element: 'A' });
    const long = m.call('desktop_wait', { text: 'x', seconds: 100 }, { ok: false, code: 'TIMEOUT', ms: 100000 });
    const n = mk();
    n.call(...click('A'), { changed: false, element: 'A' });
    n.call(...click('A'), { changed: false, element: 'A' });
    n.call('browser_open', { url: 'https://a.test' }, { fingerprint: 'a' });
    n.call(...click('A'), { changed: false, element: 'A' });
    n.call('browser_open', { url: 'https://a.test' }, { fingerprint: 'a' }); // the same page again: nothing new
    const again = n.call(...click('A'), { changed: false, element: 'A' });
    return { ok: m.b.state.streak === 2 && m.b.state.wait.ms === 100000 && /boşuna beklendi|of waiting/.test(long.note) && !again.note && n.b.state.streak === 2, note: `${m.b.state.streak} ${n.b.state.streak}` };
  });

  await check('Yeni kullanıcı turu sıfırlar (pilotun MCP süreci turlardan uzun yaşar); durdurulmuş hal de kalkar', async () => {
    let turn = 'a';
    const m = mk({ role: 'pilot', turn: () => turn });
    for (let i = 0; i < 6; i++) m.call(...click('A'), { changed: false, element: 'A' });
    const halted = m.call(...click('B'), { changed: true });
    turn = 'b';
    const fresh = m.call(...click('A'), { changed: false, element: 'A' });
    return { ok: m.sigs.length === 1 && halted.refused && !fresh.refused && !fresh.note && m.b.state.streak === 1 && m.sigs[0].role === 'pilot', note: `${halted.kind} · streak ${m.b.state.streak}` };
  });

  await check('Pilot: bir turda 15. araç çağrısında "çalışana ver" notu (14.te yok), her 10 çağrıda bir daha; hiçbir şey kesilmez ve reddedilmez', async () => {
    const m = mk({ role: 'pilot' });
    const notes = [];
    for (let i = 1; i <= 36; i++) notes.push(m.call(i % 2 ? 'desktop_click' : 'desktop_type', { target: `öğe ${i}`, text: `t${i}` }, { changed: true, element: `öğe ${i}` }));
    const at = notes.map((n, i) => (n.note ? i + 1 : 0)).filter(Boolean);
    const w = mk({ role: 'worker' });
    const workerNotes = [];
    for (let i = 1; i <= 60; i++) workerNotes.push(w.call('desktop_click', { target: `öğe ${i}` }, { changed: true, element: `öğe ${i}` }));
    return { ok: at.join() === '15,25,35' && /WORK/.test(notes[14].note) && notes.every(n => !n.refused) && !m.sigs.length && workerNotes.every(n => !n.note && !n.refused), note: `notlar: ${at} · ${notes[14].note.slice(0, 90)}` };
  });

  await check('Yeni tur pilotun araç sayacını sıfırlar', async () => {
    let turn = 1;
    const m = mk({ role: 'pilot', turn: () => turn });
    for (let i = 1; i <= 14; i++) m.call('mac_action', {}, {});
    turn = 2;
    const fifteenth = m.call('mac_action', {}, {});
    for (let i = 1; i <= 13; i++) m.call('mac_action', {}, {});
    const fifteenthOfTurn2 = m.call('mac_action', {}, {});
    return { ok: !fifteenth.note && /WORK/.test(fifteenthOfTurn2.note), note: `${fifteenth.note.length}/${fifteenthOfTurn2.note.length}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 5. Config

  await check('Ayar: JEVIS_BRAKE=off kapatır, ortam config\'i ezer; config sayıları geçerli; geçersiz sayı varsayılana düşer', async () => {
    const base = brakeSettings({}, {});
    const off = brakeSettings({ JEVIS_BRAKE: 'off' }, { enabled: true });
    const on = brakeSettings({ JEVIS_BRAKE: 'on' }, { enabled: false });
    const cfgOff = brakeSettings({}, { enabled: false });
    const tuned = brakeSettings({}, { warnAfter: 2, stopAfter: 4, waitSeconds: 30, pilotCalls: 8 });
    const junk = brakeSettings({}, { warnAfter: 'x', stopAfter: -3, idleSeconds: null });
    const m = mk({ cfg: { warnAfter: 2, stopAfter: 4 } });
    const a = m.call(...click('A'), none);
    const b = m.call(...click('A'), none);
    m.call(...click('A'), none);
    const d = m.call(...click('A'), none);
    return { ok: base.enabled && !off.enabled && on.enabled && !cfgOff.enabled && tuned.warnAfter === 2 && tuned.waitSeconds === 30 && tuned.pilotCalls === 8 && junk.warnAfter === 3 && junk.stopAfter === 6 && junk.idleSeconds === 90 && !a.note && !!b.note && d.refused && m.sigs.length === 1, note: `${JSON.stringify(junk)}` };
  });

  await check('enable(): kapalıyken null döner ve brakeNow() null; JEVIS_BRAKE=off ile', async () => {
    const was = process.env.JEVIS_BRAKE;
    process.env.JEVIS_BRAKE = 'off';
    const off = brake.enable({ role: 'worker' });
    const nowOff = brake.brakeNow();
    delete process.env.JEVIS_BRAKE;
    const on = brake.enable({ role: 'worker', onSignal: () => {} });
    const nowOn = brake.brakeNow();
    process.env.JEVIS_BRAKE = 'off';
    const lateOff = brake.brakeNow(); // the setting is read at every call: off at run time works
    brake.disable();
    if (was === undefined) delete process.env.JEVIS_BRAKE; else process.env.JEVIS_BRAKE = was;
    return { ok: off === null && nowOff === null && on && nowOn === on && lateOff === null, note: '' };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 6. Through callTool

  const tool = name => TOOLS.find(t => t.name === name);
  const original = {};
  const fake = (name, run) => { const t = tool(name); original[name] ??= t.run; t.run = run; return t; };
  const textOf = r => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
  const logRows = () => {
    const dir = path.join(root, 'logs');
    return fs.existsSync(dir) ? fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))) : [];
  };

  await check('callTool: sonuçsuz tıklama — 3.sünde sonuç sonunda talimat, 4.te araç çalışmadan ret (isError), 6.da sinyal; log satırlarında söz yok', async () => {
    let runs = 0;
    fake('desktop_click', async ({ target }) => { runs++; return { content: [{ type: 'text', text: `Tıklandı: ${target}` }], meta: { changed: false, element: { name: 'Gizli Düğme', role: 'AXButton' }, logSummary: 'Tıklandı' } }; });
    const sigs = [];
    const clock = { t: 5_000_000 };
    brake.enable({ role: 'worker', now: () => clock.t, onSignal: s => sigs.push(s), pictureSize: () => ({ w: 1000, h: 1000 }) });
    const out = [];
    for (let i = 0; i < 6; i++) { clock.t += 1000; out.push(await callTool('desktop_click', { target: 'gizli kelime' })); }
    brake.disable();
    const rows = logRows().filter(r => /^brake:/.test(r.summary));
    const text3 = textOf(out[2]);
    const ok = !/Aynısını tekrarlama|Do not repeat/.test(textOf(out[1])) && /Tıklandı: gizli kelime/.test(text3) && /Aynısını tekrarlama|Do not repeat/.test(text3) && text3.indexOf('Tıklandı') < text3.indexOf('⚠️')
      && out[3].isError && /Yapılmadı|Not done/.test(textOf(out[3])) && out[5].isError && runs === 3 && sigs.length === 1 && sigs[0].tool === 'desktop_click'
      && rows.length >= 4 && rows.every(r => JSON.stringify(r.args) === '{}' && !/gizli kelime|Gizli Düğme/.test(JSON.stringify(r)));
    return { ok, note: `çalışma ${runs} · sinyal ${sigs.length} · brake satırları ${rows.map(r => r.summary).join(' / ')}` };
  });

  await check('callTool: aracın içinden çağrılan araçlar (handry_do\'nun hızlı yolu) frenlenmez; frenin açık olmadığı süreç (uygulamanın kendisi) hiç frenlenmez', async () => {
    let inner = 0;
    fake('desktop_click', async () => { inner++; return { content: [{ type: 'text', text: 'ok' }], meta: { changed: false, element: { name: 'X' } } }; });
    fake('handry_do', async () => { for (let i = 0; i < 12; i++) await callTool('desktop_click', { target: 'X' }); return { content: [{ type: 'text', text: 'yapıldı' }], meta: {} }; });
    const sigs = [];
    brake.enable({ role: 'worker', onSignal: s => sigs.push(s) });
    const r = await callTool('handry_do', { command: 'sesi kıs' });
    const direct = await callTool('desktop_click', { target: 'X' });
    brake.disable();
    inner = 0;
    const app = [];
    for (let i = 0; i < 15; i++) app.push(await callTool('desktop_click', { target: 'X' }));
    return { ok: !r.isError && /yapıldı/.test(textOf(r)) && !sigs.length && !direct.isError && app.every(x => !x.isError && !/⚠️|⛔/.test(textOf(x))) && inner === 15, note: `iç çağrı ok · uygulama süreci ${inner}` };
  });

  await check('callTool: hata ile biten çağrılar sayılmaz; bekleme zaman aşımı sayılır ve hata metninin sonuna söz eklenir', async () => {
    fake('desktop_click', async () => { throw Object.assign(new Error('Bulunamadı'), { code: 'NOT_FOUND' }); });
    fake('desktop_wait', async () => { throw Object.assign(new Error('Waited 5 s'), { code: 'TIMEOUT' }); });
    const sigs = [];
    const clock = { t: 9_000_000 };
    brake.enable({ role: 'worker', now: () => clock.t, onSignal: s => sigs.push(s) });
    const errs = [];
    for (let i = 0; i < 8; i++) { clock.t += 1000; errs.push(await callTool('desktop_click', { target: 'Y' })); }
    const waits = [];
    for (let i = 0; i < 4; i++) { clock.t += 1000; waits.push(await callTool('desktop_wait', { text: 'zzzz', seconds: 5 })); }
    brake.disable();
    return { ok: errs.every(e => e.isError && textOf(e) === 'Bulunamadı') && !sigs.length && /Waited 5 s/.test(textOf(waits[2])) && /⚠️/.test(textOf(waits[2])) && /⛔/.test(textOf(waits[3])), note: `${textOf(waits[2]).slice(0, 80)}` };
  });

  await check('callTool: okuma sonucu yeni mi — gerçek parmak izi; resim bloğu da hesaba girer', async () => {
    let page = 'A';
    fake('desktop_read', async () => ({ content: [{ type: 'text', text: `sayfa ${page}` }, { type: 'image', data: `img-${page}`, mimeType: 'image/jpeg' }], meta: {} }));
    fake('desktop_click', async () => ({ content: [{ type: 'text', text: 'ok' }], meta: { changed: false, element: { name: 'K' } } }));
    const clock = { t: 20_000_000 };
    brake.enable({ role: 'worker', now: () => clock.t, onSignal: () => {} });
    const c = async () => { clock.t += 500; return callTool('desktop_click', { target: 'K' }); };
    await c(); await c();
    await callTool('desktop_read', {});
    const afterNew = await c();
    await callTool('desktop_read', {});
    const afterSame = await c(); // the 3rd since the new read... counted: 2 (afterNew, afterSame)
    page = 'B';
    await callTool('desktop_read', {});
    const afterChanged = await c();
    brake.disable();
    return { ok: !/⚠️/.test(textOf(afterNew)) && !/⚠️/.test(textOf(afterSame)) && !/⚠️/.test(textOf(afterChanged)), note: '' };
  });

  for (const [name, t] of Object.entries(original)) tool(name).run = t;

  // ---------------------------------------------------------------------------------------------------------------
  // 7. The plumbing

  await check('hands/desktop.js › treeChanged: aynı ağaç false; yeni öğe, giden öğe, değişen değer, yeni metin true', async () => {
    const el = (name, extra = {}) => ({ role: 'AXButton', name, ...extra });
    const tree = (elements, texts = []) => ({ elements, texts });
    const a = tree([el('Kaydet'), el('İptal'), { role: 'AXTextField', name: 'Ad', value: 'x' }], ['Merhaba']);
    const same = tree([el('Kaydet'), el('İptal'), { role: 'AXTextField', name: 'Ad', value: 'x' }], ['Merhaba']);
    const added = tree([...a.elements, el('Tamam')], ['Merhaba']);
    const gone = tree([el('Kaydet')], ['Merhaba']);
    const value = tree([el('Kaydet'), el('İptal'), { role: 'AXTextField', name: 'Ad', value: 'xy' }], ['Merhaba']);
    const text = tree(a.elements, ['Merhaba', 'Yeni satır']);
    return { ok: desktop.treeChanged(a, same) === false && desktop.treeChanged(a, added) && desktop.treeChanged(a, gone) && desktop.treeChanged(a, value) && desktop.treeChanged(a, text), note: '' };
  });

  await check('hands/browser.js › sayfa parmak izi: aynı sayfa aynı, metin / alan değeri / durum değişince başka, büyük canvas ya da video varsa bilinmiyor (null)', async () => {
    const make = ({ title = 'T', body = 'Merhaba dünya', fields = [], big = [] } = {}) => ({
      title,
      body: { innerText: body },
      querySelectorAll: sel => (/canvas/.test(sel) ? big.map(([w, h]) => ({ getBoundingClientRect: () => ({ width: w, height: h }) })) : fields.map(f => ({ value: f.value, checked: f.checked, open: f.open, getAttribute: a => f.attrs?.[a] ?? null })))
    });
    const run = d => { const was = globalThis.document; globalThis.document = d; try { return browserMod.pageSigInFrame(); } finally { if (was === undefined) delete globalThis.document; else globalThis.document = was; } };
    const base = run(make());
    const again = run(make());
    const text = run(make({ body: 'Merhaba dünya!' }));
    const title = run(make({ title: 'U' }));
    const value = run(make({ fields: [{ value: 'a' }] }));
    const value2 = run(make({ fields: [{ value: 'b' }] }));
    const checked = run(make({ fields: [{ value: '', checked: true }] }));
    const unchecked = run(make({ fields: [{ value: '', checked: false }] }));
    const expanded = run(make({ fields: [{ value: '', attrs: { 'aria-expanded': 'true' } }] }));
    const bigCanvas = run(make({ big: [[800, 600]] }));
    const smallCanvas = run(make({ big: [[40, 40]] }));
    return { ok: base === again && base !== text && base !== title && value !== value2 && checked !== unchecked && expanded !== unchecked && bigCanvas === null && smallCanvas === base, note: `${base} ${text}` };
  });

  await check('Tur dosyası ve sinyal dosyası: markTurn / readTurn; watchSignals sadece pilot ve worker sinyalini, bir kez, başlangıçtan sonrakini verir', async () => {
    const t0 = brake.readTurn();
    brake.markTurn(1000);
    const t1 = brake.readTurn();
    await sleep(15);
    brake.markTurn(2000);
    const t2 = brake.readTurn();
    const got = [];
    const since = Date.now();
    const stop = brake.watchSignals({ onSignal: s => got.push(s.id), intervalMs: 15, since });
    const put = sig => { brake.writeSignal(sig); };
    put({ id: 'old', at: since - 5000, role: 'worker', line: 'x' });
    await sleep(60);
    put({ id: 'ext', at: Date.now(), role: 'external', line: 'x' });
    await sleep(60);
    put({ id: 'w1', at: Date.now(), role: 'worker', line: 'x' });
    await sleep(60);
    put({ id: 'w1', at: Date.now(), role: 'worker', line: 'x' }); // the same signal again
    await sleep(60);
    put({ id: 'p1', at: Date.now(), role: 'pilot', line: 'x' });
    await sleep(60);
    stop();
    put({ id: 'late', at: Date.now(), role: 'worker', line: 'x' });
    await sleep(60);
    return { ok: t0 === 0 && t1 !== 0 && t1 !== t2 && got.join() === 'w1,p1', note: `${t0} ${t1} ${t2} · ${got}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // 8. The app side (core/talk.js)

  const fakeSpeaker = () => {
    const sp = { said: [] };
    sp.say = text => { sp.said.push(String(text)); };
    sp.stream = () => { let buf = ''; return { push: d => { buf += d; }, end: () => { if (buf.trim()) sp.said.push(buf.trim()); buf = ''; }, cancel: () => { buf = ''; } }; };
    sp.speaking = () => false; sp.hush = () => false; sp.recent = () => ''; sp.lastSpokeAt = () => 0; sp.on = () => {};
    return sp;
  };
  /** A made-up pilot whose turn lasts until interrupted (or ms). */
  const fakePilot = ({ ms = 400 } = {}) => {
    const p = { interrupts: 0, calls: 0, model: 'claude-sonnet-5-5' };
    let cur = null;
    p.available = () => ({ ok: true }); p.warm = () => true; p.keepWarmWhile = () => {}; p.stop = () => {}; p.add = () => false;
    p.interrupt = async () => { p.interrupts++; cur?.(); };
    p.turn = async (message, { onTool = () => {}, onToolResult = () => {} } = {}) => {
      p.calls++;
      let stopped = false;
      await new Promise(res => { cur = () => { stopped = true; res(); }; onTool({ name: 'desktop_click', args: { target: 'X' } }); onToolResult({ name: 'desktop_click', text: 'ok', isError: false }); setTimeout(res, ms); });
      cur = null;
      return { say: '', ignore: false, work: null, note: '', tools: [], firstMs: 5, firstToolMs: 5, ms, rounds: 1, interrupted: stopped, added: false };
    };
    return p;
  };
  const rig = ({ pilot = null, jobMs = 300 } = {}) => {
    const r = { speaker: fakeSpeaker(), turns: 0, jobs: [], events: [], notices: [] };
    r.talk = createTalk({
      speaker: r.speaker, pilot, pilotActing: () => true, defaultBrain: () => 'claude-code', dialogOpen: () => false,
      brakeTurn: () => { r.turns++; }, notice: line => r.notices.push(line),
      context: async () => ({}), record: () => {}, sideFast: async () => ({ handled: false }), guessFast: async () => null,
      startJob: args => {
        let end;
        const done = new Promise(res => { const t = setTimeout(() => res({ type: 'done', text: 'Bitti.' }), jobMs); end = () => { clearTimeout(t); res({ type: 'done', text: 'Durduruldu.', stopped: true }); }; });
        const j = { args, aborted: 0, halted: 0 };
        r.jobs.push(j);
        return { done, abort: () => { j.aborted++; end(); }, halt: () => { j.halted++; end(); } };
      }
    });
    return r;
  };
  const SIG = role => ({ id: 'b1', at: Date.now(), role, tool: 'desktop_click', what: '"Kaydet" öğesini kullanmak (desktop_click)', n: 6, line: 'Takıldım: "Kaydet" 6 kez denendi, hiçbir şey değişmedi. Durdum.' });

  await check('talk.brake (pilot): çalışan tur yarıda kesilir (interrupt), STOP bayrağı yazılmaz, satır çubuğa ve sese gider; yeni tur işareti her turda bir kez', async () => {
    clearStop();
    const pilot = fakePilot({ ms: 600 });
    const r = rig({ pilot });
    const turn = r.talk.handle({ text: 'Handry bu pencerede şu işi yap lütfen hemen', source: 'voice' }, ev => r.events.push(ev));
    await sleep(60);
    const handled = r.talk.brake(SIG('pilot'));
    const out = await turn;
    const line = r.events.find(e => e.type === 'talk' && e.phase === 'note' && /Takıldım/.test(e.text));
    const none = r.talk.brake(SIG('pilot')); // no turn running any more
    return { ok: handled === true && pilot.interrupts === 1 && !!line && r.speaker.said.some(s => /Takıldım/.test(s)) && !isStopped() && r.turns === 1 && out.kind === 'cancel' && none === false, note: `${out.kind} · ${pilot.interrupts} · ${JSON.stringify(r.speaker.said)} · turn ${r.turns}` };
  });

  await check('talk.brake (çalışan): iş halt ile bitirilir (abort değil: STOP bayrağı yok), bir satır; çalışan işi olmayan pilot sinyali bir şey yapmaz; iş yokken sinyal false', async () => {
    clearStop();
    const pilot = { available: () => ({ ok: true }), warm() {}, keepWarmWhile() {}, stop() {}, add: () => false, interrupt: async () => {}, turn: async () => ({ say: '', ignore: false, work: { kind: 'WORK', task: 'uzun bir iş', answer: false }, note: '', tools: [], firstMs: 5, ms: 5, rounds: 1, interrupted: false, added: false }) };
    const r = rig({ pilot, jobMs: 600 });
    const first = r.talk.handle({ text: 'Handry şu tabloyu doldur lütfen', source: 'voice' }, ev => r.events.push(ev));
    await sleep(120);
    const wrongRole = r.talk.brake(SIG('pilot'));
    const handled = r.talk.brake(SIG('worker'));
    await first;
    const line = r.events.find(e => e.type === 'talk' && e.phase === 'note' && /Takıldım/.test(e.text));
    const j = r.jobs[0];
    const idle = r.talk.brake(SIG('worker'));
    // a run that isn't the talk's own: abortActive ends it, the line goes to the bar notice
    let aborted = 0;
    const other = r.talk.brake(SIG('worker'), { abortActive: () => { aborted++; return true; } });
    const ok = wrongRole === false && handled === true && j.halted === 1 && j.aborted === 0 && !!line && r.speaker.said.some(x => /Takıldım/.test(x)) && !isStopped()
      && idle === false && other === true && aborted === 1 && r.notices.some(n => /Takıldım/.test(n));
    return { ok, note: `halt ${j?.halted} abort ${j?.aborted} · yanlış rol ${wrongRole} · boşta ${idle} · başka koşu ${other}/${aborted} · ${r.notices.length}` };
  });
} finally {
  // (the made-up tools are put back by the check that used them; nothing else is left running)
  brake.disable();
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
