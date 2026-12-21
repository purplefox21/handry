// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Fixed commands, wrong and missing ones (21 December 2026), decisions only:
//   1. "rapor.pdf'yi aç" / "main.py aç" are files, never web_open; "github.com aç", "claude.ai", "example.com.tr" are sites;
//   2. "yenile" / "geri git" / "ileri git" / "yeni sekme" go only to an app where ⌘R / ⌘[ / ⌘T mean that (⌘R is Reply
//      in Mail); the sentence says nothing to a front app that is no such app: the brain gets it;
//   3. "yakınlaştır", "uzaklaştır", "normal boyut", "zoom in" … are ⌘= ⌘- ⌘0 (repeatable, loopable), not the big cursor,
//      not "pencereyi büyüt", and not when the front app's profile has its own zoom;
//   4. "bir sayfa aşağı" scrolls about 85 % of the front window's height (800 px when it isn't known);
//   5. a scroll that changed nothing says so on the bar (no extra read);
//   6. "type reply to Anna and send it" is a job for the brain; "type: …" and quoted text stay literal;
//   7. other wrong sentences found by trying 100+ everyday commands ("full screen" was the volume, "videoyu oynat" was
//      Spotify, "select all and copy" pressed a control named "all and copy", "youtube'da lofi aç" lost the "lofi", …).
// A made-up Mac in a throwaway home, no Jev (JEVIS_JEV=off), stand-in tools: nothing is opened, clicked or pressed.
// Usage: node tests/commands-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-commands-'));
const HOMEDIR = path.join(root, 'home');
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_INDEX_HOME = HOMEDIR;
process.env.JEVIS_APP_DIRS = path.join(root, 'Applications');
process.env.JEVIS_CLAUDE_PROJECTS_DIR = path.join(HOMEDIR, '.claude', 'projects');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';

const mk = p => fs.mkdirSync(p, { recursive: true });
const APPS = [['Safari', 'com.apple.Safari'], ['Google Chrome', 'com.google.Chrome'], ['Arc', 'company.thebrowser.Browser'], ['Firefox', 'org.mozilla.firefox'], ['Finder', 'com.apple.finder'],
  ['Mail', 'com.apple.mail'], ['Notes', 'com.apple.Notes'], ['Terminal', 'com.apple.Terminal'], ['Spotify', 'com.spotify.client'], ['Preview', 'com.apple.Preview'],
  ['DaVinci Resolve', 'com.blackmagic-design.DaVinciResolve'], ['System Settings', 'com.apple.systempreferences'], ['Calculator', 'com.apple.calculator']];
for (const [name, id] of APPS) {
  mk(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents'));
  fs.writeFileSync(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents', 'Info.plist'), `<?xml version="1.0"?><plist><dict><key>CFBundleIdentifier</key>\n<string>${id}</string></dict></plist>`);
}
for (const d of ['Desktop/gezi', 'Documents', 'Downloads']) mk(path.join(HOMEDIR, d));

const computer = await import('../core/computer.js');
const quick = await import('../core/quick.js');
const router = await import('../core/router.js');
const profiles = await import('../core/profiles.js');
const webaddress = await import('../core/webaddress.js');
const appkeys = await import('../core/appkeys.js');

let passed = 0;
let total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 40).join('\n            ')}` : ''}`);
}

const F = (app, bundleId, extra = {}) => ({ app, bundleId, pid: 7, window: 'w', bounds: { X: 0, Y: 25, Width: 1400, Height: 1000 }, ...extra });
const SAFARI = F('Safari', 'com.apple.Safari');
const CHROME = F('Google Chrome', 'com.google.Chrome');
const ARC = F('Arc', 'company.thebrowser.Browser');
const FIREFOX = F('Firefox', 'org.mozilla.firefox');
const FINDER = F('Finder', 'com.apple.finder');
const MAIL = F('Mail', 'com.apple.mail');
const NOTES = F('Notes', 'com.apple.Notes');
const TERMINAL = F('Terminal', 'com.apple.Terminal');
const SPOTIFY = F('Spotify', 'com.spotify.client');
const PREVIEW = F('Preview', 'com.apple.Preview');
const DAVINCI = F('DaVinci Resolve', 'com.blackmagic-design.DaVinciResolve');
const HANDRY = F('Handry', 'studio.purpfox.foxie');

const q = (text, front) => quick.quickStep(text, front === undefined ? { front: null } : { front });
const bad = [];
const expect = (cond, msg) => { if (!cond) bad.push(msg); };
const show = r => (r ? `${r.route} ${JSON.stringify(r.args)}` : 'kural yok');

/** Stand-in tools: every call is written down; an opened app comes to the front; results can be told what to say. */
function fakeTools(front, { say = {} } = {}) {
  const t = { calls: [], front };
  t.callTool = async (name, args) => {
    t.calls.push({ name, args });
    if (name === 'desktop_open_app') t.front = { app: args.name, bundleId: APPS.find(([n]) => n === args.name)?.[1] || 'x', pid: 9, window: '', bounds: t.front?.bounds };
    return { content: [{ type: 'text', text: say[name] || `ok ${name}` }] };
  };
  t.frontmost = async () => t.front;
  return t;
}
async function run(text, front, opts) {
  const tools = fakeTools(front, opts);
  router.useFakes(tools);
  try { return { out: await router.tryFast(text, () => {}), calls: tools.calls }; } finally { router.useFakes(null); }
}
/** Several commands one after another in the same fake Mac (for "bir daha", "biraz daha"). */
async function runAll(texts, front, opts) {
  const tools = fakeTools(front, opts);
  router.useFakes(tools);
  const outs = [];
  try { for (const t of texts) { profiles.forgetFront(); outs.push(await router.tryFast(t, () => {})); } } finally { router.useFakes(null); }
  return { outs, calls: tools.calls };
}
const keys = calls => calls.filter(c => c.name === 'desktop_key').map(c => c.args.keys);

