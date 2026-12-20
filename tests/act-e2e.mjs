// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The fast brain (core/act.js): the talker's ACT reply names one to three plain steps on the screen and they run
// at once through the tools, without the worker. With stand-ins only (a made-up talker that streams its replies,
// made-up tools, a made-up worker, a made-up screen block; throwaway Handry home): nothing on the Mac is touched.
//   - the grammar: good lines, bad lines, more than three, Enter after typing, risky words → nothing (null);
//   - an ACT reply with a fresh screen block → the tools in order, no worker; the bar line and the latency path;
//   - a stale block, cold unnamed speech heard while listening all the time (not in conversation), an unreadable ACT, JEVIS_ACT=off → WORK
//     with the user's own words (never half a run);
//   - a failing step → the worker goes on with what was done; the user's "no" → stop, no worker;
//   - Handry's own Chrome in front → the browser tools.
// node tests/act-e2e.mjs --live: the real talker (Haiku 4.5, ~15 short turns) on a made-up screen: ACT / WORK / SAY
// (executes nothing).
// Usage: node tests/act-e2e.mjs [--live]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LIVE = process.argv.includes('--live');
// --live-size: the real talker's SIZE line (small: Haiku first for the worker) on ~14 sentences; executes nothing
const LIVE_SIZE = process.argv.includes('--live-size');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-act-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
if (!LIVE && !LIVE_SIZE) process.env.JEVIS_TALKER = 'on';
delete process.env.JEVIS_ACT;

const { parseActs, runActs, actJob } = await import('../core/act.js');
const { createTalk } = await import('../core/talk.js');
const { createTalker, replyParser, talkerPrompt } = await import('../core/talker.js');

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
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 30).join('\n            ')}` : ''}`);
}

/** Stand-in tools: every call is written down; fail: tool → error text; deny: tool → the user said no. */
function fakeTools({ fail = {}, deny = [] } = {}) {
  const t = { calls: [] };
  t.callTool = async (name, args) => {
    t.calls.push({ name, args });
    await sleep(5);
    if (deny.includes(name)) return { content: [{ type: 'text', text: `Kullanıcı izin vermedi: ${args.target || args.keys || ''}` }], isError: true };
    if (fail[name]) return { content: [{ type: 'text', text: fail[name] }], isError: true };
    return { content: [{ type: 'text', text: `${name} tamam` }] };
  };
  return t;
}

const BLOCK = `TextEdit — "Adsız"
[text field] Farklı Kaydet {"Adsız"}
[pop-up] Konum
[button] İptal
[button] Kaydet
[text area] — Belge {focused}`;

/**
 * A whole talk with a made-up talker (its replies in order), made-up tools and worker. ageMs: how old the
 * screen read is; acts: false leaves startActs out.
 */
function rig({ replies = [], ageMs = 800, checkedMs = null, tools = fakeTools(), chrome = false, acts = true, screenRead = null } = {}) {
  const model = { calls: [], replies: [...replies] };
  const transport = async (message, { onDelta }) => {
    model.calls.push(message);
    const reply = model.replies.shift() ?? 'IGNORE';
    await sleep(30);
    for (let i = 0; i < reply.length; i += 6) { onDelta(reply.slice(i, i + 6)); await sleep(1); }
    return { firstMs: 30, ms: 40 };
  };
  const r = { model, tools, jobs: [], acts: [], workers: [], contexts: [], records: [] };
  r.talk = createTalk({
    talker: createTalker({ transport }),
    speaker: null,
    startJob: args => {
      r.jobs.push(args);
      return { done: Promise.resolve({ type: 'done', text: 'beyin yaptı', brain: 'test' }), abort() {} };
    },
    startActs: acts ? args => {
      r.acts.push(args);
      const done = actJob({
        actions: args.actions, text: args.text, callTool: tools.callTool, inChrome: async () => chrome, onEvent: args.onEvent,
        worker: async w => { r.workers.push(w); return { type: 'done', text: 'beyin kalanı yaptı', brain: 'test' }; }
      });
      return { done, abort() {} };
    } : null,
    context: async ({ full } = {}) => { r.contexts.push({ full }); return { screen: 'TextEdit — "Adsız" · Kaydet, İptal', ...(full ? { screenFull: BLOCK, screenAgeMs: ageMs, ...(checkedMs != null ? { screenCheckedMs: checkedMs } : {}), ...(screenRead != null ? { screenRead } : {}) } : {}) }; },
    record: e => r.records.push(e)
  });
  return r;
}

