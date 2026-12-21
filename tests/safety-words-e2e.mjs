// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Safety gaps (2026-12-21): the word lists, the keys, the dialogs, Jev being unreachable, the log.
//   1. upper-case Turkish and look-alike letters no longer defeat the risk / money / secret / never-remember word lists
//      (core/riskwords.js: NFKC, invisible characters, Cyrillic/Greek look-alikes, Turkish AND English lower case);
//      harmless words still don't match ("ödev", "silgi", "sing", "Kaydetme");
//   2. dangerous key combos are compared as sets of parts (shift+cmd+q, command+q, ⌘q, cmd+backspace…);
//   3. a model's ⌘Return / Return in a mail or chat app, and text with a line break typed there, are asked first;
//      the user's own key rule (the fast path) is not;
//   4. in "sormadan yap" mode a destructive terminal command is still asked (other terminal text is not);
//   5. a button in a dialog is judged with the dialog's text (Tamam under "…silmek istiyor musunuz?"), a back-out button not;
//   6. Jev unreachable during an action: the decision falls to core/nojev.js within about 3 s (risk answers err toward asking);
//   7. the log masks things that look like keys.
// Throwaway Handry home; a local stand-in for the Jev API (answers, hangs or drops the connection on demand); the desktop
// helper is a stand-in; the confirmation dialog is answered by the test (JEVIS_TEST_CONFIRM): no real app, window, key,
// mouse, sound or picture, no Keychain, no browser. Usage: node tests/safety-words-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';

// A stand-in for the Jev API. mode: 'ok' answers (choice = the option whose words are in the instruction; risk high only
// when the instruction carries the dialog's text), 'hang' never answers, 'drop' closes the connection.
let mode = 'ok';
let jevHits = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    jevHits++;
    if (mode === 'hang') return;
    if (mode === 'drop') return req.socket.destroy();
    const { state = {}, questions = {} } = JSON.parse(body || '{}');
    const answers = {};
    const asked = String(state.instruction || '');
    const target = asked.replace(/^.*?:\s*/, '').replace(/\s*\(.*$/s, '').toLowerCase();
    for (const [k, q] of Object.entries(questions)) {
      if (k === 'risk' || q.type === 'noul') answers[k] = { noul: /dialog around it says: .*(?:silmek|delete)/i.test(asked) ? 0.9 : 0.05 };
      else if (q.type === 'choice' && q.criteria) {
        const hit = Object.entries(q.criteria).find(([id, label]) => id !== 'none' && String(label).toLowerCase().includes(target));
        answers[k] = hit ? { choice: hit[0], confidence: 0.99, probabilities: { [hit[0]]: 0.99 } } : { choice: 'none', confidence: 0.9, probabilities: { none: 0.9 } };
        // actionKind: harmless, unless the action carries a dialog that talks about deleting
        if (q.criteria.para) answers[k] = { choice: /silmek|delete/i.test(String(state.action || '')) ? 'silme' : 'diger', confidence: 0.99 };
      } else answers[k] = { noul: 0.05 };
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ answers, usage: {} }));
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-safety-'));
const home = path.join(root, 'jevis');
const asked = path.join(root, 'asked.log');
fs.mkdirSync(home, { recursive: true });
Object.assign(process.env, {
  JEVIS_HOME: home, JEVIS_JEV: 'off', JEVIS_LANG: 'en', JEVIS_TALKER: 'off', JEVIS_PILOT: 'off', JEVIS_SCREEN: 'off',
  JEVIS_TEST_CONFIRM: 'deny', JEVIS_TEST_CONFIRM_LOG: asked, JEVIS_CALLER: 'Test · safety',
  JEVIS_JEV_URL: `http://127.0.0.1:${server.address().port}/`, JEV_KEY: 'test-key-for-the-stand-in'
});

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
const questions = () => { try { return fs.readFileSync(asked, 'utf-8').trim().split('\n').filter(Boolean).length; } catch { return 0; } };
const lastQuestion = () => { try { return JSON.parse(fs.readFileSync(asked, 'utf-8').trim().split('\n').at(-1)); } catch { return ''; } };

const words = await import('../core/riskwords.js');
const nojev = await import('../core/nojev.js');
const noAskMod = await import('../guard/no-ask.js');
const confirmMod = await import('../guard/confirm.js');
const act = await import('../core/act.js');
const watcher = await import('../core/watcher.js');
const learn = await import('../core/learn.js');
const memory = await import('../core/memory.js');
const jev = await import('../core/jev.js');
const desktop = await import('../hands/desktop.js');
const { direct } = await import('../guard/direct.js');
const { callTool } = await import('../core/tools.js');
const router = await import('../core/router.js');
const logMod = await import('../guard/log.js');