try {
  await check('Dizin uydurma Mac\'ten kuruluyor; "rapor.pdf" dizindeki bir dosya', async () => {
    await computer.buildIndex({ reason: 'test' });
    const file = path.join(process.env.JEVIS_HOME, 'computer.json');
    const index = JSON.parse(fs.readFileSync(file, 'utf8'));
    index.recent = [{ name: 'rapor.pdf', path: '~/Documents/rapor.pdf' }, { name: 'Sunum Taslağı.key', path: '~/Documents/Sunum Taslağı.key' }];
    fs.writeFileSync(file, JSON.stringify(index));
    computer.resetIndex();
    return { ok: computer.getIndex().apps.length === APPS.length && computer.getIndex().recent.length === 2, note: `${computer.getIndex().apps.length} uygulama` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 1. A dotted name: a site or a file

  await check('1. Adres mi dosya mı: gerçek alan adı site; dosya uzantısı dosya (.py .sh .md .pl .rs .zip .mov .app dosya, "site/sayfa" ya da http(s):// dersen site)', async () => {
    const SITES = [['github.com'], ['example.com.tr'], ['x.com'], ['claude.ai'], ['handry.purpfox.studio'], ['news.ycombinator.com'], ['bbc.co.uk'], ['openai.com'], ['192.168.1.1'], ['localhost.dev'],
      ['main.py sitesini'], ['readme.md sayfasını'], ['build.sh sitesi'], ['https://main.py'], ['http://rapor.pdf'], ['notes.app sitesine'], ['rapor.zip web sitesini'], ['go.dev'], ['stripe.io']];
    const FILES = ['rapor.pdf', 'main.py', 'index.html', 'notlar.txt', 'fatura.xlsx', 'logo.png', 'script.sh', 'README.md', 'tablo.csv', 'arsiv.zip', 'video.mov', 'Notes.app', 'parser.rs', 'kitap.pl', 'App.swift', 'main.cc', 'foo.xyzq',
      'sunum.pptx', 'kod.js', 'veri.json', 'ders.mp3', 'resim.jpeg', 'libfoo.so'];
    for (const [s] of SITES) { const a = webaddress.addressIn(s.startsWith('http') ? s : `${s} aç`); expect(a?.kind === 'site', `site olmalıydı: "${s}" → ${JSON.stringify(a)}`); }
    for (const f of FILES) { const a = webaddress.addressIn(`${f} aç`); expect(a?.kind === 'file', `dosya olmalıydı: "${f}" → ${JSON.stringify(a)}`); }
    // not an address at all: numbers, versions, abbreviations
    for (const n of ['5.5 saniye ileri git', 'v2.0.1 sürümünü aç', '3.14 yaz', 'e.g. open it']) { const a = webaddress.addressIn(n); expect(!a || a.kind === 'file', `site sayılmamalıydı: "${n}" → ${JSON.stringify(a)}`); }
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${SITES.length} site, ${FILES.length} dosya` };
  });

  await check('1. quickStep: "rapor.pdf\'yi aç" / "main.py aç" web_open olmaz; dizinde bulunan dosya open_item, bulunmayan beyne; siteler web_open', async () => {
    bad.length = 0;
    const SITE = [['github.com aç', 'github.com'], ["github.com'a git", 'github.com'], ['example.com.tr\'yi aç', 'example.com.tr'], ["x.com'u aç", 'x.com'], ['claude.ai aç', 'claude.ai'], ['open claude.ai', 'claude.ai'],
      ['handry.purpfox.studio aç', 'handry.purpfox.studio'], ['main.py sitesini aç', 'main.py'], ['go to github.com', 'github.com'], ['visit example.com.tr', 'example.com.tr'], ['open https://main.py', 'https://main.py']];
    for (const [s, url] of SITE) { const r = q(s); expect(r?.route === 'web_open' && r.args.url === url, `"${s}" → ${show(r)}`); }
    // a file the index knows: open_item
    for (const [s, name] of [["rapor.pdf'yi aç", 'rapor.pdf'], ['rapor.pdf aç', 'rapor.pdf'], ['open rapor.pdf', 'rapor.pdf'], ['rapor.pdf dosyasını aç', 'rapor.pdf']]) {
      const r = q(s);
      expect(r?.route === 'open_item' && r.args.kind === 'file' && r.args.name === name, `bilinen dosya: "${s}" → ${show(r)}`);
    }
    // files the index doesn't know: never a site (the brain finds them)
    for (const s of ["main.py aç", "index.html dosyasını aç", "notlar.txt'yi aç", 'fatura.xlsx aç', "logo.png'yi aç", 'open main.py', 'open the file report.docx', 'script.sh aç', 'README.md aç', 'arsiv.zip aç', 'video.mov aç', 'Notes.app aç', 'foo.xyzq aç']) {
      const r = q(s);
      expect(!r || !['web_open', 'web_search'].includes(r.route), `site açmamalıydı: "${s}" → ${show(r)}`);
    }
    // the same through the router (Jev off): none of them goes down the fast path as a site
    for (const s of ["main.py aç", "rapor.pdf'yi aç".replace('rapor', 'yok-dosya'), 'open main.py']) {
      const d = await router.classify(s);
      expect(!(router.goesFast(d) && d.route === 'web_open'), `router: "${s}" → ${d.route}`);
    }
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${SITE.length} site, 4 bilinen dosya, 13 bilinmeyen dosya` };
  });

  await check('1. Uçtan uca (uydurma araçlar): "rapor.pdf\'yi aç" files_open, tarayıcı açılmaz; "main.py aç" hiçbir şey açmaz (beyne); "github.com aç" tarayıcıda', async () => {
    const a = await run("rapor.pdf'yi aç", FINDER);
    const b = await run('main.py aç', FINDER);
    const c = await run('github.com aç', FINDER);
    const ok = a.out.handled && a.calls.length === 1 && a.calls[0].name === 'files_open' && a.calls[0].args.path === '~/Documents/rapor.pdf'
      && !b.out.handled && !b.calls.length
      && c.out.handled && c.calls.some(x => x.name === 'browser_open' && x.args.url === 'github.com');
    return { ok, note: [a, b, c].map(r => `${r.calls.map(x => `${x.name}(${x.args.url || x.args.path || ''})`).join(' ') || 'araç yok'} · ${r.out.handled ? r.out.text : 'beyne'}`).join('\n') };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 2. Keys that mean something only in some apps

  await check('2. "yenile / geri git / ileri git / yeni sekme / sonraki sekme": tarayıcılarda tuş; Mail ve Notlar\'da beyin; Finder\'da sadece geri / ileri / yeni sekme', async () => {
    bad.length = 0;
    const WANT = {
      'yenile': 'cmd+r', 'sayfayı yenile': 'cmd+r', 'yeniden yükle': 'cmd+r', 'reload': 'cmd+r', 'refresh': 'cmd+r', 'reload the page': 'cmd+r',
      'geri git': 'cmd+[', 'geri dön': 'cmd+[', 'geriye dön': 'cmd+[', 'önceki sayfaya git': 'cmd+[', 'go back': 'cmd+[',
      'ileri git': 'cmd+]', 'ileriye git': 'cmd+]', 'sonraki sayfaya git': 'cmd+]', 'go forward': 'cmd+]',
      'yeni sekme': 'cmd+t', 'yeni sekme aç': 'cmd+t', 'new tab': 'cmd+t', 'open a new tab': 'cmd+t',
      'sonraki sekme': 'ctrl+tab', 'önceki sekme': 'ctrl+shift+tab', 'next tab': 'ctrl+tab', 'kapattığım sekmeyi geri aç': 'cmd+shift+t', 'reopen closed tab': 'cmd+shift+t'
    };
    for (const browser of [SAFARI, CHROME, ARC, FIREFOX]) {
      for (const [s, k] of Object.entries(WANT)) { const r = q(s, browser); expect(r?.route === 'window_action' && r.args.keys === k && !r.args.app, `${browser.app}: "${s}" → ${show(r)}`); }
    }
    // Mail, Notes, Spotify, Preview, Calculator: ⌘R is Reply, ⌘T is nothing or something else: the brain
    for (const app of [MAIL, NOTES, SPOTIFY, PREVIEW]) {
      for (const s of Object.keys(WANT)) { const r = q(s, app); expect(r === null, `${app.app}: "${s}" olmamalıydı → ${show(r)}`); }
    }
    // Finder: back / forward / new tab / tab switching yes, reload no
    for (const [s, k] of [['geri git', 'cmd+['], ['ileri git', 'cmd+]'], ['go back', 'cmd+['], ['yeni sekme', 'cmd+t'], ['sonraki sekme', 'ctrl+tab']]) { const r = q(s, FINDER); expect(r?.args?.keys === k, `Finder: "${s}" → ${show(r)}`); }
    for (const s of ['yenile', 'sayfayı yenile', 'reload', 'kapattığım sekmeyi geri aç']) { const r = q(s, FINDER); expect(r === null, `Finder: "${s}" olmamalıydı → ${show(r)}`); }
    // Terminal: new tab and switching yes; reload / back no
    for (const [s, k] of [['yeni sekme', 'cmd+t'], ['sonraki sekme', 'ctrl+tab']]) { const r = q(s, TERMINAL); expect(r?.args?.keys === k, `Terminal: "${s}" → ${show(r)}`); }
    for (const s of ['yenile', 'geri git']) { const r = q(s, TERMINAL); expect(r === null, `Terminal: "${s}" olmamalıydı → ${show(r)}`); }
    // System Settings has back / forward of its own
    expect(q('geri git', F('System Settings', 'com.apple.systempreferences'))?.args?.keys === 'cmd+[', 'Sistem Ayarları geri');
    return { ok: !bad.length, note: bad.length ? bad.slice(0, 25).join('\n') : `${Object.keys(WANT).length} cümle × 4 tarayıcı, 4 uygulama, Finder, Terminal` };
  });

  await check('2. Ön uygulama bilinmiyorsa beyin; Handry\'nin çubuğu öndeyse arkadaki uygulama sayılır; "Chrome\'da yeni sekme aç" ön uygulamaya bakmaz; "Notlar\'da yeni sekme aç" beyne', async () => {
    bad.length = 0;
    expect(q('yenile', null) === null, 'ön uygulama yok: yenile');
    expect(q('geri git', undefined) === null, 'ctx.front verilmedi: geri git');
    // Handry's bar in front: the browser behind it
    profiles.forgetFront();
    profiles.noteFront(SAFARI);
    expect(q('yenile', HANDRY)?.args?.keys === 'cmd+r', `çubuk önde, arkada Safari → ${show(q('yenile', HANDRY))}`);
    profiles.forgetFront();
    profiles.noteFront(MAIL);
    expect(q('yenile', HANDRY) === null, 'çubuk önde, arkada Mail');
    profiles.forgetFront();
    expect(q('yenile', HANDRY) === null, 'çubuk önde, arkada bilinen yok');
    // an app named in the sentence
    const named = q("Chrome'da yeni sekme aç", MAIL);
    expect(named?.route === 'window_action' && named.args.keys === 'cmd+t' && named.args.app === 'Google Chrome', `Chrome'da (Mail önde) → ${show(named)}`);
    expect(q("Notlar'da yeni sekme aç", SAFARI) === null, `Notlar'da (Safari önde) → ${show(q("Notlar'da yeni sekme aç", SAFARI))}`);
    expect(q('open a new tab in Chrome', null)?.args?.app === 'Google Chrome', 'open a new tab in Chrome');
    // keys that need no app
    for (const s of ['sekmeyi kapat', 'yeni pencere aç', 'kaydet', 'kopyala', 'tam ekran yap']) expect(q(s, MAIL), `Mail önde: "${s}" yine kural`);
    // the table itself
    expect(appkeys.keyFits('cmd+r', { bundleId: 'com.google.Chrome.canary' }) && !appkeys.keyFits('cmd+r', { bundleId: 'com.apple.mail' }) && appkeys.keyFits('cmd+space', null), 'tablo');
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : 'tamam' };
  });

  await check('2. Uçtan uca (uydurma araçlar): Safari önde "yenile" ⌘R; Mail önde hiçbir şey basılmaz (beyne); karar öndeki uygulamaya göre, yeniden sorulur', async () => {
    const a = await run('yenile', SAFARI);
    const b = await run('yenile', MAIL);
    const c = await run('geri git', FINDER);
    const d = await run('sayfayı yenile', FINDER);
    const ok = a.out.handled && keys(a.calls).join() === 'cmd+r' && a.out.via === 'rules'
      && !b.out.handled && !b.calls.length
      && c.out.handled && keys(c.calls).join() === 'cmd+[' && !d.out.handled && !d.calls.length;
    return { ok, note: [a, b, c, d].map(r => `${keys(r.calls).join() || 'tuş yok'} · ${r.out.handled ? r.out.text : 'beyne'}`).join('\n') };
  });

  await check('2. Çalışırken de bakılır: Jev\'in seçtiği pencere eylemi (window_how) Mail önde basılmaz; zincirde önceki adım uygulamayı değiştirdiyse yeniden bakılır', async () => {
    router.useFakes(fakeTools(MAIL));
    const jevChoice = { route: 'window_action', confidence: 1, intent: 'do_now', answers: { window_how: { choice: 'reload' } }, ms: 0 };
    let mail, safari;
    try { mail = await router.tryFast('sayfayı bir yenileyiver', () => {}, { decision: jevChoice }); } finally { router.useFakes(null); }
    const t2 = fakeTools(SAFARI);
    router.useFakes(t2);
    try { safari = await router.tryFast('sayfayı bir yenileyiver', () => {}, { decision: jevChoice }); } finally { router.useFakes(null); }
    // a chain: Safari in front, "Spotify'ı aç, sonra yenile": after Spotify opens, ⌘R must not be pressed
    const chain = await run("Spotify'ı aç, sonra yenile", SAFARI);
    const chain2 = await run("Safari'yi aç, sonra yenile", SAFARI);
    const ok = !mail.handled && safari.handled && keys(t2.calls).join() === 'cmd+r'
      && !chain.out.handled && !keys(chain.calls).length && chain.calls.some(c => c.name === 'desktop_open_app')
      && chain2.out.handled && keys(chain2.calls).join() === 'cmd+r';
    return { ok, note: `Mail: ${mail.handled} · Safari: ${safari.handled} ${keys(t2.calls)} · zincir Spotify: ${chain.out.handled} ${keys(chain.calls)} · zincir Safari: ${chain2.out.handled} ${keys(chain2.calls)}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 3. Zoom

  await check('3. Yakınlaştır / uzaklaştır / normal boyut (TR + EN): window_action ⌘= ⌘- ⌘0, miktar ve tekrar; "imleci büyüt" imleç, "pencereyi büyüt" pencere', async () => {
    bad.length = 0;
    const IN = ['yakınlaştır', 'yakınlaş', 'biraz yakınlaş', 'biraz yakınlaştır', 'biraz daha yakınlaştır', 'ekranı yakınlaştır', 'yakınlaştırsana', 'yakınlaştırır mısın', 'zoom yap', 'zoom in', 'zoom in a bit', 'zoom in a little', 'please zoom in',
      'yazıyı büyüt', 'yazı boyutunu büyüt', 'sayfayı biraz büyüt', 'make the text bigger', 'make the font larger'];
    const OUT = ['uzaklaştır', 'uzaklaş', 'biraz uzaklaş', 'biraz uzaklaştır', 'uzaklaştırır mısın', 'zoom out', 'zoom out a bit', 'yazıyı küçült', 'make the text smaller', 'görüntüyü küçült'];
    const RESET = ['normal boyut', 'normal boyuta getir', 'gerçek boyut', 'gerçek boyuta getir', 'varsayılan boyut', 'actual size', 'reset zoom', 'reset the zoom', 'default zoom', 'zoom to normal', 'yakınlaştırmayı sıfırla', 'boyutu sıfırla'];
    for (const s of IN) { const r = q(s, SAFARI); expect(r?.route === 'window_action' && r.args.keys === 'cmd+plus' && !r.args.arrange, `yakın: "${s}" → ${show(r)}`); }
    for (const s of OUT) { const r = q(s, SAFARI); expect(r?.route === 'window_action' && r.args.keys === 'cmd+minus', `uzak: "${s}" → ${show(r)}`); }
    for (const s of RESET) { const r = q(s, SAFARI); expect(r?.route === 'window_action' && r.args.keys === 'cmd+0', `normal: "${s}" → ${show(r)}`); }
    // amounts
    expect(q('çok yakınlaştır', SAFARI)?.args?.times === 3, 'çok yakınlaştır ×3');
    expect(q('iki kere yakınlaştır', SAFARI)?.args?.times === 2, 'iki kere');
    expect(q('zoom out 3 times', SAFARI)?.args?.times === 3, '3 times');
    expect(q('uzaklaştır', SAFARI)?.args?.times === undefined, 'tek adım');
    // both languages in the answer text
    for (const s of ['yakınlaştır', 'uzaklaştır', 'normal boyut']) { const a = q(s, SAFARI).args; expect(a.tr && a.en && a.tr !== a.en, `iki dil: ${s}`); }
    // not zoom: the big cursor, a window, the volume, the bare size words
    expect(q('imleci büyüt', SAFARI)?.route === 'cursor', `imleci büyüt → ${show(q('imleci büyüt', SAFARI))}`);
    expect(q('imleci küçült', SAFARI)?.route === 'cursor', 'imleci küçült');
    expect(q('pencereyi büyüt', SAFARI)?.args?.arrange === 'tam', `pencereyi büyüt → ${show(q('pencereyi büyüt', SAFARI))}`);
    expect(q('pencereyi küçült', SAFARI)?.args?.arrange === 'kucult', 'pencereyi küçült');
    expect(q('büyüt', SAFARI)?.args?.arrange === 'tam', 'büyüt (tek başına: pencere)');
    for (const s of ['ekranı büyüt', 'ekranı küçült', 'make it bigger', 'bigger', 'büyüt şunu', 'yakınlaştırma', 'don\'t zoom in', 'yakınlaştırma yap', 'neden yakınlaştırdın', 'yarın yakınlaştır', 'zoom toplantısına katıl', "zoom'u aç", 'open Zoom', 'normal boyutta mı']) {
      const r = q(s, SAFARI);
      expect(!r || !['cmd+plus', 'cmd+minus', 'cmd+0'].includes(r.args?.keys) , `zoom sayılmamalıydı: "${s}" → ${show(r)}`);
    }
    for (const s of ['ekranı büyüt', 'ekranı küçült', 'yazıyı büyüt şunu']) expect(!q(s, SAFARI)?.args?.arrange, `pencere büyütmemeliydi: "${s}" → ${show(q(s, SAFARI))}`);
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${IN.length + OUT.length + RESET.length} zoom cümlesi` };
  });

  await check('3. Zoom her uygulamada (ön uygulama gerekmez); profili kendi zoom komutları olan uygulamada (DaVinci) profil cevap verir, genel kural değil', async () => {
    bad.length = 0;
    for (const app of [null, MAIL, NOTES, PREVIEW, FINDER, SAFARI]) expect(q('yakınlaştır', app)?.args?.keys === 'cmd+plus', `${app?.app}: yakınlaştır`);
    const d1 = q('yakınlaştır', DAVINCI);
    const d2 = q('zoom out', DAVINCI);
    expect(d1?.route === 'profile' && d1.args.command === 'zoom_in', `DaVinci: yakınlaştır → ${show(d1)}`);
    expect(d2?.route === 'profile' && d2.args.command === 'zoom_out', `DaVinci: zoom out → ${show(d2)}`);
    // a zoom sentence the profile doesn't know: not ⌘= (Resolve zooms with its own), the brain
    for (const s of ['biraz yakınlaş', 'normal boyut', 'reset zoom', 'make the text bigger', 'zoom in a bit']) { const r = q(s, DAVINCI); expect(!r || r.route === 'profile', `DaVinci: "${s}" genel zoom olmamalıydı → ${show(r)}`); }
    // Handry's bar in front, DaVinci behind it
    profiles.forgetFront();
    profiles.noteFront(DAVINCI);
    expect(q('normal boyut', HANDRY) === null, 'çubuk önde, arkada DaVinci: genel zoom yok');
    profiles.forgetFront();
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : 'tamam' };
  });

  await check('3. Zoom tekrarlanır ve döngüye girer: "bir daha", "biraz daha", "dur diyene kadar yakınlaştır"; tuş adları cmd+plus cmd+minus cmd+0', async () => {
    bad.length = 0;
    expect(quick.REPEATABLE.has('window_action') && quick.CHAINABLE.has('window_action'), 'REPEATABLE / CHAINABLE');
    expect(quick.loopable('window_action', { keys: 'cmd+plus' }) && quick.loopable('window_action', { keys: 'cmd+minus' }), 'döngü: cmd+plus cmd+minus');
    expect(!quick.loopable('window_action', { keys: 'cmd+w' }) && !quick.loopable('window_action', { keys: 'cmd+r' }), 'döngü: cmd+w ve cmd+r hâlâ yasak');
    const loop = q('dur diyene kadar yakınlaştır', SAFARI);
    expect(loop?.route === 'loop' && loop.args.inner === 'yakınlaştır', `döngü → ${show(loop)}`);
    const { outs, calls } = await runAll(['yakınlaştır', 'bir daha', 'iki kere daha', 'biraz daha', 'uzaklaştır'], SAFARI);
    expect(outs.every(o => o.handled), `hepsi yapıldı: ${outs.map(o => `${o.handled}:${o.text}`).join(' | ')}`);
    expect(keys(calls).join() === 'cmd+plus,cmd+plus,cmd+plus,cmd+plus,cmd+plus,cmd+minus', `tuşlar: ${keys(calls)}`);
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : keys(calls).join(' ') };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 4. A page

  await check('4. "bir sayfa aşağı": penceresinin yüksekliğinin ~%85\'i (bilinmiyorsa 800 px); yarım sayfa; yukarı; sınırlar; "sayfayı aşağı kaydır" eskisi gibi 600', async () => {
    bad.length = 0;
    for (const s of ['bir sayfa aşağı', 'bir sayfa aşağı kaydır', 'sayfa aşağı', 'page down', 'scroll down a page', 'one page down', 'tam sayfa aşağı']) {
      const r = q(s); expect(r?.route === 'scroll' && r.args.direction === 'down' && r.args.page === 0.85 && r.args.pixels === 800, `"${s}" → ${show(r)}`);
    }
    for (const s of ['bir sayfa yukarı', 'sayfa yukarı', 'page up', 'bir sayfa yukarı çık']) { const r = q(s); expect(r?.route === 'scroll' && r.args.direction === 'up' && r.args.page === 0.85, `"${s}" → ${show(r)}`); }
    for (const s of ['yarım sayfa aşağı', 'half a page down', 'yarım sayfa yukarı kaydır']) { const r = q(s); expect(r?.route === 'scroll' && r.args.page === 0.4 && r.args.pixels === 400, `"${s}" → ${show(r)}`); }
    expect(!q('sayfayı aşağı kaydır')?.args?.page && q('sayfayı aşağı kaydır')?.args?.pixels === 600, 'sayfayı aşağı kaydır: 600');
    expect(q('biraz aşağı kaydır')?.args?.pixels === 220 && q('çok aşağı kaydır')?.args?.pixels === 1400, 'biraz / çok');
    for (const s of ['bir sayfa daha yaz', 'sayfayı kapat', 'bir sayfa aç', 'sayfa numarası kaç', 'bir sayfa aşağı kaydırma', 'next page']) { const r = q(s); expect(!r || r.route !== 'scroll', `kaydırma olmamalıydı: "${s}" → ${show(r)}`); }
    // run: the window's height known, unknown, too small, too big
    const at = async height => (await run('bir sayfa aşağı', { ...SAFARI, bounds: height === undefined ? undefined : { X: 0, Y: 0, Width: 1400, Height: height } })).calls.find(c => c.name === 'desktop_scroll')?.args;
    const a = await at(1000), b = await at(undefined), c = await at(150), d = await at(9000);
    expect(a?.pixels === 850 && a.direction === 'down', `1000 yüksek → ${JSON.stringify(a)}`);
    expect(b?.pixels === 800, `yükseklik bilinmiyor → ${JSON.stringify(b)}`);
    expect(c?.pixels === 200 && d?.pixels === 3000, `sınırlar → ${JSON.stringify(c)} ${JSON.stringify(d)}`);
    const half = (await run('yarım sayfa yukarı', { ...SAFARI, bounds: { X: 0, Y: 0, Width: 1400, Height: 1000 } })).calls.find(c => c.name === 'desktop_scroll')?.args;
    expect(half?.pixels === 400 && half.direction === 'up', `yarım → ${JSON.stringify(half)}`);
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : '1000 → 850, bilinmiyor → 800, 150 → 200, 9000 → 3000, yarım → 400' };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 5. A scroll that moved nothing

  await check('5. Kaydırma bir şey oynatmadıysa çubuk satırı söyler ("sonuna gelmiş olabilir"), iki dilde, fazladan okuma yok; oynadıysa eskisi gibi', async () => {
    const same = { desktop_scroll: 'Kaydırıldı (down, 600 px) — Safari\nPencerede hiçbir şey değişmedi (aynı öğeler ve metinler).' };
    const sameEn = { desktop_scroll: 'Scrolled (down, 600 px) — Safari\nNothing changed in the window (same controls and texts).' };
    const moved = { desktop_scroll: 'Kaydırıldı (down, 600 px) — Safari\nDeğişenler (+ yeni, − giden, ~ değişen):\n+ [link] Daha fazla' };
    const a = await run('aşağı kaydır', SAFARI, { say: same });
    const b = await run('en alta kaydırma', SAFARI);
    const c = await run('biraz yukarı kaydır', SAFARI, { say: same });
    const d = await run('biraz yukarı kaydır', SAFARI, { say: moved });
    const e = await run('bir sayfa aşağı', SAFARI, { say: same });
    const f = await run('aşağı kaydır', SAFARI, { say: sameEn });
    process.env.JEVIS_LANG = 'en';
    let g;
    try { g = await run('scroll down', SAFARI, { say: sameEn }); } finally { process.env.JEVIS_LANG = 'tr'; }
    const scrolls = r => r.calls.filter(x => x.name === 'desktop_scroll').length;
    const reads = r => r.calls.filter(x => /read|screenshot|look/.test(x.name)).length;
    const ok = a.out.handled && /Kaydırıldı ama bir şey oynamadı \(sonuna gelmiş olabilir\)/.test(a.out.text) && scrolls(a) === 1 && reads(a) === 0 && !a.out.answer
      && !b.out.handled
      && /Kaydırıldı ama bir şey oynamadı/.test(c.out.text) && /^Kaydırıldı: yukarı\.$/.test(d.out.text) && /oynamadı/.test(e.out.text) && /oynamadı/.test(f.out.text)
      && g.out.handled && /Scrolled, but nothing moved/.test(g.out.text);
    return { ok, note: [a, c, d, e, f, g].map(r => r.out.text).join('\n') };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 6. "type …" with a task in it

  await check('6. "type reply to Anna and send it" beyne; "type: …" ve tırnaklı metin yazılır; Türkçe ikizi "şunu yaz Anna\'ya cevap yaz ve gönder" beyne, "şunu yaz: …" yazılır', async () => {
    bad.length = 0;
    const TYPED = [['type hello world', 'hello world'], ['type thanks for your help', 'thanks for your help'], ['type Sincerely, Berat', 'Sincerely, Berat'], ['type: reply to Anna and send it', 'reply to Anna and send it'],
      ['type "reply to Anna and send it"', 'reply to Anna and send it'], ["type 'send it'", 'send it'], ['write: email Bob and send', 'email Bob and send'], ['type: hi and press enter', 'hi and press enter'],
      ['şunu yaz: Anna\'ya cevap yaz ve gönder', "Anna'ya cevap yaz ve gönder"], ['şunu yaz: merhaba nasılsın', 'merhaba nasılsın'], ['şunu yaz merhaba dünya', 'merhaba dünya'], ['"Anna\'ya cevap yaz ve gönder" yaz', "Anna'ya cevap yaz ve gönder"],
      ['şöyle yaz: mail gönder', 'mail gönder'], ['yaz: toplantı notları', 'toplantı notları'], ['type: send', 'send']];
    for (const [s, text] of TYPED) { const r = q(s); expect(r?.route === 'type_text' && r.args.text === text, `"${s}" → ${show(r)}`); }
    const TASKS = ['type reply to Anna and send it', 'type hi and press enter', 'type an email to my boss', 'type a message to Bob saying I am late', 'type reply to this email', 'type send', 'type reply', 'type thanks and send it',
      'type hello then press enter', 'type a reply and send it', 'type email to Bob', 'type message to Ali', "şunu yaz Anna'ya cevap yaz ve gönder", 'şunu yaz mail gönder', 'şunu yaz merhaba yaz ve gönder', 'şunu yaz cevap yaz'];
    for (const s of TASKS) { const r = q(s); expect(!r || r.route !== 'type_text', `yazılmamalıydı: "${s}" → ${show(r)}`); }
    for (const s of TASKS) { const d = await router.classify(s); expect(!(router.goesFast(d) && d.route === 'type_text'), `router: "${s}" → ${d.route}`); }
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${TYPED.length} yazılan, ${TASKS.length} iş` };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 7. Other wrong sentences found

  await check('7. Düzeltilenler: "full screen" ses değil; "select all and copy" bir düğme adı değil; "boşluk bas" / "entera bas" tuş; "iki kere geri al"; "open spotlight"; "dim the screen"; "masaüstünü göster" klasör değil', async () => {
    bad.length = 0;
    for (const s of ['full screen', 'go full screen', 'fullscreen', 'make it full screen', 'tam ekran yap']) { const r = q(s, SAFARI); expect(r?.route === 'window_action' && r.args.keys === 'ctrl+cmd+f', `"${s}" → ${show(r)}`); }
    expect(q('fulle')?.route === 'volume' && q('fulle')?.args?.level === 100, 'fulle hâlâ ses');
    expect(q('sesi fulle')?.args?.level === 100 && q('turn it up')?.route === 'volume', 'ses hâlâ ses');
    for (const s of ['select all and copy', 'click Save then close', 'press OK, then Cancel']) { const r = q(s); expect(!r || r.route !== 'press_named', `düğme adı sayılmamalıydı: "${s}" → ${show(r)}`); }
    for (const [s, k] of [['click Save', 'Save'], ['select Export', 'Export'], ['press Send', 'Send'], ['Kaydet\'e bas', 'Kaydet']]) expect(q(s)?.args?.target === k, `"${s}" hâlâ bir basma`);
    for (const [s, k, n] of [['boşluk bas', 'space', 1], ['boşluğa bas', 'space', 1], ['entera bas', 'return', 1], ["enter'a bas", 'return', 1], ['tab bas', 'tab', 1]]) { const r = q(s); expect(r?.args?.keys === k && r.args.times === n, `"${s}" → ${show(r)}`); }
    for (const [s, k, n] of [['iki kere geri al', 'cmd+z', 2], ['undo twice', 'cmd+z', 2], ['paste three times', 'cmd+v', 3], ['3 kere yapıştır', 'cmd+v', 3], ['geri al', 'cmd+z', undefined]]) { const r = q(s); expect(r?.args?.keys === k && r.args.times === n, `"${s}" → ${show(r)}`); }
    for (const s of ['open spotlight', "spotlight'ı aç", 'spotlight']) expect(q(s)?.args?.keys === 'cmd+space', `"${s}" → ${show(q(s))}`);
    expect(q('open sound settings')?.route === 'settings_open', 'ses ayarları hâlâ bölme');
    for (const s of ['dim the screen', 'dim the display']) expect(q(s)?.route === 'brightness' && q(s).args.delta === -10, `"${s}" → ${show(q(s))}`);
    expect(q('brighten the screen')?.args?.delta === 10 && q('ekranı biraz karart')?.args?.delta === -10, 'parlaklık');
    for (const s of ['masaüstünü göster', 'show the desktop', 'show desktop']) expect(!q(s) || q(s).route !== 'open_item', `klasör açmamalıydı: "${s}" → ${show(q(s))}`);
    expect(q('masaüstünü aç')?.route === 'open_item', 'masaüstünü aç hâlâ klasör');
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : 'tamam' };
  });

  await check('7. Düzeltilenler: "videoyu oynat" / "pause the video" Spotify ya da Müzik değil; "youtube\'da lofi aç" YouTube\'u açıp "lofi"yi atmaz; müzik ve site açma eskisi gibi', async () => {
    bad.length = 0;
    const fast = async s => { const d = await router.classify(s); return router.goesFast(d) ? d : null; };
    for (const s of ['videoyu oynat', 'şu videoyu oynat', 'videoyu durdur', 'filmi başlat', 'play the video', 'pause the video', 'resume the movie', 'oyunu başlat', 'sekmeyi durdur']) {
      const d = await fast(s); expect(!d || !['spotify_play', 'music'].includes(d.route), `müzik olmamalıydı: "${s}" → ${d?.route}`);
    }
    for (const [s, route] of [['müziği durdur', 'music'], ['pause the music', 'music'], ['Tarkan çal', 'spotify_play'], ["Spotify'da Sezen Aksu çal", 'spotify_play'], ['play some jazz', 'spotify_play'], ['next song', 'music'], ['sonraki şarkı', 'music']]) {
      const d = await fast(s); expect(d?.route === route, `"${s}" → ${d?.route} (beklenen ${route})`);
    }
    for (const s of ["youtube'da lofi aç", "youtube'da Tarkan aç", 'open lofi on youtube', "trendyol'da ayakkabı aç"]) { const d = await fast(s); expect(!d || d.route !== 'web_open', `sadece siteyi açmamalıydı: "${s}" → ${d?.route} ${JSON.stringify(d?.args || '')}`); }
    for (const [s, url] of [['youtube aç', 'youtube.com'], ["YouTube'u aç", 'youtube.com'], ["Trendyol'u aç", 'trendyol.com'], ['open YouTube', 'youtube.com'], ["Safari'den Trendyol'u aç", 'trendyol.com'], ["Google Chrome'dan youtube'u aç", 'youtube.com'], ['google drive aç', 'drive.google.com'], ['yeni sekmede youtube aç', 'youtube.com']]) {
      const d = await fast(s); expect(d?.route === 'web_open' && (!d.args?.url || d.args.url === url), `"${s}" → ${d?.route} ${JSON.stringify(d?.args || '')}`);
    }
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : 'tamam' };
  });

  await check('7. Çözümlenen kurallar Jev\'li ve Jev\'siz aynı: kural kararı olan her cümle router.classify (Jev kapalı) ile aynı rota; yeni cümlelerde dil iki dilli', async () => {
    bad.length = 0;
    profiles.forgetFront();
    profiles.noteFront(SAFARI);
    const SENTENCES = ['yenile', 'geri git', 'yeni sekme', 'yakınlaştır', 'zoom out', 'normal boyut', 'bir sayfa aşağı', 'page up', 'iki kere geri al', 'open spotlight', "rapor.pdf'yi aç", 'github.com aç', 'dim the screen', 'kapattığım sekmeyi geri aç', 'boşluk bas'];
    for (const s of SENTENCES) {
      const sure = router.sureDecision(s);
      const d = await router.classify(s);
      expect(sure && d.route === sure.route && d.certain, `"${s}" → ${sure?.route} / ${d.route}`);
    }
    for (const s of ['yenile', 'geri git', 'yeni sekme', 'kapattığım sekmeyi geri aç', 'normal boyut', 'yakınlaştır']) { const a = q(s, SAFARI).args; expect(a.tr && a.en && a.tr !== a.en, `iki dil: ${s}`); }
    profiles.forgetFront();
    return { ok: !bad.length, note: bad.length ? bad.join('\n') : `${SENTENCES.length} cümle` };
  });
} finally {
  router.useFakes(null);
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