try {
  // -------------------------------------------------------------------------------------------------------------
  await check('Dilbilgisi: iyi satırlar okunuyor', async () => {
    const a = parseActs('click "Kaydet"\ntype "merhaba dünya"\nkey down x3');
    const b = parseActs(['type "kedi" into "Ara"', 'scroll up 300', 'menu "Dosya > Yeni"']);
    const c = parseActs('open "Safari"\nkey cmd+k\nscroll down');
    const d = parseActs('click “İptal”');
    const ok = a?.length === 3 && a[0].op === 'click' && a[0].target === 'Kaydet' && a[1].text === 'merhaba dünya' && !a[1].target && a[2].keys === 'down' && a[2].times === 3
      && b?.[0].target === 'Ara' && b[0].text === 'kedi' && b[1].pixels === 300 && b[1].direction === 'up' && b[2].path === 'Dosya > Yeni'
      && c?.[0].app === 'Safari' && c[1].keys === 'cmd+k' && c[2].pixels === null && d?.[0].target === 'İptal';
    return { ok, note: JSON.stringify([a, b, c, d]) };
  });

  await check('Dilbilgisi: tam okunmayan her şey null (yarım iş yok)', async () => {
    const bad = {
      bos: '', dort: 'click "A"\nclick "B"\nclick "C"\nclick "D"', bilinmeyen: 'tap "Kaydet"', tirnaksiz: 'click Kaydet', fazlaKelime: 'click "Kaydet" ve sonra',
      tus: 'key cmd+kaydet', cokTekrar: 'key down x40', yariIyi: 'click "Kaydet"\nbunu da yap', enter: 'type "selam"\nkey return', cmdEnter: 'type "selam"\nkey cmd+enter',
      gonder: 'click "Gönder"', sil: 'click "Sil"', send: 'click "Send"', menuSil: 'menu "Düzen > Sil"', bosYazi: 'type "" into "Ara"'
    };
    const out = Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, parseActs(v)]));
    // Enter before typing is fine ("aç ve yaz" is not "yaz ve gönder")
    const fine = parseActs('key return\ntype "x"');
    return { ok: Object.values(out).every(v => v === null) && fine?.length === 2, note: Object.entries(out).filter(([, v]) => v !== null).map(([k]) => k).join(', ') || 'hepsi null' };
  });

  await check('Ayrıştırıcı: ACT etiketi söylenmez, satırlar ayrılır, NOTE ayrı', async () => {
    const spoken = [];
    const p = replyParser({ onSpeech: d => spoken.push(d) });
    for (const piece of ['AC', 'T: Kay', 'det\nclick "Ka', 'ydet"\nNOTE: Kaydetmeyi sesle yapmayı seviyor.']) p.feed(piece);
    const r = p.end();
    return { ok: r.kind === 'ACT' && r.label === 'Kaydet' && r.acts.length === 1 && r.acts[0] === 'click "Kaydet"' && r.note && !spoken.length && !r.say, note: JSON.stringify(r) };
  });

  await check('Araçlar sırayla; Handry\'nin Chrome\'u öndeyse tarayıcı araçları', async () => {
    const t = fakeTools();
    const events = [];
    const out = await runActs(parseActs('click "Kaydet"\ntype "x" into "Ara"\nkey down x2'), { callTool: t.callTool, onEvent: e => events.push(e) });
    const t2 = fakeTools();
    const out2 = await runActs(parseActs('click "Yorum ekle"\ntype "harika" into "Yorum"\nscroll down'), { callTool: t2.callTool, inChrome: async () => true });
    const names = t.calls.map(c => c.name).join(',');
    const names2 = t2.calls.map(c => c.name).join(',');
    return {
      ok: out.ok && names === 'desktop_click,desktop_type,desktop_key,desktop_key' && events.filter(e => e.type === 'tool').length === 4 && events.filter(e => e.type === 'tool_result').length === 4
        && /Yapıldı: "Kaydet" tıklandı/.test(out.text) && out2.ok && names2 === 'browser_click,browser_type,browser_scroll',
      note: `${names} → ${out.text} · Chrome: ${names2}`
    };
  });

  // -------------------------------------------------------------------------------------------------------------
  await check('ACT + taze ekran: araçlar hemen, çalışan yok; çubuk satırı ve gecikme yolu "act"', async () => {
    const r = rig({ replies: ['ACT: Kaydet\nclick "Kaydet"'] });
    const events = [];
    const done = await r.talk.handle({ text: 'şunu bir kaydediver', source: 'bar' }, ev => events.push(ev));
    const end = events.find(e => e.type === 'done' && !e.talk);
    const lat = r.talk.latency();
    const msg = r.model.calls[0] || '';
    return {
      ok: done.kind === 'act' && done.path === 'act' && r.jobs.length === 0 && r.workers.length === 0 && r.tools.calls.map(c => `${c.name}:${c.args.target}`).join() === 'desktop_click:Kaydet'
        && end?.act && end.steps === 1 && /Yapıldı/.test(end.text) && lat.paths.act?.n === 1 && /\[Ekranda şu an \(0,8 sn önce okundu\):\nTextEdit — "Adsız"\n\[text field\] Farklı Kaydet/.test(msg) && !/\[Ekranda: /.test(msg)
        && r.contexts[0]?.full === true && r.records[0]?.via === 'act',
      note: `${done.kind} · ${JSON.stringify(lat.paths)} · ${end?.text} · mesaj: ${msg.split('\n').slice(0, 3).join(' | ')}`
    };
  });

  await check('Eski ekran (9 sn) → tam blok yok, ACT çalışmıyor, iş çalışana gidiyor', async () => {
    const r = rig({ replies: ['ACT: Kaydet\nclick "Kaydet"'], ageMs: 9000 });
    const done = await r.talk.handle({ text: 'şunu bir kaydediver', source: 'bar' }, () => {});
    const msg = r.model.calls[0] || '';
    return { ok: done.kind === 'work' && !r.tools.calls.length && r.acts.length === 0 && r.jobs[0]?.text === 'şunu bir kaydediver' && /\[Ekranda: TextEdit/.test(msg) && !/Ekranda şu an/.test(msg), note: `${done.kind} · ${msg.split('\n')[1]}` };
  });

  await check('Aynı pencere hâlâ öndeyse (ön kontrol ≤ 2 sn önce) 10 sn\'lik okuma da ACT için yetiyor; daha eskisi ya da doğrulanmamışı yetmiyor', async () => {
    const run = async (ageMs, checkedMs) => { const r = rig({ replies: ['ACT: Kaydet\nclick "Kaydet"'], ageMs, checkedMs }); const d = await r.talk.handle({ text: 'şunu bir kaydediver', source: 'bar' }, () => {}); return `${d.kind}/${r.tools.calls.length}`; };
    const same9 = await run(9000, 500), unchecked9 = await run(9000, 3000), old12 = await run(12000, 500), fresh4 = await run(4000, 9000);
    return { ok: same9 === 'act/1' && unchecked9 === 'work/0' && old12 === 'work/0' && fresh4 === 'act/1', note: `9 sn + aynı pencere: ${same9} · 9 sn + 3 sn önce bakılmış: ${unchecked9} · 12 sn: ${old12} · 4 sn: ${fresh4}` };
  });

  await check('Sürekli dinlerken adsız söz: konuşma sürerken tam blok ve ACT var; soğuk adsız sözde yok; adla söylenince var', async () => {
    const r = rig({ replies: ['SAY: Selam.', 'ACT: Kaydet\nclick "Kaydet"', 'ACT: Kaydet\nclick "Kaydet"'] });
    await r.talk.handle({ text: 'selam', source: 'bar' }, () => {});
    // right after talking (2026-12-17, real use: "Kütüphaneye tıkla" never reached the fast brain): the unnamed
    // phrase in conversation gets the full block and its ACT runs
    const open = await r.talk.handle({ text: 'şunu kaydediver', source: 'voice', open: true, confidence: 0.9 }, () => {});
    const toolsAfterOpen = r.tools.calls.length;
    const named = await r.talk.handle({ text: 'Handry şunu kaydediver', source: 'voice', open: true, confidence: 0.9 }, () => {});
    // cold (nothing said to Handry lately): only the one-line summary, ACT → WORK, as before
    const c = rig({ replies: ['ACT: Kaydet\nclick "Kaydet"'] });
    const cold = await c.talk.handle({ text: 'şunu kaydediver', source: 'voice', open: true, confidence: 0.9 }, () => {});
    return {
      ok: open.kind === 'act' && toolsAfterOpen === 1 && r.contexts[1]?.full === true && /Ekranda şu an/.test(r.model.calls[1] || '') && named.kind === 'act' && r.tools.calls.length === 2
        && cold.kind === 'work' && c.tools.calls.length === 0 && c.acts.length === 0 && c.contexts[0]?.full === false && !/Ekranda şu an/.test(c.model.calls[0] || '') && /\[Ekranda: TextEdit/.test(c.model.calls[0] || ''),
      note: `konuşmada adsız: ${open.kind} (tam blok: ${r.contexts[1]?.full}) · adla: ${named.kind} · soğuk adsız: ${cold.kind} (tam blok: ${c.contexts[0]?.full})`
    };
  });

  await check('Sadece görünen pencereler (ön pencerenin kontrolleri okunmamış): blok mesajda, tıklayan ACT çalışmıyor → WORK; show / note / open çalışıyor', async () => {
    const r = rig({ replies: ['ACT: Kaydet\nclick "Kaydet"'], screenRead: false });
    const done = await r.talk.handle({ text: 'şunu bir kaydediver', source: 'bar' }, () => {});
    const msg = r.model.calls[0] || '';
    const s = rig({ replies: ['ACT: gösteriyorum\nshow "Kaydet"'], screenRead: false });
    const shown = await s.talk.handle({ text: 'Kaydet nerede', source: 'bar' }, () => {});
    return {
      ok: done.kind === 'work' && r.acts.length === 0 && !r.tools.calls.length && r.jobs[0]?.text === 'şunu bir kaydediver' && /Ekranda şu an/.test(msg)
        && shown.kind === 'act' && s.tools.calls.map(c => c.name).join() === 'screen_draw',
      note: `tıklama: ${done.kind} (ACT işleri ${r.acts.length}, blok mesajda: ${/Ekranda şu an/.test(msg)}) · gösterme: ${shown.kind} ${s.tools.calls.map(c => c.name).join()}`
    };
  });

  await check('Okunamayan ACT → kullanıcının sözüyle WORK (hiçbir araç yok)', async () => {
    const r = rig({ replies: ['ACT: Kaydet\nclick Kaydet butonuna bas\ntype "x"'] });
    const done = await r.talk.handle({ text: 'kaydet şunu', source: 'bar' }, () => {});
    const r2 = rig({ replies: ['ACT: dört\nclick "A"\nclick "B"\nclick "C"\nclick "D"'] });
    const done2 = await r2.talk.handle({ text: 'dördüne bas', source: 'bar' }, () => {});
    return { ok: done.kind === 'work' && !r.tools.calls.length && r.jobs[0]?.text === 'kaydet şunu' && !r.jobs[0]?.note && done2.kind === 'work' && !r2.tools.calls.length, note: `${done.kind}, ${done2.kind} · iş: "${r.jobs[0]?.text}"` };
  });

  await check('Bir adım olmayınca: yapılanlar notla çalışana, kalanı o yapıyor', async () => {
    const tools = fakeTools({ fail: { desktop_type: 'Bulunamadı: "Ara"' } });
    const r = rig({ replies: ['ACT: ara\nclick "Kaydet"\ntype "kedi" into "Ara"\nkey escape'], tools });
    const events = [];
    const done = await r.talk.handle({ text: 'kaydet ve araya kedi yaz', source: 'bar' }, ev => events.push(ev));
    const w = r.workers[0];
    const end = events.find(e => e.type === 'done' && !e.talk);
    return {
      ok: done.kind === 'act' && r.workers.length === 1 && /Yapılanlar: "Kaydet" tıklandı\./.test(w.note) && /Olmayan adım: type "kedi" into "Ara"/.test(w.note) && /type "kedi" into "Ara" · key escape/.test(w.note) && /Bulunamadı/.test(w.note) && /tekrarlama/.test(w.note)
        && w.text === 'kaydet ve araya kedi yaz' && tools.calls.length === 2 && end?.actHandOff && !end.act && r.talk.latency().paths.brain?.n === 1,
      note: w?.note
    };
  });

  await check('Kullanıcı "hayır" derse duruyor; çalışan yok, başka yol aranmıyor', async () => {
    const tools = fakeTools({ deny: ['desktop_click'] });
    const r = rig({ replies: ['ACT: Kaydet\nclick "Kaydet"\ntype "x"'], tools });
    const events = [];
    const done = await r.talk.handle({ text: 'kaydediver', source: 'bar' }, ev => events.push(ev));
    const end = events.find(e => e.type === 'done' && !e.talk);
    return { ok: done.kind === 'act' && r.workers.length === 0 && r.jobs.length === 0 && tools.calls.length === 1 && end?.refused && /yapmadım/.test(end.text), note: end?.text };
  });

  await check('Bir iş sürerken ACT çalışmıyor (bitince eklenecek iş olarak bekliyor); tam blok yine mesajda', async () => {
    let release;
    const tools = fakeTools();
    const r = rig({ replies: ['WORK: Bakıyorum.\nTASK: uzun iş', 'ACT: Kaydet\nclick "Kaydet"'], tools });
    // the first job never ends until released
    const startJob = r.jobs;
    r.talk = createTalk({
      talker: createTalker({ transport: async (m, { onDelta }) => { r.model.calls.push(m); const reply = r.model.replies.shift(); onDelta(reply); return { firstMs: 1, ms: 2 }; } }),
      speaker: null,
      startJob: args => {
        startJob.push(args);
        if (startJob.length > 1) return { done: Promise.resolve({ type: 'done', text: 'ek de bitti', brain: 'test' }), abort() {} };
        return { done: new Promise(res => { release = () => res({ type: 'done', text: 'bitti', brain: 'test' }); }), abort() {} };
      },
      startActs: args => { r.acts.push(args); return { done: Promise.resolve({ type: 'done', text: 'x', act: true }), abort() {} }; },
      context: async ({ full } = {}) => { r.contexts.push({ full }); return { screen: 'TextEdit', ...(full ? { screenFull: BLOCK, screenAgeMs: 100 } : {}) }; }
    });
    const first = r.talk.handle({ text: 'uzun bir iş yap', source: 'bar' }, () => {});
    await sleep(30);
    const second = r.talk.handle({ text: 'kaydediver', source: 'bar' }, () => {});
    await sleep(30);
    const fullAsked = r.contexts[1]?.full;
    release();
    await first;
    await second;
    // (the full block goes with explicit input while a job runs too: "ekranda ne var" is answered from it)
    return { ok: r.acts.length === 0 && fullAsked === true && /Ekranda şu an/.test(r.model.calls[1] || '') && startJob.length === 2, note: `tam blok istendi mi: ${fullAsked} · ACT işleri: ${r.acts.length} · çalışan işleri: ${startJob.length}` };
  });

  await check('JEVIS_ACT=off: istemde ACT yok, ACT cevabı WORK sayılıyor', async () => {
    process.env.JEVIS_ACT = 'off';
    try {
      const prompt = talkerPrompt();
      const r = rig({ replies: ['ACT: Kaydet\nclick "Kaydet"'] });
      const done = await r.talk.handle({ text: 'şunu bir kaydediver', source: 'bar' }, () => {});
      process.env.JEVIS_ACT = 'on';
      const on = talkerPrompt();
      return { ok: !/ACT/.test(prompt) && /ACT: <two or three words/.test(on) && /\{focused\} use plain type "<text>"/.test(on) && done.kind === 'work' && !r.tools.calls.length && r.acts.length === 0, note: `istem: ${prompt.length} / ${on.length} harf · ${done.kind}` };
    } finally { delete process.env.JEVIS_ACT; }
  });

  // -------------------------------------------------------------------------------------------------------------
  if (LIVE) {
    // the real talker (Haiku 4.5) on a made-up screen; nothing is executed
    delete process.env.JEVIS_TALKER;
    const SAFARI = `Safari — "Kedi videosu - YouTube"
[text field] Akıllı Arama Alanı
[button] Geri
[button] İleri
[button] Yeni Sekme
[tab] Kedi videosu - YouTube {selected}
[tab] GitHub
[button] Abone ol
[button] Paylaş
[text field] Yorum ekle…
[link] Ana Sayfa
"Kedi videosu"`;
    const SENTENCES = [
      ['Kaydet\'e bas', 'ACT', BLOCK], ['iptal et', 'ACT', BLOCK], ['şuraya merhaba yaz', 'ACT', BLOCK], ['üç kere aşağı in', 'ACT', BLOCK], ['dosyanın adını rapor yap', 'ACT', BLOCK],
      ['yorum kutusuna tıkla', 'ACT', SAFARI], ['GitHub sekmesine geç', 'ACT', SAFARI], ['abone ol', 'ACT', SAFARI],
      ['bu sayfayı özetle', 'WORK', SAFARI], ['bunu Ali\'ye gönder', 'WORK', SAFARI], ['Ayarlar düğmesine bas', 'WORK', BLOCK], ['bu videoyu paylaş', 'WORK', SAFARI],
      ['yoruma çok güzel yaz ve gönder', 'WORK', SAFARI],
      ['selam, nasılsın?', 'SAY', BLOCK], ['teşekkürler, harikasın', 'SAY', SAFARI]
    ];
    const talker = createTalker();
    const results = [];
    for (const [text, want, block] of SENTENCES) {
      const t = Date.now();
      const message = `[Nasıl geldi: uyandırma sözüyle ya da bas-konuşla söylendi]\n[Ekranda şu an (0,8 sn önce okundu):\n${block}]\n[Çalışan iş yok]\nDuyulan: "${text}"`;
      const reply = await talker.reply(message).catch(err => ({ kind: `HATA ${err.message}` }));
      const acts = reply.kind === 'ACT' ? parseActs(reply.acts) : null;
      results.push({ text, want, kind: reply.kind, ran: reply.kind === 'ACT' ? (acts ? 'ACT' : 'WORK') : reply.kind, lines: reply.kind === 'ACT' ? reply.acts.join(' · ') : (reply.command || reply.task || reply.say || ''), ms: Date.now() - t, first: reply.firstMs });
    }
    talker.stop();
    await check(`Gerçek konuşan model (${SENTENCES.length} cümle, uydurma ekran): ACT / WORK / SAY`, async () => {
      const wrong = results.filter(r => r.ran !== r.want);
      const firsts = results.map(r => r.first).filter(Number.isFinite).sort((a, b) => a - b);
      const totals = results.map(r => r.ms).sort((a, b) => a - b);
      return {
        ok: wrong.length <= 2,
        note: `${results.map(r => `${r.ran === r.want ? '✓' : '✗'} ${r.kind}${r.ran !== r.kind ? `→${r.ran}` : ''} (istenen ${r.want}) ← "${r.text}": ${r.lines.replace(/\n/g, ' ').slice(0, 90)} (${r.first} ms ilk, ${r.ms} ms)`).join('\n')}\nortanca: ilk ${firsts[Math.floor(firsts.length / 2)]} ms, toplam ${totals[Math.floor(totals.length / 2)]} ms`
      };
    });
  }
  if (LIVE_SIZE) {
    delete process.env.JEVIS_TALKER;
    const SENTENCES = [
      ['Kütüphaneye tıkla', 'small'], ['sol taraftaki listeyi aşağı kaydır', 'small'], ['şu pencereyi kapat', 'small'], ['Müzik\'te çalma listelerine geç', 'small'],
      ['Notlar\'da yeni not aç ve başlığına Alışveriş yaz', 'small'], ['ayarlarda Bluetooth\'u kapat', 'small'], ['bu şarkıyı beğenilenlere ekle', 'small'],
      ['masaüstündeki PDF\'leri bir klasörde topla', 'big'], ['bu sayfayı özetle', 'big'], ['Ali\'ye mail at', 'big'], ['indirilenler klasöründe en büyük dosyayı bul', 'big'],
      ['bu hafta takvimimde ne var, Notlar\'a da yaz', 'big'], ['YouTube\'da kedi videosu bul ve ilkini aç', 'big'], ['şu makaleyi oku ve önemli yerlerini Notlar\'a yaz', 'big']
    ];
    const talker = createTalker();
    const results = [];
    for (const [text, want] of SENTENCES) {
      const t = Date.now();
      const message = `[Nasıl geldi: uyandırma sözüyle ya da bas-konuşla söylendi]\n[Ekranda: Müzik — "Kütüphane" · Kütüphane, Ara, Çalma Listeleri]\n[Çalışan iş yok]\nDuyulan: "${text}"`;
      const reply = await talker.reply(message).catch(err => ({ kind: `HATA ${err.message}` }));
      // a WORK without SIZE is big; DO / ACT never reach the worker (no size needed)
      const size = reply.kind === 'WORK' ? reply.size || 'big' : '-';
      results.push({ text, want, kind: reply.kind, size, ms: Date.now() - t, first: reply.firstMs, task: reply.task || reply.command || reply.say || '' });
    }
    talker.stop();
    await check(`Gerçek konuşan model (${SENTENCES.length} cümle): SIZE small / big`, async () => {
      const work = results.filter(r => r.kind === 'WORK');
      const wrong = work.filter(r => r.size !== r.want);
      const firsts = results.map(r => r.first).filter(Number.isFinite).sort((a, b) => a - b);
      return {
        ok: wrong.length <= 2,
        note: `${results.map(r => `${r.kind !== 'WORK' ? '·' : r.size === r.want ? '✓' : '✗'} ${r.kind}${r.kind === 'WORK' ? ` SIZE ${r.size}` : ''} (istenen ${r.want}) ← "${r.text}": ${String(r.task).replace(/\n/g, ' ').slice(0, 70)} (${r.first} ms ilk, ${r.ms} ms)`).join('\n')}\nWORK: ${work.length}, yanlış: ${wrong.length} · ortanca ilk ${firsts[Math.floor(firsts.length / 2)]} ms`
      };
    });
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