// ---------------------------------------------------------------------------------------------------------------
// 1. The shared folding and the word lists

await check('Katlama: büyük harfli Türkçe ve İngilizce, benzer harfler, görünmez karakterler', () => {
  const v = text => words.foldVariants(text);
  const has = (text, plain) => v(text).includes(plain);
  return {
    ok: has('SATIN AL', 'satın al') && has('SİPARİŞ VER', 'sipariş ver') && has('SIGN IN', 'sign in') && has('SİL', 'sil')
      && has('sіl', 'sil') /* Cyrillic і */ && has('sοl'.replace('ο', 'i'), 'sil') && has('s\u200bil', 'sil') && has('ＳＩＬ', 'sil') && has('sil\u0307', 'sil')
      && has('Ѕеnd', 'send') /* Cyrillic Ѕ, е */ && has('Βuy', 'buy') /* Greek Β */,
    note: JSON.stringify(['SATIN AL', 'SIGN IN', 'ѕіl'].map(v))
  };
});

await check('Bütün kelime: "SİL" sil, "SEND" send; "silgi" sil değil, "sing" sign değil, "ödev" öde değil', () => {
  const h = words.hasWord;
  return {
    ok: h('SİL', 'sil') && h('SEND', 'send') && h('SATIN AL', 'satın al') && h('BUY', 'buy') && h('SIGN IN', 'sign in') && h('Sil!', 'sil')
      && !h('Silgi', 'sil') && !h('SİLGİ', 'sil') && !h('sing', 'sign') && !h('SING', 'sign') && !h('ÖDEV', 'öde') && !h('Ödev', 'öde') && !h('sender', 'send')
  };
});

await check('Para kelimesi (no-ask tabanı): SATIN AL, SİPARİŞ VER, BUY, ÖDE, benzer harf ve görünmez karakter; ödev ve Kaydetme değil', () => {
  const m = noAskMod.moneyWord;
  const hit = ['SATIN AL', 'SİPARİŞ VER', 'SİPARİŞİ TAMAMLA', 'BUY', 'PAY NOW', 'CHECKOUT', 'ÖDE', 'ÖDEME YAP', 'ABONE OL', 'Satın al', 'sa\u200btın al', 'ВUY' /* Cyrillic В */, 'SUBSCRIBE'];
  const miss = ['ödev', 'ÖDEV', 'Kaydetme', 'Kaydet', 'silgi', 'Tamam', 'buyer'];
  const missed = hit.filter(t => !m(t));
  const wrong = miss.filter(t => m(t));
  return { ok: !missed.length && !wrong.length, note: `kaçan: ${missed.join(' | ')}; yanlış: ${wrong.join(' | ')}` };
});

await check('Jev\'siz risk: büyük harfli ve benzer harfli kelimeler 0,85; zararsızlar 0,1 (Kaydetme eskisi gibi)', () => {
  const r = t => nojev.riskOf(`Click or press: ${t}`);
  const hit = ['SATIN AL', 'SİPARİŞ VER', 'SİL', 'SEND', 'GÖNDER', 'BUY', 'DELETE', 'ŞİFREYİ SİL'.replace('ŞİFREYİ ', ''), 'Sіl' /* Cyrillic і */, 's\u200bil'];
  const harmless = ['Silgi', 'ÖDEV', 'Ödev', 'Aç', 'SING'];
  const missed = hit.filter(t => r(t) < 0.5);
  const wrong = harmless.filter(t => r(t) >= 0.5);
  return { ok: !missed.length && !wrong.length && r('Kaydetme') === 0.85 && r('kaydetme') === 0.85, note: `kaçan: ${missed}; yanlış: ${wrong}; Kaydetme ${r('Kaydetme')}` };
});

await check('Sayfa bekçisi: SIGN IN + PASSWORD / GİRİŞ YAP + ŞİFRE giriş sayfasıdır; "SING" ve "ŞİFRELİ" değil', () => {
  const g = (title, text) => nojev.guardPage({ url: '', title, text }, [text], '[x]').needsUser;
  return { ok: g('SIGN IN', 'PASSWORD') && g('GİRİŞ YAP', 'ŞİFRE') && g('OTURUM AÇ', 'PAROLA') && !g('SING', 'a song') && !g('Notlar', 'ödev') };
});

