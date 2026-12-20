// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Showing instead of saying (core/act.js): the talker's ACT lines `show "ad"` (a circle on it) and
// `note "yazı" at "ad"` / `note "yazı"` (a text box beside it / under the notch) go to screen_draw, never to a
// click tool. With stand-ins only (a made-up talker, made-up tools, a made-up screen block; throwaway Handry home):
// nothing on the Mac is touched, nothing is drawn on the real screen, no model is asked.
//   - the grammar: the two verbs, their bad forms, the three-line limit;
//   - the tool calls: screen_draw with the right arguments (desktop in a Mac app, browser in Handry's Chrome);
//   - risky words: `show "Sil"` is fine, `click "Sil"` is still refused;
//   - the whole talk: an ACT reply with show → screen_draw, no worker;
//   - the reply parser: a DO line after spoken text is not read aloud; the prompt names show / note.
// Usage: node tests/show-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-show-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'on';
delete process.env.JEVIS_ACT;

const { parseActs, runActs, actJob, describeAct } = await import('../core/act.js');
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

/** Stand-in tools: every call is written down; fail: tool → error text. */
function fakeTools({ fail = {} } = {}) {
  const t = { calls: [] };
  t.callTool = async (name, args) => {
    t.calls.push({ name, args });
    await sleep(3);
    if (fail[name]) return { content: [{ type: 'text', text: fail[name] }], isError: true };
    return { content: [{ type: 'text', text: `${name} tamam` }] };
  };
  return t;
}
const CLICKS = /^(?:desktop_click|desktop_click_at|browser_click|desktop_type|browser_type|desktop_key)$/;

const BLOCK = `Finder — "Gezi"
[row] Kategorize edilmemiş
[button] Sil
[button] Paylaş
[text] Toplam 12 öğe`;

function rig({ replies = [], tools = fakeTools() } = {}) {
  const model = { calls: [], replies: [...replies] };
  const transport = async (message, { onDelta }) => {
    model.calls.push(message);
    const reply = model.replies.shift() ?? 'IGNORE';
    await sleep(20);
    for (let i = 0; i < reply.length; i += 6) { onDelta(reply.slice(i, i + 6)); await sleep(1); }
    return { firstMs: 20, ms: 30 };
  };
  const r = { model, tools, jobs: [], acts: [], workers: [] };
  r.talk = createTalk({
    talker: createTalker({ transport }),
    speaker: null,
    startJob: args => { r.jobs.push(args); return { done: Promise.resolve({ type: 'done', text: 'beyin yaptı', brain: 'test' }), abort() {} }; },
    startActs: args => {
      r.acts.push(args);
      const done = actJob({
        actions: args.actions, text: args.text, callTool: tools.callTool, inChrome: async () => false, onEvent: args.onEvent,
        worker: async w => { r.workers.push(w); return { type: 'done', text: 'beyin kalanı yaptı', brain: 'test' }; }
      });
      return { done, abort() {} };
    },
    context: async ({ full } = {}) => ({ screen: 'Finder — "Gezi"', ...(full ? { screenFull: BLOCK, screenAgeMs: 700 } : {}) }),
    record: () => {}
  });
  return r;
}

