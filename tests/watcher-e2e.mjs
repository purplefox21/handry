// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The watcher (S16-C, "izle, olunca yap"; core/watcher.js). Stand-ins only: a made-up desktop (window, change,
// frame), a made-up eye (no model), a made-up overlay, a fake clock, a throwaway Handry home and pictures folder. No
// real screen, no window, no click, no sound, no model, no server started.
//   - the eye's answer lines: NONE, EVENT + actions, STATE, DONE, garbage = nothing, non-whitelisted lines dropped,
//     CLICK refused without allow_actions and for risky words;
//   - the loop: a look at once, on a change and on the heartbeat (the same picture again costs no look), the minimum
//     gap, one look at a time, the state carried to the next look, PHOTO / LABEL / SAY / NOTIFY / CLICK, the end
//     (DONE, STOP, time, looks, window gone, app gone, emergency stop; a voice-cancelled job is not one), at most 3,
//     no look while a confirmation dialog is open, password managers refused;
//   - tools ↔ server file queue (start, list, stop; no server: a clear error);
//   - the pilot's prompt names watch_start; the watcher's line reaches the pilot's next message; "vazgeç" with no
//     job stops the watchers; the eye's usage rows are who: 'eye' with numbers only.
// Usage: node tests/watcher-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-watcher-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
process.env.JEVIS_TALKER = 'on';
delete process.env.JEVIS_WATCHER;
fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ voice: { mode: { conversationSeconds: 0.05 } } }));
const PICTURES = path.join(root, 'Pictures');

const W = await import('../core/watcher.js');
const { createTalk } = await import('../core/talk.js');
const { createTalker } = await import('../core/talker.js');
const { messageText, pilotPrompt } = await import('../core/pilot.js');
const usage = await import('../core/usage.js');
const tools = await import('../core/tools.js');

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
async function until(cond, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await cond()) return true; await sleep(2); }
  return Boolean(await cond());
}

// ---------------------------------------------------------------------------------------------------------------
// Stand-ins

function rig({ replies = [], dialog = () => false, busy = () => false, stopFlag = () => null, labels = [] } = {}) {
  const r = { clock: 1_000_000, said: [], notes: [], bars: [], tells: [], calls: [], tool: [], updated: [], pinned: [], looks: [], inFlight: 0, maxInFlight: 0, eyesStopped: 0, replies: [...replies] };
  const d = { win: true, alive: true, same: false, frameN: 0, frames: 0, pending: [], waits: 0 };
  d.resolveApp = async app => (/keychain|anahtar/i.test(app) ? { pid: 9, app: 'Keychain Access', bundleId: 'com.apple.keychainaccess' }
    : /1password/i.test(app) ? { pid: 8, app: '1Password 8', bundleId: 'com.1password.1password' }
    : /yok/i.test(app) ? null : { pid: 4242, app: app || 'Photo Booth', bundleId: 'com.apple.PhotoBooth' });
  d.appWindow = async () => (d.win ? { windowId: 77, app: 'Photo Booth', window: 'Photo Booth', bounds: { X: 0, Y: 0, Width: 800, Height: 600 } } : null);
  d.held = { windowId: 77, app: 'Photo Booth', window: 'Photo Booth', bounds: { X: 0, Y: 0, Width: 800, Height: 600 }, onScreen: true };
  d.heldWindow = async (pid, id) => (d.win && d.held && id === d.held.windowId ? d.held : null);
  d.running = async () => d.alive;
  d.frame = async () => { d.frames++; if (!d.same) d.frameN++; return { base64: Buffer.from(`frame-${d.frameN}`).toString('base64'), mimeType: 'image/jpeg', width: 768, height: 432, full: { buffer: Buffer.from(`FULL-${d.frameN}`) } }; };
  d.waitChange = ({ seconds }) => { d.waits++; return new Promise(res => d.pending.push({ res, seconds })); };
  // the test moves the picture: a change, a quiet heartbeat (the time passes), the window going away
  d.fire = (kind = 'change') => {
    const p = d.pending.shift();
    if (!p) return false;
    if (kind === 'beat') r.clock += p.seconds * 1000;
    p.res(kind === 'beat' ? { changed: false } : kind === 'gone' ? { changed: true, windowGone: true } : kind === 'error' ? { error: Object.assign(new Error('akış bitti'), { code: 'ENDED' }) } : { changed: true });
    return true;
  };
  r.d = d;
  r.overlay = {
    updateLabel: (id, { text }) => { r.updated.push([id, text]); return labels.includes(id) ? { id, text } : null; },
    pinLabel: l => { r.pinned.push(l); return { id: l.id }; },
    pinnedLabels: () => [{ id: 'skor', text: 'Ali 0', rect: { x: 100, y: 50, w: 40, h: 40 }, follow: 'face', app: 'Photo Booth' }, { id: 'yok-olan', text: 'Ayşe 0', rect: { x: 300, y: 50, w: 40, h: 40 }, follow: 'face' }]
  };
  r.service = W.createWatchers({
    desktop: d,
    makeEye: () => ({
      warm() {},
      stop() { r.eyesStopped++; },
      async look({ text, image }) {
        r.inFlight++;
        r.maxInFlight = Math.max(r.maxInFlight, r.inFlight);
        r.looks.push({ text, image, at: r.clock });
        await sleep(3);
        r.inFlight--;
        return { text: r.replies.shift() ?? 'SEE: aynı\nNONE' };
      }
    }),
    overlay: r.overlay,
    say: t => r.said.push(t),
    notify: t => r.notes.push(t),
    bar: t => r.bars.push(t),
    tell: (line, key) => r.tells.push({ line, key }),
    callTool: async (name, args) => { r.tool.push([name, args]); return { content: [{ type: 'text', text: 'ok' }] }; },
    dialogOpen: dialog,
    busy,
    stopFlag,
    now: () => r.clock,
    sleep: async ms => { r.clock += ms; await sleep(1); },
    photoDir: PICTURES,
    pollMs: 15
  });
  return r;
}
const stopAll = r => { r.service.stopAll('tool'); while (r.d.fire('beat')); };