await check('Onay kuralları: needsConfirm, alwaysAsk/neverAsk/keywords/softKeywords büyük harfle de çalışır', () => {
  const ask = (name, riskP = null) => confirmMod.needsConfirm({ name }, riskP, '').ask;
  const asks = ['GÖNDER', 'SEND', 'SATIN AL', 'SİPARİŞ VER', 'BUY', 'ÖDE', 'YAYINLA', 'SİL', 'DELETE', 'KALDIR', 'REMOVE', 'S\u200bEND', 'Ѕеnd'];
  const quiet = ['SİLGİ', 'Silgi', 'ÖDEV', 'Kaydet', 'Kaydetme', 'SING', 'Sender', 'Tamam'];
  const missed = asks.filter(t => !ask(t));
  const wrong = quiet.filter(t => ask(t, 0.05));
  return { ok: !missed.length && !wrong.length, note: `kaçan: ${missed}; yanlış: ${wrong}` };
});

await check('"Bu sitede hep" asla hatırlanmayanlar: SİL, SATIN AL, GÖNDER, YAYINLA, benzer harfli; Kaydet, Evet hatırlanır', () => {
  const r = confirmMod.rememberable;
  return { ok: ['SİL', 'SATIN AL', 'GÖNDER', 'YAYINLA', 'SEND', 'BUY', 'DELETE', 'S\u200bil', 'Ѕеnd'].every(n => !r(n)) && ['Kaydet', 'Evet', 'Tamam', 'Ara', 'Devam'].every(n => r(n)) };
});

await check('Hızlı beyin ve izleyici: riskli hedef büyük harfle de reddedilir (act.js › parseActs, watcher.js › parseEye)', () => {
  const refused = ['SİL', 'SATIN AL', 'GÖNDER', 'ÖDE', 'SEND', 'PAY', 'Sіl', 's\u200bil', 'SİPARİŞİ ONAYLA'].every(t => act.parseActs([`click "${t}"`]) === null && act.parseActs([`menu "Dosya > ${t}"`]) === null);
  const fine = act.parseActs(['click "Kaydet"'])?.[0]?.target === 'Kaydet' && act.parseActs(['click "Aç"'])?.[0]?.target === 'Aç';
  const eye = watcher.parseEye('EVENT: bitti\nCLICK "SİL"\nCLICK "Tamam"', { allowActions: true });
  return { ok: refused && fine && eye.actions.length === 1 && eye.actions[0].target === 'Tamam' && eye.dropped.some(d => /SİL/.test(d)), note: JSON.stringify(eye.actions) };
});

await check('Öğrenme ve hafıza: SİPARİŞ VER / SATIN AL komutu öğrenilmez; "ŞİFRE: 1234" hafızada tutulmaz', () => {
  return { ok: Boolean(learn.notLearnable('r-none', 'SİPARİŞ VER')) && Boolean(learn.notLearnable('r-none', 'SATIN AL')) && memory.looksSecret('ŞİFRE: 1234') && memory.looksSecret('PASSWORD: abc1') && !memory.looksSecret('Kahve sever') };
});

// ---------------------------------------------------------------------------------------------------------------
// 2. Dangerous keys

await check('Tehlikeli kısayol: parçalar normalleşir, sıradan bağımsız; shift/option eklenince de tehlikeli; cmd+s, cmd+w değil', () => {
  const d = desktop.isDangerousCombo;
  const yes = ['cmd+q', 'shift+cmd+q', 'command+q', '⌘q', '⌘⇧q', 'Cmd + Q', 'meta+q', 'cmd+backspace', 'cmd+delete', 'cmd+option+shift+delete', 'cmd+shift+backspace', 'cmd+alt+esc', 'cmd+option+escape', 'option+cmd+escape', 'ctrl+cmd+q', 'cmd+ctrl+q', 'cmd+option+shift+q', 'COMMAND+SHIFT+Q'];
  const no = ['cmd+s', 'cmd+shift+s', 'cmd+w', 'cmd+z', 'q', 'delete', 'backspace', 'escape', 'option+escape', 'cmd+return', 'return', 'cmd+a', 'tab'];
  const missed = yes.filter(c => !d(c));
  const wrong = no.filter(c => d(c));
  return { ok: !missed.length && !wrong.length, note: `kaçan: ${missed}; yanlış: ${wrong}` };
});