try {
  await check('Dilbilgisi: show ve note (hedefli / hedefsiz) okunuyor', async () => {
    const a = parseActs('show "Kategorize edilmemiş"\nnote "Silinen dosyalar burada" at "Çöp Sepeti"\nnote “Bu bir arama kutusu.”');
    const ok = a?.length === 3
      && a[0].op === 'show' && a[0].target === 'Kategorize edilmemiş'
      && a[1].op === 'note' && a[1].text === 'Silinen dosyalar burada' && a[1].target === 'Çöp Sepeti'
      && a[2].op === 'note' && a[2].text === 'Bu bir arama kutusu.' && !a[2].target
      && /gösterildi/.test(describeAct(a[0])) && /yanına not/.test(describeAct(a[1]));
    return { ok, note: JSON.stringify(a) };
  });

  await check('Dilbilgisi: bozuk show / note satırları null; dörtten fazla satır null', async () => {
    const bad = {
      showTirnaksiz: 'show Kaydet', showBos: 'show ""', showFazla: 'show "Kaydet" lütfen', noteBos: 'note ""', noteHedefBos: 'note "x" at ""',
      noteYaziBos: 'note "" at "Kaydet"', noteTirnaksiz: 'note merhaba', noteAtTirnaksiz: 'note "x" at Kaydet', noteUzun: `note "${'a'.repeat(401)}"`,
      dort: 'show "A"\nshow "B"\nnote "c"\nshow "D"', karisik: 'show "A"\nclick "B"\nnote "c" at "D"\nscroll down'
    };
    const out = Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, parseActs(v)]));
    const three = parseActs('show "A"\nclick "B"\nnote "c" at "D"');
    return { ok: Object.values(out).every(v => v === null) && three?.length === 3, note: Object.entries(out).filter(([, v]) => v !== null).map(([k]) => k).join(', ') || 'hepsi null' };
  });

  await check('Riskli kelime: show "Sil" / note … at "Paylaş" olur; click "Sil", menu "Düzen > Sil" yine reddedilir', async () => {
    const shows = [parseActs('show "Sil"'), parseActs('show "Gönder"'), parseActs('note "Dosyayı Çöp\'e atar" at "Sil"'), parseActs('note "Paylaş: başkasına yollar" at "Paylaş"')];
    const clicks = [parseActs('click "Sil"'), parseActs('click "Gönder"'), parseActs('menu "Düzen > Sil"'), parseActs('show "Sil"\nclick "Sil"')];
    return { ok: shows.every(a => a?.length === 1) && clicks.every(a => a === null), note: `${shows.map(a => a?.[0]?.op).join(',')} · ${clicks.map(a => String(a)).join(',')}` };
  });

  await check('Araç: show → screen_draw daire (desktop), note → screen_draw note + text; tıklama aracı yok', async () => {
    const t = fakeTools();
    const out = await runActs(parseActs('show "Sil"\nnote "12 öğe var" at "Toplam 12 öğe"\nnote "Burası Gezi klasörü."'), { callTool: t.callTool });
    const [c1, c2, c3] = t.calls;
    const ok = out.ok && t.calls.length === 3 && t.calls.every(c => c.name === 'screen_draw') && !t.calls.some(c => CLICKS.test(c.name))
      && JSON.stringify(c1.args) === JSON.stringify({ shape: 'circle', desktop: 'Sil' })
      && JSON.stringify(c2.args) === JSON.stringify({ shape: 'note', text: '12 öğe var', desktop: 'Toplam 12 öğe' })
      && JSON.stringify(c3.args) === JSON.stringify({ shape: 'note', text: 'Burası Gezi klasörü.' })
      && /Yapıldı: "Sil" gösterildi/.test(out.text);
    return { ok, note: `${JSON.stringify(t.calls)} → ${out.text}` };
  });

  await check('Araç: Handry\'nin Chrome\'u öndeyse hedef browser ile', async () => {
    const t = fakeTools();
    const out = await runActs(parseActs('show "Yorum ekle"\nnote "Yorumu buraya yazarsın" at "Yorum"'), { callTool: t.callTool, inChrome: async () => true });
    const ok = out.ok && JSON.stringify(t.calls.map(c => c.args)) === JSON.stringify([{ shape: 'circle', browser: 'Yorum ekle' }, { shape: 'note', text: 'Yorumu buraya yazarsın', browser: 'Yorum' }]);
    return { ok, note: JSON.stringify(t.calls) };
  });

  await check('Bulunamayan hedef: çalışana not ("show" satırıyla), tıklama yok', async () => {
    const t = fakeTools({ fail: { screen_draw: '"Yok" bulunamadı.' } });
    let note = '';
    const d = await actJob({ actions: parseActs('show "Yok"'), text: 'yok nerede', callTool: t.callTool, worker: async w => { note = w.note; return { type: 'done', text: 'beyin' }; } });
    return { ok: d.actHandOff && /show "Yok"/.test(note) && !t.calls.some(c => CLICKS.test(c.name)), note: note.slice(0, 200) };
  });

  await check('Konuşma: "görüyor musun" + ACT show → screen_draw, çalışan yok, söz yok', async () => {
    const r = rig({ replies: ['ACT: göster\nshow "Kategorize edilmemiş"'] });
    const events = [];
    const done = await r.talk.handle({ text: 'solda kategorize edilmemişler var görüyor musun', source: 'bar' }, ev => events.push(ev));
    await sleep(30);
    const names = r.tools.calls.map(c => `${c.name}:${c.args.shape}:${c.args.desktop}`).join();
    return { ok: done.kind === 'act' && r.jobs.length === 0 && r.workers.length === 0 && names === 'screen_draw:circle:Kategorize edilmemiş', note: `${done.kind} · ${names} · işler ${r.jobs.length}` };
  });

  await check('Ayrıştırıcı: söylenen sözden sonraki DO satırı okunmaz (doAfter); istemde show / note', async () => {
    const spoken = [];
    const p = replyParser({ onSpeech: d => spoken.push(d) });
    for (const piece of ['SAY: Tamam, ', 'sıra sende.\nD', 'O: sağ tuşuna bas']) p.feed(piece);
    const r = p.end();
    const prompt = talkerPrompt();
    const ok = r.kind === 'SAY' && r.say === 'Tamam, sıra sende.' && !/DO|sağ tuşuna/.test(spoken.join('')) && r.doAfter === 'sağ tuşuna bas'
      && /show "<name>"/.test(prompt) && /note "<short answer>" at "<name>"/.test(prompt) && /never put a DO line after spoken text/.test(prompt);
    return { ok, note: `${JSON.stringify(spoken.join(''))} · ${JSON.stringify(r.say)} · ${r.doAfter}` };
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