try {
  // -------------------------------------------------------------------------------------------------------------
  // The answer lines

  await check('Cevap satırları: NONE hiçbir şey; SEE önde olabilir; EVENT + PHOTO / LABEL / SAY / NOTIFY + STATE okunur', () => {
    const none = W.parseEye('NONE');
    const seen = W.parseEye('SEE: iki el aşağıda\nNONE');
    const ev = W.parseEye('SEE: Ali taş, Ayşe makas\nEVENT: Ali kazandı.\nPHOTO\nLABEL skor "Ali 1"\nSAY "Ali bu turu taşla kazandı, tebrikler kendisine çok güzel oynadı bugün gerçekten de harika bir maç"\nNOTIFY "Skor 1-0"\nSTATE: Ali 1, Ayşe 0', { labels: ['skor'] });
    const ops = ev.actions.map(a => a.op).join(',');
    return {
      ok: none.kind === 'none' && !none.garbage && seen.kind === 'none' && seen.seen === 'iki el aşağıda' && ev.kind === 'event' && ev.event === 'Ali kazandı.' && ops === 'photo,label,say,notify'
        && ev.state === 'Ali 1, Ayşe 0' && ev.actions[2].text.split(' ').length === 12 && ev.actions[1].text === 'Ali 1' && !ev.dropped.length,
      note: JSON.stringify({ none, seen, ev })
    };
  });

  await check('STATE tek başına durumu günceller (olaysız eylem atılır); DONE sadece bitiş koşuluyla; STOP sadece olayla; NONE sonrası yok sayılır', () => {
    const st = W.parseEye('SEE: eller indi\nSTATE: Ali 1, Ayşe 0; eller indi\nNONE');
    const stAct = W.parseEye('STATE: x\nPHOTO');
    const done = W.parseEye('EVENT: İndirme bitti.\nSAY "İndirme bitti"\nDONE', { canFinish: true });
    const doneNo = W.parseEye('EVENT: İndirme bitti.\nDONE', { canFinish: false });
    const bareDone = W.parseEye('SEE: x\nSTATE: y\nDONE', { canFinish: false });
    const stopNo = W.parseEye('STATE: y\nSTOP');
    const stopYes = W.parseEye('EVENT: Video bitti.\nSTOP');
    const noneRest = W.parseEye('NONE\nPHOTO\nEVENT: x');
    return {
      ok: st.kind === 'state' && st.state === 'Ali 1, Ayşe 0; eller indi' && !st.dropped.length && !stAct.actions.length && stAct.dropped.length === 1
        && done.done && done.actions.length === 1 && !doneNo.done && doneNo.dropped.length === 1 && bareDone.kind === 'state' && !bareDone.done
        && !stopNo.stop && stopYes.stop && noneRest.kind === 'none' && !noneRest.actions.length,
      note: JSON.stringify({ st, stAct, done, doneNo, stopNo, stopYes })
    };
  });

  await check('Çöp cevap hiçbir şey; listede olmayan eylem (TYPE, OPEN, RUN) ve verilmeyen etiket atılır, gerisi geçer', () => {
    const garbage = ['Sure! I can see two people playing.', 'The picture shows Ali winning.\nPHOTO', '', 'EVENTS happened'].map(t => W.parseEye(t));
    const mixed = W.parseEye('EVENT: Ali kazandı.\nTYPE "merhaba"\nOPEN "Safari"\nRUN rm -rf\nLABEL baska "x"\nPHOTO\nPHOTO', { labels: ['skor'] });
    return {
      ok: garbage.every(g => g.kind === 'none' && g.garbage && !g.actions.length) && mixed.kind === 'event' && mixed.actions.length === 1 && mixed.actions[0].op === 'photo' && mixed.dropped.length === 5,
      note: JSON.stringify({ garbage, mixed })
    };
  });

  await check('CLICK / KEY: eylem izni yoksa atılır; izinle riskli kelime (Gönder, Sil, Satın al, Paylaş) reddedilir, Kaydet ve space geçer', () => {
    const no = W.parseEye('EVENT: Video bitti.\nCLICK "Kapat"\nKEY space', { allowActions: false });
    const risky = ['Gönder', 'Sil', 'Satın al', 'Paylaş', 'Submit', 'Delete'].map(n => W.parseEye(`EVENT: x\nCLICK "${n}"`, { allowActions: true }));
    const okay = W.parseEye('EVENT: x\nCLICK "Kaydet"\nKEY space\nKEY cmd+q x9', { allowActions: true });
    return {
      ok: !no.actions.length && no.dropped.length === 2 && risky.every(r => !r.actions.length && r.dropped.length === 1)
        && okay.actions.length === 2 && okay.actions[0].op === 'click' && okay.actions[0].target === 'Kaydet' && okay.actions[1].keys === 'space' && okay.dropped.length === 1,
      note: JSON.stringify({ no, okay })
    };
  });

  await check('Göz: süreç argümanları (araçsız, MCP\'siz, diske yazmaz) ve bakış içeriği (önce resim, sonra yazı); istem SEE / NONE / EVENT anlatıyor', () => {
    const args = W.eyeArgs({ model: 'claude-haiku-4-5', system: 'x' });
    const content = W.lookContent({ text: 'bak', image: { base64: 'QUJD', mimeType: 'image/jpeg' } });
    const prompt = W.eyePrompt();
    return {
      ok: args.includes('--no-session-persistence') && args[args.indexOf('--tools') + 1] === '' && args.includes('--strict-mcp-config') && args.includes('--safe-mode') && args.includes('claude-haiku-4-5') && !args.includes('--effort')
        && content[0].type === 'image' && content[0].source.data === 'QUJD' && content[1].type === 'text' && content[1].text === 'bak'
        && /SEE:/.test(prompt) && /NONE/.test(prompt) && /EVENT:/.test(prompt) && /PHOTO/.test(prompt) && /LABEL/.test(prompt),
      note: args.join(' ').slice(0, 200)
    };
  });

  // -------------------------------------------------------------------------------------------------------------
  // The loop

  await check('Döngü: hemen ilk bakış; değişince bakış (en az 1200 ms arayla); durum bir sonraki bakışa gidiyor; tek seferde tek bakış', async () => {
    const r = rig({ replies: ['SEE: eller aşağıda\nSTATE: Ali 0, Ayşe 0; eller indi', 'SEE: Ali taş\nEVENT: Ali kazandı.\nSTATE: Ali 1, Ayşe 0'] });
    const v = await r.service.start({ app: 'Photo Booth', watch_for: 'taş kağıt makas', then: 'skoru tut', state: 'Ali 0, Ayşe 0' });
    await until(() => r.looks.length === 1 && r.d.pending.length === 1);
    const first = r.looks[0];
    r.d.fire('change');
    await until(() => r.looks.length === 2 && r.d.pending.length === 1);
    r.d.fire('change');
    await until(() => r.looks.length === 3 && r.d.pending.length === 1);
    const gap = r.looks[1].at - r.looks[0].at;
    const list = r.service.list()[0];
    stopAll(r);
    return {
      ok: v.id === 'w1' && /ilk bakış/.test(first.text) && /Durum: Ali 0, Ayşe 0/.test(first.text) && first.image.base64 && /görüntü değişti/.test(r.looks[1].text)
        && /Durum: Ali 0, Ayşe 0; eller indi/.test(r.looks[1].text) && /Durum: Ali 1, Ayşe 0/.test(r.looks[2].text) && /Son olay: "Ali kazandı\."/.test(r.looks[2].text)
        && gap >= 1200 && r.maxInFlight === 1 && list.looks === 3 && list.events === 1 && list.state === 'Ali 1, Ayşe 0',
      note: `gap ${gap}, inFlight ${r.maxInFlight}, looks ${r.looks.length}; ${r.looks[1]?.text}`
    };
  });

  await check('Kalp atışı: değişmeyen resim modele gitmiyor, yeni resim gidiyor (düzenli bakış)', async () => {
    const r = rig();
    await r.service.start({ app: 'Safari', watch_for: 'indirme bitince', then: 'söyle', every_seconds: 20 });
    await until(() => r.looks.length === 1 && r.d.pending.length === 1);
    r.d.same = true;
    r.d.fire('beat');
    await until(() => r.d.pending.length === 1 && r.d.waits === 2);
    const afterSame = r.looks.length;
    r.d.same = false;
    r.d.fire('beat');
    await until(() => r.looks.length === 2);
    const skipped = r.service.list()[0];
    stopAll(r);
    return { ok: afterSame === 1 && r.looks.length === 2 && /düzenli bakış/.test(r.looks[1].text) && r.d.frames === 3, note: `${afterSame} ${r.looks.length} frames ${r.d.frames} ${JSON.stringify(skipped)}` };
  });

  await check('Eylemler: PHOTO resim klasörüne tek dosya (anın tam görüntüsü), LABEL updateLabel, kaybolan etiket yerinde yeniden, SAY / NOTIFY, çubuk satırı ve tek akla not', async () => {
    fs.rmSync(PICTURES, { recursive: true, force: true });
    const r = rig({ labels: ['skor'], replies: ['SEE: x\nEVENT: Ali kazandı.\nPHOTO\nLABEL skor "Ali 1"\nLABEL yok-olan "Ayşe 0"\nSAY "Ali kazandı"\nNOTIFY "Skor 1-0"\nSTATE: Ali 1, Ayşe 0'] });
    await r.service.start({ app: 'Photo Booth', watch_for: 'taş kağıt makas', then: 'fotoğraf, skor', labels: ['skor', 'yok-olan'] });
    await until(() => r.looks.length === 1 && r.d.pending.length === 1 && r.bars.length === 1);
    const files = fs.existsSync(PICTURES) ? fs.readdirSync(PICTURES) : [];
    const bytes = files[0] ? fs.readFileSync(path.join(PICTURES, files[0]), 'utf8') : '';
    const v = r.service.list()[0];
    stopAll(r);
    return {
      ok: files.length === 1 && /^Handry \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.jpg$/.test(files[0]) && bytes === 'FULL-1'
        && r.updated.some(([id, t]) => id === 'skor' && t === 'Ali 1') && r.pinned.length === 1 && r.pinned[0].id === 'yok-olan' && r.pinned[0].text === 'Ayşe 0' && r.pinned[0].follow === 'face'
        && r.said.join() === 'Ali kazandı' && r.notes.join() === 'Skor 1-0' && r.bars.some(b => /^İzleyici: Ali kazandı\./.test(b))
        && r.tells.some(t => t.key === 'İzleyici w1:' && /son olay "Ali kazandı\."; durum: Ali 1, Ayşe 0/.test(t.line)) && v.photos === 1,
      note: JSON.stringify({ files, bytes, updated: r.updated, pinned: r.pinned, bars: r.bars, tells: r.tells })
    };
  });

  await check('CLICK / KEY izinle güvenli araçlardan ve izlenen uygulamaya; iş sürerken yapılmıyor', async () => {
    const r = rig({ replies: ['EVENT: Video bitti.\nCLICK "Sonraki"\nKEY space'] });
    await r.service.start({ app: 'IINA', watch_for: 'video bitince', then: 'sonrakine geç', allow_actions: true });
    await until(() => r.looks.length === 1 && r.d.pending.length === 1 && r.bars.length === 1);
    stopAll(r);
    let jobRunning = true;
    const b = rig({ busy: () => jobRunning, replies: ['EVENT: Video bitti.\nCLICK "Sonraki"'] });
    await b.service.start({ app: 'IINA', watch_for: 'video bitince', allow_actions: true });
    await until(() => b.looks.length === 1 && b.d.pending.length === 1 && b.bars.length === 1);
    stopAll(b);
    jobRunning = false;
    return {
      ok: JSON.stringify(r.tool) === JSON.stringify([['desktop_click', { target: 'Sonraki', app: 'IINA' }], ['desktop_key', { keys: 'space', app: 'IINA' }]]) && !b.tool.length && b.bars.some(x => /click ✗/.test(x)),
      note: JSON.stringify({ tool: r.tool, b: b.bars })
    };
  });

  await check('Bitiş: DONE (bitiş koşuluyla), STOP, süre, bakış sınırı, pencere kapanınca, uygulama kapanınca', async () => {
    const out = {};
    const done = rig({ replies: ['EVENT: İndirme bitti.\nSAY "İndirme bitti"\nDONE'] });
    await done.service.start({ app: 'Safari', watch_for: 'indirme', until: 'indirme bitince' });
    await until(() => done.service.count() === 0);
    out.done = done.service.list()[0].endReason;
    const stop = rig({ replies: ['EVENT: Video bitti.\nSTOP'] });
    await stop.service.start({ app: 'IINA', watch_for: 'video' });
    await until(() => stop.service.count() === 0);
    out.stop = stop.service.list()[0].endReason;
    const time = rig();
    await time.service.start({ app: 'Safari', watch_for: 'x', minutes: 1, every_seconds: 30 });
    await until(() => time.d.pending.length === 1);
    time.d.fire('beat'); // 30 s
    await until(() => time.d.pending.length === 1);
    time.d.fire('beat'); // 60 s: the minute is up
    await until(() => time.service.count() === 0);
    out.time = time.service.list()[0].endReason;
    const looks = rig();
    await looks.service.start({ app: 'Safari', watch_for: 'x', max_looks: 2 });
    await until(() => looks.d.pending.length === 1);
    looks.d.fire('change');
    await until(() => looks.d.pending.length === 1);
    looks.d.fire('change');
    await until(() => looks.service.count() === 0);
    out.looks = [looks.service.list()[0].endReason, looks.looks.length];
    const gone = rig();
    await gone.service.start({ app: 'Photo Booth', watch_for: 'x' });
    await until(() => gone.d.pending.length === 1);
    gone.d.win = false;
    gone.d.fire('gone');
    await until(() => gone.service.count() === 0);
    out.window = gone.service.list()[0].endReason;
    // another desktop / minimized: it pauses (once in the bar), stays, and looks again when the window is back
    const away = rig();
    await away.service.start({ app: 'Photo Booth', watch_for: 'x', minutes: 10 });
    await until(() => away.d.pending.length === 1);
    away.d.held.onScreen = false;
    away.d.appWindow = async () => { throw new Error('the front window is not asked for while its own window lives'); };
    away.d.fire('gone');
    const t0 = away.clock;
    await until(() => away.clock > t0 + 30_000);
    const paused = away.service.count() === 1 && away.service.list()[0].paused && away.bars.filter(b => /duraklatıldı/.test(b)).length === 1 && away.looks.length === 1;
    away.d.held.onScreen = true;
    await until(() => away.looks.length === 2);
    out.away = paused && away.service.count() === 1 && !away.service.list()[0].paused;
    away.service.stop('all');
    const quit = rig();
    await quit.service.start({ app: 'Photo Booth', watch_for: 'x' });
    await until(() => quit.d.pending.length === 1);
    quit.d.win = false;
    quit.d.alive = false;
    quit.d.fire('change');
    await until(() => quit.service.count() === 0);
    out.app = quit.service.list()[0].endReason;
    const ended = [done, stop, time, looks, gone, quit].every(x => x.eyesStopped >= 1);
    return { ok: out.done === 'done' && out.stop === 'stop' && out.time === 'time' && out.looks[0] === 'looks' && out.looks[1] === 2 && out.window === 'window' && out.away && out.app === 'app' && ended && done.said.join() === 'İndirme bitti' && done.bars.some(b => /bitti \(beklenen oldu\)/.test(b)), note: JSON.stringify(out) };
  });

  await check('Acil durdurma (⌥Esc / Durdur) izleyiciyi bitiriyor; sesle iptal edilen iş ("konuşma") ve başlamadan önceki durdurma bitirmiyor', async () => {
    let flag = { at: 1, reason: 'kısayol' }; // an old stop, from before the start
    const r = rig({ stopFlag: () => flag });
    await r.service.start({ app: 'Photo Booth', watch_for: 'x' });
    await until(() => r.d.pending.length === 1);
    flag = { at: r.clock + 1, reason: 'konuşma' };
    await sleep(60);
    const afterVoiceCancel = r.service.count();
    flag = { at: r.clock + 1, reason: 'kısayol' };
    await until(() => r.service.count() === 0, 1000);
    const v = r.service.list()[0];
    while (r.d.fire('beat'));
    return { ok: afterVoiceCancel === 1 && v.endReason === 'stopped', note: `${afterVoiceCancel} ${v.endReason}` };
  });

  await check('En çok 3 izleyici; şifre yöneticisi ve Anahtar Zinciri izlenmez; açık olmayan uygulama, boş watch_for reddedilir', async () => {
    const r = rig();
    for (let i = 0; i < 3; i++) await r.service.start({ app: 'Photo Booth', watch_for: `x${i}` });
    let fourth = '';
    try { await r.service.start({ app: 'Photo Booth', watch_for: 'x4' }); } catch (err) { fourth = err.message; }
    stopAll(r);
    const errs = [];
    for (const spec of [{ app: 'Keychain Access', watch_for: 'x' }, { app: '1Password', watch_for: 'x' }, { app: 'yok', watch_for: 'x' }, { app: 'Photo Booth', watch_for: '  ' }]) {
      try { await r.service.start(spec); errs.push(''); } catch (err) { errs.push(err.message); }
    }
    const names = ['Keychain Access', 'Anahtar Zinciri Erişimi', 'Passwords', '1Password 7', 'Bitwarden', 'KeePassXC'].map(n => W.refusedApp(n));
    return {
      ok: /En çok 3/.test(fourth) && /izlenmez/.test(errs[0]) && /izlenmez/.test(errs[1]) && /açık bir uygulama yok/.test(errs[2]) && /watch_for/.test(errs[3]) && names.every(Boolean) && !W.refusedApp('Photo Booth') && W.refusedApp('X', 'com.bitwarden.desktop'),
      note: JSON.stringify({ fourth, errs, names })
    };
  });

  await check('Onay penceresi açıkken hiç bakış yok; kapanınca bakış', async () => {
    let open = true;
    const r = rig({ dialog: () => open });
    await r.service.start({ app: 'Photo Booth', watch_for: 'x' });
    await sleep(40);
    const during = r.looks.length;
    open = false;
    await until(() => r.looks.length === 1);
    stopAll(r);
    return { ok: during === 0 && r.looks.length === 1, note: `${during} ${r.looks.length}` };
  });

  await check('Göz cevap vermezse 3 denemede biter; değişim izlenemezse kalp atışına düşer', async () => {
    const r = rig();
    let fails = 0;
    const svc = W.createWatchers({
      desktop: r.d, makeEye: () => ({ warm() {}, stop() {}, look: async () => { fails++; throw new Error('göz modeli geç kaldı'); } }),
      bar: () => {}, tell: () => {}, now: () => r.clock, sleep: async ms => { r.clock += ms; await new Promise(res => setImmediate(res)); }, photoDir: PICTURES, pollMs: 15
    });
    await svc.start({ app: 'Photo Booth', watch_for: 'x' });
    for (let i = 0; i < 4 && svc.count(); i++) { await until(() => r.d.pending.length === 1 || !svc.count()); r.d.fire('change'); }
    await until(() => svc.count() === 0);
    const eyeEnd = svc.list()[0];
    const h = rig();
    await h.service.start({ app: 'Photo Booth', watch_for: 'x' });
    await until(() => h.d.pending.length === 1);
    h.d.fire('error');
    await until(() => h.looks.length === 2);
    const second = h.looks[1]?.text || '';
    stopAll(h);
    return { ok: eyeEnd.endReason === 'eye' && fails === 3 && /düzenli bakış/.test(second), note: `${eyeEnd.endReason} ${fails} ${second.split('\n')[0]}` };
  });

  await check('windowFrame: uydurma yakalama (ekran yok) + gerçek sips: bölge kesilir, uzun kenar ≤ 768, tam görüntü ayrı, geçici klasör kalmaz', async () => {
    const { scene } = await import('./fixtures/eye-frames.mjs');
    const desk = await import('../hands/desktop.js');
    const { execFile } = await import('node:child_process');
    const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, (err, stdout) => (err ? rej(err) : res({ stdout }))));
    const src = path.join(root, 'scene.png');
    fs.writeFileSync(src, scene({ left: 'TAS', right: 'MAKAS', score: 'BERAT 2' }));
    const big = path.join(root, 'scene-big.jpg');
    await run('sips', ['-s', 'format', 'jpeg', '-Z', '1536', src, '--out', big]);
    let shots = 0;
    desk.useFakeCapture((cmd, args) => {
      if (cmd === 'screencapture') { shots++; fs.copyFileSync(big, args.at(-1)); return { stdout: '' }; }
      return run(cmd, args);
    });
    const before = fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('handry-eye-')).length;
    try {
      const whole = await desk.windowFrame({ windowId: 77, max: 768 });
      const part = await desk.windowFrame({ windowId: 77, rect: [0.5, 0, 0.5, 1], max: 768 });
      // the bottom quarter, full width (a swapped offset would run off the picture and come out narrower)
      const strip = await desk.windowFrame({ windowId: 77, rect: [0, 0.75, 1, 0.25], max: 768 });
      const after = fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('handry-eye-')).length;
      return {
        ok: shots === 3 && whole.width === 768 && whole.height === 432 && whole.full.width === 1536 && whole.full.buffer.length > 1000 && part.height === 768 && Math.abs(part.width - 683) <= 1 && strip.width === 768 && Math.abs(strip.height - 108) <= 1 && after === before && whole.base64.length > 100,
        note: JSON.stringify({ whole: [whole.width, whole.height, whole.full.width, whole.full.height], part: [part.width, part.height], strip: [strip.width, strip.height], before, after })
      };
    } finally { desk.useFakeCapture(null); }
  });

  // -------------------------------------------------------------------------------------------------------------
  // Tools ↔ server

  await check('Araçlar ↔ sunucu kuyruğu: watch_start çalışan izleyiciyi döndürür, watch_list gösterir, watch_stop durdurur', async () => {
    const r = rig({ replies: ['SEE: x\nEVENT: Ali kazandı.\nSTATE: Ali 1, Ayşe 0'] });
    const q = W.serveWatchQueue(r.service, { pollMs: 30 });
    try {
      const started = await tools.callTool('watch_start', { app: 'Photo Booth', watch_for: 'taş kağıt makas', then: 'skor', labels: ['skor'], minutes: 5 });
      const st = started.content[0].text;
      await until(() => r.looks.length === 1);
      await until(() => (W.watchState()?.watchers?.[0]?.events || 0) === 1, 1500);
      const listed = (await tools.callTool('watch_list', {})).content[0].text;
      const stopped = (await tools.callTool('watch_stop', { id: 'w1' })).content[0].text;
      const after = (await tools.callTool('watch_list', {})).content[0].text;
      const refused = await tools.callTool('watch_start', { app: 'Keychain Access', watch_for: 'x' });
      while (r.d.fire('beat'));
      return {
        ok: !started.isError && /İzleyici w1 çalışıyor: Photo Booth/.test(st) && /Bekleme/.test(st) && /w1 · Photo Booth/.test(listed) && /Ali kazandı/.test(listed) && /Ali 1, Ayşe 0/.test(listed)
          && /1 izleyici durduruldu/.test(stopped) && /Çalışan izleyici yok/.test(after) && /bitti \(durduruldu\)/.test(after) && refused.isError && /izlenmez/.test(refused.content[0].text),
        note: [st, listed, stopped, after, refused.content[0].text].join('\n')
      };
    } finally { q.stop(); }
  });

  await check('Sunucu yoksa watch_start açıkça söylüyor ve isteği geri çekiyor; watch_list "uygulama açık değil"', async () => {
    const res = await tools.callTool('watch_start', { app: 'Photo Booth', watch_for: 'x' });
    const q = JSON.parse(fs.readFileSync(W.QUEUE_FILE(), 'utf8'));
    const list = (await tools.callTool('watch_list', {})).content[0].text;
    return { ok: res.isError && /uygulaması açık değil/.test(res.content[0].text) && !q.requests.some(x => x.args?.watch_for === 'x' && x.args.app === 'Photo Booth' && Date.now() - x.at < 9000) && /açık değil/.test(list), note: res.content[0].text + ' | ' + list };
  });

  await check('Sunucu açılmadan önceki eski istekleri çalıştırmaz', async () => {
    fs.writeFileSync(W.QUEUE_FILE(), JSON.stringify({ requests: [{ id: 'rold', op: 'start', at: Date.now() - 30000, args: { app: 'Photo Booth', watch_for: 'eski' } }] }));
    const r = rig();
    const q = W.serveWatchQueue(r.service, { pollMs: 30 });
    await q.tick();
    await sleep(80);
    q.stop();
    return { ok: r.service.count() === 0 && r.looks.length === 0, note: String(r.service.count()) };
  });

  // -------------------------------------------------------------------------------------------------------------
  // The pilot and the talk side

  await check('Tek aklın istemi watch_start\'ı anlatıyor ("kendi kendime izleyemem" deme; taş kağıt makas örneği)', () => {
    const p = pilotPrompt();
    return { ok: /watch_start/.test(p) && /Never say you can't watch by yourself/.test(p) && /taş kağıt makas/.test(p) && /follow "face"/.test(p), note: '' };
  });

  function fakePilot() {
    const p = { calls: [], model: 'claude-sonnet-5-5' };
    p.available = () => ({ ok: true });
    p.warm = () => true;
    p.keepWarmWhile = () => {};
    p.stop = () => {};
    Object.defineProperty(p, 'running', { get: () => true });
    Object.defineProperty(p, 'busy', { get: () => false });
    p.add = () => false;
    p.interrupt = async () => {};
    p.turn = async (message, { onSpeech = () => {} } = {}) => { p.calls.push(message); onSpeech('Tamam.'); return { say: 'Tamam.', ignore: false, work: null, note: '', tools: [], firstMs: 5, firstToolMs: null, ms: 10, rounds: 1, interrupted: false, added: false }; };
    return p;
  }
  function talkRig({ watchers = null } = {}) {
    const r = { pilot: fakePilot(), events: [], said: [] };
    const speaker = { say: t => r.said.push(t), stream: () => ({ push() {}, end() {}, cancel() {} }), speaking: () => false, hush: () => false };
    r.talk = createTalk({
      talker: createTalker({ transport: async (m, { onDelta }) => { onDelta('IGNORE'); return { firstMs: 1, ms: 1 }; } }),
      speaker, pilot: r.pilot, pilotActing: () => true, startJob: () => null, sideFast: async () => ({ handled: false }),
      guessFast: async () => null, context: async () => ({ screen: 'Photo Booth' }), dialogOpen: () => false, watchers, talkLog: () => {}
    });
    r.type = text => r.talk.handle({ text, source: 'bar' }, ev => r.events.push(ev));
    return r;
  }

  await check('İzleyicinin satırı tek aklın sonraki mesajına giriyor; aynı izleyicinin yeni olayı eskisinin yerine geçiyor', async () => {
    const r = talkRig();
    r.talk.tell('İzleyici w1: son olay "Ali kazandı."; durum: Ali 1, Ayşe 0', 'İzleyici w1:');
    r.talk.tell('İzleyici w1: son olay "Ayşe kazandı."; durum: Ali 1, Ayşe 1', 'İzleyici w1:');
    await r.type('skor kaç');
    const msg = messageText(r.pilot.calls[0] || '');
    return { ok: /\[Sen konuşmazken: İzleyici w1: son olay "Ayşe kazandı\."; durum: Ali 1, Ayşe 1\]/.test(msg) && !/Ali kazandı/.test(msg), note: msg.slice(-400) };
  });

  await check('"vazgeç" iş yokken izleyicileri durduruyor; izleyici yoksa bu yol hiç kullanılmıyor', async () => {
    const calls = [];
    let n = 1;
    const r = talkRig({ watchers: { count: () => n, stopAll: reason => { calls.push(reason); n = 0; return 1; } } });
    await r.type('vazgeç');
    const ev = r.events.find(e => e.type === 'talk' && e.kind === 'CANCEL');
    const r2 = talkRig({ watchers: { count: () => 0, stopAll: () => { calls.push('wrong'); return 0; } } });
    await r2.type('vazgeç');
    return { ok: calls.join() === 'cancel' && /izlemeyi bıraktım/.test(ev?.text || ''), note: JSON.stringify({ calls, ev }) };
  });

  await check('Kullanım: gözün her bakışı who: "eye" satırı, sadece sayılar; Kullanım ekranında "göz"', async () => {
    const eye = W.createEye({ transport: async () => ({ text: 'SEE: gizli yazı\nNONE', usage: { input: 900, output: 4, cacheRead: 0, cacheWrite: 0 } }), model: 'claude-haiku-4-5' });
    await eye.look({ text: 'Neye bak: gizli kelime', image: { base64: 'QUJD' } });
    await usage.flushUsage();
    await sleep(50);
    const dir = path.join(root, 'usage');
    const lines = fs.existsSync(dir) ? fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').filter(Boolean)) : [];
    const rows = lines.map(l => JSON.parse(l)).filter(l => l.who === 'eye');
    const raw = lines.join('\n');
    const view = JSON.stringify(usage.usageView(usage.usageSummary()));
    return {
      ok: rows.length === 1 && rows[0].in === 900 && rows[0].model === 'claude-haiku-4-5' && Object.keys(rows[0]).every(k => usage.LINE_KEYS.includes(k)) && !/gizli/.test(raw) && /\(göz\)/.test(view),
      note: `${raw.slice(0, 300)} | ${view.slice(0, 300)}`
    };
  });
} finally {
  console.log(`\n${passed}/${total} geçti`);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  process.exit(passed === total ? 0 : 1);
}