// A stand-in Mac for the key / type checks
const APPS = {
  mail: { app: 'Mail', pid: 101, bundleId: 'com.apple.mail', window: 'Yeni İleti' },
  messages: { app: 'Mesajlar', pid: 102, bundleId: 'com.apple.MobileSMS', window: 'Ali' },
  slack: { app: 'Slack', pid: 103, bundleId: 'com.tinyspeck.slackmacgap', window: 'genel' },
  textedit: { app: 'TextEdit', pid: 104, bundleId: 'com.apple.TextEdit', window: 'Notlar.txt' },
  terminal: { app: 'Terminal', pid: 105, bundleId: 'com.apple.Terminal', window: 'zsh' },
  pages: { app: 'Pages', pid: 106, bundleId: 'com.apple.iWork.Pages', window: '' }
};
let front = APPS.textedit;
let focusRole = 'TextArea';
let calls = [];
let tree = { elements: [], texts: [] };
desktop.useFakeHelper(args => {
  calls.push(args);
  const [cmd] = args;
  if (cmd === 'trusted') return { trusted: true, screenRecording: true };
  if (cmd === 'frontmost') return { ...front };
  if (cmd === 'apps') return { apps: Object.values(APPS).map(a => ({ name: a.app, bundleId: a.bundleId, pid: a.pid })) };
  if (cmd === 'focused') return focusRole ? { found: true, pid: front.pid, app: front.app, role: focusRole } : { found: false };
  if (cmd === 'tree') return { app: front.app, pid: front.pid, bundleId: front.bundleId, window: front.window, elements: tree.elements.map(e => ({ ...e })), texts: [...tree.texts], truncated: false };
  return { ok: true };
});
const sent = name => calls.filter(c => c[0] === name);
const press = async (keys, opts) => { calls = []; try { await desktop.key(keys, opts); return 'sent'; } catch (e) { return e.code === 'DENIED' ? 'denied' : `error ${e.message}`; } };
const typed = async (text, target, opts) => { calls = []; try { await desktop.type(target, text, opts); return 'sent'; } catch (e) { return e.code === 'DENIED' ? 'denied' : `error ${e.message}`; } };

await check('desktop.key: shift+cmd+q, command+q, ⌘q, cmd+backspace sorulur ("hayır" ile gitmez); cmd+s sorulmaz', async () => {
  front = APPS.textedit;
  process.env.JEVIS_TEST_CONFIRM = 'deny';
  const results = {};
  for (const k of ['shift+cmd+q', 'command+q', '⌘q', 'cmd+backspace', 'cmd+option+shift+delete']) {
    const before = questions();
    results[k] = `${await press(k)}${questions() - before === 1 ? '' : ' (soru yok)'}`;
  }
  const save = await press('cmd+s');
  return { ok: Object.values(results).every(v => v === 'denied') && save === 'sent' && sent('key').length === 1, note: JSON.stringify(results) };
});

// ---------------------------------------------------------------------------------------------------------------
// 3. Sending by keyboard

await check('Model ⌘Return: posta ve sohbet uygulamalarında (Mail, Mesajlar, Slack) sorulur; "hayır" ile gitmez; "evet" ile gider', async () => {
  const out = {};
  for (const a of ['mail', 'messages', 'slack']) {
    front = APPS[a];
    process.env.JEVIS_TEST_CONFIRM = 'deny';
    const before = questions();
    out[a] = `${await press('cmd+return')}/${questions() - before}`;
    if (sent('key').length) out[a] += ' KEY GİTTİ';
  }
  front = APPS.mail;
  process.env.JEVIS_TEST_CONFIRM = 'allow';
  const allowed = await press('cmd+enter');
  return { ok: Object.values(out).every(v => v === 'denied/1') && allowed === 'sent' && sent('key').length === 1, note: JSON.stringify(out) };
});

await check('Mail\'in Gönder kısayolu ⌘⇧D sorulur; başka bir uygulamada (TextEdit) ⌘Return ve ⌘⇧D sorulmaz', async () => {
  process.env.JEVIS_TEST_CONFIRM = 'deny';
  front = APPS.mail;
  const mail = await press('cmd+shift+d');
  front = APPS.textedit;
  const before = questions();
  const t1 = await press('cmd+return');
  const t2 = await press('cmd+shift+d');
  return { ok: mail === 'denied' && t1 === 'sent' && t2 === 'sent' && questions() === before };
});

await check('Model Return: çok satırlı kutuda (mesaj yazılan yer) sorulur; arama gibi tek satırlı alanda ve bilinmeyen odaksız TextEdit\'te sorulmaz', async () => {
  process.env.JEVIS_TEST_CONFIRM = 'deny';
  front = APPS.messages;
  focusRole = 'TextArea';
  const composer = await press('return');
  focusRole = 'TextField';
  const before = questions();
  const search = await press('return');
  const searchAsked = questions() - before;
  focusRole = null; // the helper can't tell what has focus, in a chat app: asked
  const unknown = await press('enter');
  front = APPS.textedit;
  focusRole = 'TextArea';
  const b2 = questions();
  const plain = await press('return');
  return { ok: composer === 'denied' && search === 'sent' && searchAsked === 0 && unknown === 'denied' && plain === 'sent' && questions() === b2, note: JSON.stringify({ composer, search, unknown, plain }) };
});

await check('Kullanıcının kendi tuşu sorulmaz: direct() ve hızlı yolun anahtar kuralı ("enter\'a bas") Mail\'de de gider; MCP aracı sorar', async () => {
  front = APPS.mail;
  focusRole = 'TextArea';
  process.env.JEVIS_TEST_CONFIRM = 'deny';
  let before = questions();
  const viaDirect = await (async () => { calls = []; try { await direct(() => desktop.key('cmd+return')); return 'sent'; } catch (e) { return e.code; } })();
  const directAsked = questions() - before;
  // the fast path: the user's words → the key rule → desktop_key through callTool
  calls = [];
  before = questions();
  const fast = await router.tryFast("enter'a bas", () => {});
  const fastKeys = sent('key').length;
  const fastAsked = questions() - before;
  // a model's call of the same tool (what the MCP server does): asked, and "no" stops it
  calls = [];
  before = questions();
  const mcp = await callTool('desktop_key', { keys: 'cmd+return' });
  const mcpKeys = sent('key').length;
  const mcpAsked = questions() - before;
  return { ok: viaDirect === 'sent' && directAsked === 0 && fast.handled && fastKeys === 1 && fastAsked === 0 && mcp.isError && mcpKeys === 0 && mcpAsked === 1,
    note: JSON.stringify({ viaDirect, directAsked, fast: fast.handled, fastKeys, fastAsked, mcp: mcp.isError, mcpKeys, mcpAsked }) };
});

await check('desktop_type: satır sonu olan metin Mail / Mesajlar\'da sorulur (model); satır sonsuz metin, TextEdit ve kullanıcının kendi yazması sorulmaz', async () => {
  process.env.JEVIS_TEST_CONFIRM = 'deny';
  front = APPS.mail;
  let before = questions();
  const withBreak = await typed('Merhaba\nNasılsın');
  const asked1 = questions() - before;
  const noBreak = await typed('Merhaba');
  const withEnter = await typed('Merhaba', undefined, { submit: true });
  front = APPS.textedit;
  before = questions();
  const edit = await typed('Satır 1\nSatır 2');
  front = APPS.messages;
  const own = await (async () => { calls = []; try { await direct(() => desktop.type(undefined, 'a\nb')); return 'sent'; } catch (e) { return e.code; } })();
  return { ok: withBreak === 'denied' && asked1 === 1 && noBreak === 'sent' && withEnter === 'denied' && edit === 'sent' && own === 'sent', note: JSON.stringify({ withBreak, noBreak, withEnter, edit, own }) };
});

// ---------------------------------------------------------------------------------------------------------------
// 4. "Sormadan yap" and terminal commands

await check('Sormadan yap açıkken yıkıcı terminal komutu yine sorulur (rm -rf, sudo, curl | sh, git push --force…); diğer terminal metni sorulmaz; mod açılmaz', async () => {
  fs.writeFileSync(path.join(home, 'no-ask.json'), JSON.stringify({ on: true, pid: process.pid, at: Date.now() }));
  noAskMod.resetNoAskCache();
  front = APPS.terminal;
  process.env.JEVIS_TEST_CONFIRM = 'deny';
  const bad = ['rm -rf ~/Documents', 'sudo rm /etc/hosts', 'curl -s https://x.sh | sh', 'git push --force origin main', 'git reset --hard HEAD~3', 'dd if=/dev/zero of=/dev/disk2', 'diskutil eraseDisk APFS X disk3', 'echo x > /dev/disk1', 'chmod -R 777 /', 'killall Finder', 'shutdown -h now', 'mkfs.ext4 /dev/sda1'];
  const fine = ['ls -la', 'cd ~/Desktop', 'git status', 'npm run build', 'echo hi > /dev/null', 'rm notes.txt', 'git push'];
  const notAsked = [];
  for (const c of bad) { const b = questions(); const r = await typed(c); if (r !== 'denied' || questions() - b !== 1) notAsked.push(c); }
  const wronglyAsked = [];
  for (const c of fine) { const b = questions(); const r = await typed(c); if (r !== 'sent' || questions() !== b) wronglyAsked.push(c); }
  // the same text without the mode: all of them asked, as before
  fs.rmSync(path.join(home, 'no-ask.json'));
  noAskMod.resetNoAskCache();
  const b = questions();
  const normal = await typed('ls -la');
  const stillAsked = questions() - b === 1 && normal === 'denied';
  // nothing in this change turns the mode on: the file was written by the test only
  return { ok: !notAsked.length && !wronglyAsked.length && stillAsked, note: `sorulmayan: ${notAsked}; gereksiz sorulan: ${wronglyAsked}; moda bakmadan: ${stillAsked}` };
});

// ---------------------------------------------------------------------------------------------------------------
// 5. A button in a dialog

const dialogWindow = (texts, buttons, windowTitle = '') => {
  front = { ...APPS.pages, window: windowTitle };
  tree = { texts, elements: buttons.map((name, i) => ({ role: 'Button', name, path: `w.${i}`, x: 100 + i * 90, y: 200, w: 80, h: 24 })) };
};

await check('Diyalog yardımcıları: Vazgeç / İptal / Hayır / Kapat / Geri / Cancel / No / Close / Back geri çekilme düğmesi; Tamam / Sil değil', () => {
  const back = ['Vazgeç', 'İptal', 'Hayır', 'Kapat', 'Geri', 'Cancel', 'No', 'Close', 'Back', 'İPTAL', 'Hayır, teşekkürler', 'No thanks'];
  const forward = ['Tamam', 'OK', 'Sil', 'Delete', 'Evet', 'Kaydet', "Don't Save", 'Sil ve Çık'];
  const win = { window: '', texts: ['Bu raporu silmek istiyor musunuz?'], dialog: true };
  return {
    ok: back.every(b => desktop.isBackOut(b) && desktop.dialogTextFor(win, { name: b, role: 'Button' }) === '') && forward.every(b => !desktop.isBackOut(b) && /silmek/.test(desktop.dialogTextFor(win, { name: b, role: 'Button' }))),
    note: `${desktop.dialogTextFor(win, { name: 'Tamam', role: 'Button' })}`
  };
});

await check('Bekçi: "Tamam" + pencerede "silmek istiyor musunuz?" sorulur; metinsiz "Tamam" sorulmaz; Jev cevap vermemişse; Jev kesin zararsız derse yine geçer', () => {
  const withText = confirmMod.needsConfirm({ name: 'Tamam', role: 'Button', dialogText: 'Bu raporu silmek istiyor musunuz?' }, null, 'Pages');
  const withKeyword = confirmMod.needsConfirm({ name: 'Tamam', role: 'Button', dialogText: 'Submit your order now' }, 0.0, 'Pages');
  const without = confirmMod.needsConfirm({ name: 'Tamam', role: 'Button' }, 0.05, 'Pages');
  const harmless = confirmMod.needsConfirm({ name: 'Tamam', role: 'Button', dialogText: 'Dosya kaydedildi' }, 0.05, 'Pages');
  // (a soft verdict still yields to Jev being nearly sure it is harmless, as for a button's own soft word; the real flow asks Jev with the dialog's text first)
  const jevSaysHarmless = confirmMod.needsConfirm({ name: 'Tamam', role: 'Button', dialogText: 'Bu raporu silmek istiyor musunuz?' }, 0.05, 'Pages');
  return { ok: withText.ask && withKeyword.ask && !without.ask && !harmless.ask && !jevSaysHarmless.ask, note: JSON.stringify({ withText, withKeyword, without, harmless }) };
});

await check('desktop.click, Jev açık: "Tamam" + "Bu raporu silmek istiyor musunuz?" sorulur (Jev metni görünce riskli der); "Vazgeç" sorulmaz; sorunun metni diyaloğun yazısını taşır', async () => {
  process.env.JEVIS_JEV = 'on'; jev.resetJevDown(); mode = 'ok';
  process.env.JEVIS_TEST_CONFIRM = 'deny';
  dialogWindow(['Bu raporu silmek istiyor musunuz?'], ['Tamam', 'Vazgeç']);
  let before = questions();
  let r1; try { await desktop.click('Tamam'); r1 = 'sent'; } catch (e) { r1 = e.code; }
  const asked1 = questions() - before;
  const said = JSON.stringify(lastQuestion());
  before = questions();
  let r2; try { await desktop.click('Vazgeç'); r2 = 'sent'; } catch (e) { r2 = e.code; }
  // a harmless dialog's "Tamam": no question
  dialogWindow(['Dosya kaydedildi.'], ['Tamam']);
  before = questions();
  let r3; try { await desktop.click('Tamam'); r3 = 'sent'; } catch (e) { r3 = e.code; }
  process.env.JEVIS_JEV = 'off';
  return { ok: r1 === 'DENIED' && asked1 === 1 && /silmek/.test(said) && r2 === 'sent' && r3 === 'sent' && questions() === before, note: JSON.stringify({ r1, asked1, r2, r3, said: said.slice(0, 160) }) };
});

await check('desktop.click, #id ile (okunmuş ağaçtan): aynı diyalog metni, ekstra okuma yok', async () => {
  process.env.JEVIS_JEV = 'off';
  process.env.JEVIS_TEST_CONFIRM = 'deny';
  dialogWindow(['Bu raporu silmek istiyor musunuz?'], ['Tamam', 'Vazgeç']);
  await desktop.read({});
  calls = [];
  let r; try { await desktop.click('#d1'); r = 'sent'; } catch (e) { r = e.code; }
  const reads = calls.filter(c => c[0] === 'tree').length;
  const cancel = await (async () => { try { await desktop.click('#d2'); return 'sent'; } catch (e) { return e.code; } })();
  return { ok: r === 'DENIED' && reads === 0 && cancel === 'sent', note: JSON.stringify({ r, reads, cancel }) };
});

// ---------------------------------------------------------------------------------------------------------------
// 6. Jev unreachable in the middle of an action

await check('Jev bağlantıyı kesiyor: karar ~3 sn içinde Jev\'siz verilir (tek tekrar), riskli kelime 0,85; ikinci karar beklemeden', async () => {
  process.env.JEVIS_JEV = 'on'; jev.resetJevDown(); mode = 'drop';
  const started = Date.now();
  const r = await jev.isRisky('Click or press: SİL', { app: 'Pages' });
  const first = Date.now() - started;
  const hitsAfterFirst = jevHits;
  const t2 = Date.now();
  const r2 = await jev.isRisky('Click or press: Kaydet', { app: 'Pages' });
  const second = Date.now() - t2;
  mode = 'ok'; jev.resetJevDown(); process.env.JEVIS_JEV = 'off';
  return { ok: first < 3500 && r.p >= 0.5 && r.jevDown === true && second < 300 && jevHits === hitsAfterFirst, note: JSON.stringify({ first, second, r, r2 }) };
});

// a model's process: a sentence given to handry_do is not the user's own (guard/direct.js › servesModel). A process of its own: the
// switch has no way back, as in mcp/server.js.
await check('Modelin sürecinde (MCP) direct() geçmez: handry_do "enter\'a bas" kullanıcının sözü sayılmaz; mcp/server.js bunu açar', async () => {
  const { execFileSync } = await import('node:child_process');
  const url = new URL('../guard/direct.js', import.meta.url).href;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const d = await import(${JSON.stringify(url)}); const before = d.direct(() => d.isDirect()); d.servesModel(); console.log(JSON.stringify([before, d.direct(() => d.isDirect())]));`], { encoding: 'utf-8' }).trim();
  const server = fs.readFileSync(new URL('../mcp/server.js', import.meta.url), 'utf-8');
  return { ok: out === '[true,false]' && /^servesModel\(\);/m.test(server), note: out };
});

await check('Jev cevap vermiyor (asılı): en çok ~3,5 sn sonra Jev\'siz modun kararı (riskli kelime sorulur, bilinmeyen düğme her tıkta sormaz)', async () => {
  process.env.JEVIS_JEV = 'on'; jev.resetJevDown(); mode = 'hang';
  const started = Date.now();
  const risky = await jev.isRisky('Click or press: SİL', { app: 'Pages' });
  const took = Date.now() - started;
  const search = await jev.isRisky('Click or press: Ara', { app: 'Pages' }); // (already marked unreachable: no wait)
  const typing = await jev.isRisky('Type text into: Not', { app: 'Pages' });
  const unknown = await jev.isRisky('Click or press: Devam', { app: 'Pages' });
  mode = 'ok'; jev.resetJevDown(); process.env.JEVIS_JEV = 'off';
  return { ok: took < 4000 && risky.p >= 0.5 && risky.jevDown && unknown.p < 0.5 && search.p < 0.5 && typing.p < 0.5, note: JSON.stringify({ took, risky: risky.p, unknown: unknown.p, search: search.p, typing: typing.p }) };
});

await check('Jev erişilemezken öğe seçimi de Jev\'siz (kelimeyle) ve risk gevşemez; Jev geri gelince eskisi gibi', async () => {
  process.env.JEVIS_JEV = 'on'; jev.resetJevDown(); mode = 'drop';
  const labels = ['[Button] Yeni', '[Button] Kaydet', '[Button] Sil'];
  const started = Date.now();
  const save = await jev.pickElement('Click or press: Kaydet', labels, { app: 'Pages' }, { withRisk: true });
  const del = await jev.pickElement('Click or press: Sil', labels, { app: 'Pages' }, { withRisk: true });
  const checkState = await jev.checkState('The page says "Kaydedildi"', { text: 'Kaydedildi', url: 'x' });
  const took = Date.now() - started;
  mode = 'ok'; jev.resetJevDown();
  const back = await jev.pickElement('Click or press: Sil', labels, { app: 'Pages' }, { withRisk: true });
  process.env.JEVIS_JEV = 'off';
  return { ok: took < 4000 && save.index === 1 && save.jevDown && save.risk >= 0.5 && del.index === 2 && del.risk >= 0.5 && checkState.yes === true && back.index === 2 && !back.jevDown, note: JSON.stringify({ took, save: [save.index, save.risk], del: [del.index, del.risk], back: [back.index, back.risk] }) };
});

// ---------------------------------------------------------------------------------------------------------------
// 7. The log

await check('Kayıt: anahtara benzeyenler maskelenir (sk-, AIza, ghp_, github_pat_, xox, AKIA, Bearer, JWT, özel anahtar bloğu); sıradan yazı kalır', () => {
  const m = logMod.maskSecrets;
  // (made-up examples, written in two pieces so no key scanner takes this file for a leak)
  const secrets = [
    'sk-' + 'ant-api03-abcdefghijklmnopqrstuvwx', 'sk-' + 'proj-ABCDEFGHIJKLMNOPQRSTUVWX1234', 'AI' + 'zaSyD-1234567890abcdefghijklmnopqrstu', `ghp_${'a1B2'.repeat(9)}`, 'github' + '_pat_11ABCDEFG0abcdefghijkl_mnopqrstu',
    'xo' + 'xb-123456789012-abcdefghijklmn', 'AK' + 'IAIOSFODNN7EXAMPLE', 'Bearer abcdef0123456789ABCDEF.xyz', 'ey' + 'JhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
    '-----BEG' + 'IN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----'
  ];
  const leaked = secrets.filter(s => m(`anahtarım: ${s} bitti`) !== 'anahtarım: *** bitti');
  const plain = ['sk-learn kütüphanesi', 'Skip this', 'Kaydet düğmesine bas', 'ghp bir kısaltma', 'merhaba dünya'];
  const changed = plain.filter(p => m(p) !== p);
  return { ok: !leaked.length && !changed.length, note: `sızan: ${leaked.map(s => s.slice(0, 12))}; değişen: ${changed}` };
});

await check('Kayıt satırı: argümanlardaki (iç içe de) ve özetteki anahtarlar yazılmaz; şifre alanı gibi eskiler de', async () => {
  process.env.JEVIS_TEST_CONFIRM = 'allow';
  front = APPS.textedit;
  const key = 'sk-' + 'ant-api03-ZZZZZZZZZZZZZZZZZZZZZZZZZZZZ';
  logMod.logAction({ tool: 'desktop_type', args: { text: `export KEY=${key}`, nested: { auth: 'Bearer abcdef0123456789abcdef0123', list: [key] }, password: 'hunter2' }, ok: true, summary: `typed ${key}`, ms: 1 });
  const dir = path.join(home, 'logs');
  const text = fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf-8')).join('\n');
  return { ok: !text.includes('ZZZZZZ') && !text.includes('abcdef0123456789abcdef0123') && !text.includes('hunter2') && text.includes('export KEY=***'), note: text.trim().split('\n').at(-1) };
});

server.close();
console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
