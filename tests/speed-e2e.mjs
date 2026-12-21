// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Speed: plain commands without the big model. A made-up Mac (applications folder, home folder with
// Desktop/Documents/Downloads, VS Code and Claude Code projects, Chrome bookmarks) in a throwaway home:
//   - the index of the computer (core/computer.js) is built from it, names are found in Turkish and English
//     with their endings, the recognizer's vocabulary is written;
//   - the sure rules (core/quick.js) decide in milliseconds: volume and brightness with amounts, opening apps,
//     folders, projects, Settings panes, "X ile aç", Claude sessions (never iCloud), desktops, windows, typing,
//     pressing; talk, questions and later things are not caught; misheard words are mended by their sound;
//   - a sentence of several steps runs step by step with stand-in tools (nothing on the Mac is touched), a
//     failing step hands the rest to the brain with what was done;
//   - the talker: a plain command runs before the talker's first word, the talker's own DO command (a
//     follow-up, "onu kapat") reaches the fast path, a fresh talker session remembers the chat;
//   - the line in the bar (which way, how long), and what is never learned by itself.
// No Jev (decisions by the rules), no real apps, no clicks, no sound, no model calls.
// node tests/speed-e2e.mjs --live: the real talker (Haiku, short turns) on a list of sentences: DO or WORK.
// Usage: node tests/speed-e2e.mjs [--live]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LIVE = process.argv.includes('--live');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-speed-'));
const HOMEDIR = path.join(root, 'home');
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_INDEX_HOME = HOMEDIR;
process.env.JEVIS_APP_DIRS = path.join(root, 'Applications');
process.env.JEVIS_CLAUDE_PROJECTS_DIR = path.join(HOMEDIR, '.claude', 'projects');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
if (!LIVE) process.env.JEVIS_TALKER = 'on';

// ---------------------------------------------------------------------------------------------------------------
// The made-up Mac

const mk = p => fs.mkdirSync(p, { recursive: true });
const APPS = [['Spotify', 'com.spotify.client'], ['Visual Studio Code', 'com.microsoft.VSCode'], ['Safari', 'com.apple.Safari'], ['Calculator', 'com.apple.calculator'],
  ['System Settings', 'com.apple.systempreferences'], ['Claude', 'com.anthropic.claudefordesktop'], ['Google Chrome', 'com.google.Chrome'], ['Notes', 'com.apple.Notes'], ['Xcode', 'com.apple.dt.Xcode'], ['Finder', 'com.apple.finder'], ['Music', 'com.apple.Music']];
for (const [name, id] of APPS) {
  mk(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents'));
  fs.writeFileSync(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents', 'Info.plist'), `<?xml version="1.0"?><plist><dict><key>CFBundleIdentifier</key>\n<string>${id}</string></dict></plist>`);
}
for (const d of ['Desktop/Marketing', 'Desktop/jev', 'Desktop/projeler/aiTinder', 'Documents/Faturalar', 'Downloads/Kurulum', 'Pictures', 'Movies']) mk(path.join(HOMEDIR, d));
const storage = path.join(HOMEDIR, 'Library', 'Application Support', 'Code', 'User', 'workspaceStorage');
for (const [i, d] of ['Desktop/jev', 'Desktop/projeler/aiTinder'].entries()) {
  mk(path.join(storage, `ws${i}`));
  fs.writeFileSync(path.join(storage, `ws${i}`, 'workspace.json'), JSON.stringify({ folder: `file://${path.join(HOMEDIR, d)}` }));
}
mk(path.join(process.env.JEVIS_CLAUDE_PROJECTS_DIR, '-Marketing'));
fs.writeFileSync(path.join(process.env.JEVIS_CLAUDE_PROJECTS_DIR, '-Marketing', 's.jsonl'), `${JSON.stringify({ cwd: path.join(HOMEDIR, 'Desktop', 'Marketing') })}\n`);
mk(path.join(HOMEDIR, 'Library', 'Application Support', 'Google', 'Chrome', 'Default'));
fs.writeFileSync(path.join(HOMEDIR, 'Library', 'Application Support', 'Google', 'Chrome', 'Default', 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { children: [{ type: 'url', name: 'Trendyol', url: 'https://www.trendyol.com' }, { type: 'url', name: 'Kampanya Paneli', url: 'https://panel.example.com' }] } } }));

const computer = await import('../core/computer.js');
const quick = await import('../core/quick.js');
const router = await import('../core/router.js');
const { createTalk } = await import('../core/talk.js');
const { createTalker } = await import('../core/talker.js');
const { notLearnable } = await import('../core/learn.js');
const { runCommand } = await import('../core/runner.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = list => { const v = [...list].sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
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

/** Stand-in tools: every call is written down; `fail` names tools that answer with an error. */
function fakeTools({ fail = [], front = { app: 'Finder', bundleId: 'com.apple.finder', pid: 1 } } = {}) {
  const t = { calls: [], front, firstAt: null };
  t.callTool = async (name, args) => {
    t.firstAt ??= performance.now();
    t.calls.push({ name, args });
    if (name === 'desktop_open_app') t.front = { app: args.name, bundleId: 'x', pid: 2 };
    if (fail.includes(name)) return { content: [{ type: 'text', text: 'NOT_FOUND: yok' }], isError: true };
    return { content: [{ type: 'text', text: name === 'mac_action' ? `ok ${args.action} ${args.value ?? ''}` : `ok ${name}` }] };
  };
  t.frontmost = async () => t.front;
  return t;
}

try {
  // -------------------------------------------------------------------------------------------------------------
  let index;
  await check('Dizin uydurma Mac\'ten kuruluyor: uygulamalar, Ayarlar bölmeleri, klasörler, projeler, yer imleri; tanıyıcıya kelimeler', async () => {
    index = await computer.buildIndex({ reason: 'test' });
    const vocab = JSON.parse(fs.readFileSync(path.join(process.env.JEVIS_HOME, 'vocabulary.json'), 'utf-8')).words;
    const has = (list, f) => list.some(f);
    const ok = index.apps.length === APPS.length && has(index.apps, a => a.name === 'Calculator' && a.names.includes('hesap makinesi'))
      && index.panes.length > 30 && has(index.folders, f => f.path === '~/Desktop/Marketing') && has(index.folders, f => f.path === '~/Documents/Faturalar')
      && has(index.projects, p => p.name === 'jev') && has(index.projects, p => p.name === 'Marketing' && p.from.includes('Claude Code'))
      && has(index.bookmarks, b => b.name === 'Trendyol') && vocab.includes('jev') && vocab.includes('Spotify') && vocab.includes('Claude');
    return { ok, note: `${index.ms} ms · ${index.apps.length} uygulama, ${index.panes.length} bölme, ${index.folders.length} klasör, ${index.projects.length} proje, ${index.bookmarks.length} yer imi · kelimeler: ${vocab.slice(0, 14).join(', ')}…` };
  });

  await check('Adlar Türkçe/İngilizce ve ekleriyle milisaniyede bulunuyor', async () => {
    const cases = [["Spotify'ı", 'Spotify'], ['spotifyı', 'Spotify'], ['hesap makinesini', 'Calculator'], ['ayarları', 'System Settings'], ['VS Code', 'Visual Studio Code'], ['vscode', 'Visual Studio Code'],
      ['indirilenler', '~/Downloads'], ['downloads', '~/Downloads'], ['masaüstü', '~/Desktop'], ['Faturalar', '~/Documents/Faturalar'], ['jev', '~/Desktop/jev'], ['marketing', '~/Desktop/Marketing'],
      ['Bluetooth', 'com.apple.BluetoothSettings'], ['wifi', 'com.apple.wifi-settings-extension'], ['klavye', 'com.apple.Keyboard-Settings.extension'], ['Trendyol', 'https://www.trendyol.com'], ['safarı', 'Safari']];
    const wrong = [];
    const times = [];
    for (const [said, want] of cases) {
      const t = performance.now();
      const r = computer.resolveName(said);
      times.push(performance.now() - t);
      if (r?.target !== want) wrong.push(`${said} → ${r?.target}`);
    }
    return { ok: !wrong.length && median(times) < 20, note: `${cases.length} ad · ortanca ${median(times).toFixed(2)} ms${wrong.length ? ` · yanlış: ${wrong.join(', ')}` : ''}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  const decide = async text => router.classify(text, []);
  const DECISIONS = [
    // the user's own (2026-11-14): misheard and amounts
    ['Sissifulle!', 'volume', a => a.level === 100], ['sesi fulle', 'volume', a => a.level === 100], ['sesi sonuna kadar kıs', 'volume', a => a.level === 0],
    ['Claude session\'ını aç', 'claude_open'], ['iCloud sizin aç', 'claude_open'], ['Klod oturumu aç', 'claude_open'], ['yeni bir cloud sezonu aç', 'claude_open'],
    ['Marketing projesinde Claude oturumu aç', 'claude_open', a => a.project === '~/Desktop/Marketing'],
    ['iCloud Drive\'ı aç', 'open_item', a => /CloudDocs/.test(a.path)],
    // opening and quitting
    ['Spotify\'ı aç', 'app_open', a => a.name === 'Spotify'], ['hesap makinesini aç', 'app_open', a => a.name === 'Calculator'], ['open Safari', 'app_open', a => a.name === 'Safari'],
    ['ayarları aç', 'app_open', a => a.name === 'System Settings'], ['Spotify\'ı kapat', 'app_quit', a => a.name === 'Spotify'], ['quit Xcode', 'app_quit', a => a.name === 'Xcode'],
    ['indirilenler klasörünü aç', 'open_item', a => a.path === '~/Downloads'], ['open my Downloads folder', 'open_item', a => a.path === '~/Downloads'],
    ['Faturalar klasörünü aç', 'open_item', a => a.path === '~/Documents/Faturalar'],
    ['Müzik\'i aç', 'app_open', a => a.name === 'Music'], ['müzik klasörünü aç', 'open_item', a => a.path === '~/Music'], ['müziği aç', null],
    ['Tamam marketin klasörü var ya onu VSCO\'la birlikte bir açar mısın', 'open_item', a => a.path === '~/Desktop/Marketing' && a.app === 'Visual Studio Code'],
    ['jev projesini VS Code\'da aç', 'open_item', a => a.path === '~/Desktop/jev' && a.app === 'Visual Studio Code'],
    ['Bluetooth ayarlarını aç', 'settings_open', a => a.pane === 'com.apple.BluetoothSettings'], ['ses ayarlarını aç', 'settings_open', a => /Sound/.test(a.pane)],
    ['github.com\'a git', 'web_open', a => a.url === 'github.com'], ['Trendyol\'u aç', 'web_open'],
    // desktops, windows, typing, pressing
    ['Baboş şu ekranı bir kaydır da bir başka bir ekrana geçsek ya', 'space_switch', a => a.direction === 'right'], ['masaüstü 2\'ye geç', 'space_switch', a => a.to === 2],
    ['soldaki masaüstüne geç', 'space_switch', a => a.direction === 'left'], ['switch to the next desktop', 'space_switch', a => a.direction === 'right'],
    ['yeni sekme aç', 'window_action', a => a.keys === 'cmd+t'], ['Chrome\'da yeni sekme aç', 'window_action', a => a.app === 'Google Chrome'], ['pencereyi sola yasla', 'window_action', a => a.arrange === 'sol'],
    ['sayfayı yenile', 'window_action', a => a.keys === 'cmd+r'], ['close this tab', 'window_action', a => a.keys === 'cmd+w'],
    ['şunu yaz: merhaba dünya', 'type_text', a => a.text === 'merhaba dünya'], ['"toplantı notları" yaz', 'type_text', a => a.text === 'toplantı notları'], ['type: hello world', 'type_text', a => a.text === 'hello world'],
    ['Kaydet\'e bas', 'press_named', a => a.target === 'Kaydet'], ['New Session\'a tıkla', 'press_named', a => a.target === 'New Session'], ['click Export', 'press_named', a => a.target === 'Export'],
    // not for the fast path: talk, questions, later, sending, unknown names, a bare "this"
    ['selam', null], ['nasılsın', null], ['teşekkürler', null], ['Spotify\'ı neden açtın?', null], ['saat 3\'te Spotify\'ı aç', null], ['Spotify\'ı açma', null],
    ['Ali\'ye mesaj at', null], ['WhatsApp\'ta Ali\'ye geliyorum yaz', null], ['masaüstündeki dosyaları listele', null], ['Marketing klasörünü sil', null],
    ['buna tıkla', null], ['Kuzey Projesi klasörünü aç', null], ['dosyayı aç', null], ['Claude\'a selam yaz', null]
  ];

  await check(`Kesin kurallar: ${DECISIONS.length} cümle, doğru rota ve ayrıntı; sohbet, soru, sonra yapılacak ve gönderme yakalanmıyor`, async () => {
    const wrong = [];
    const times = [];
    // (a browser in front: "yeni sekme aç" and "sayfayı yenile" are ⌘T and ⌘R only where they mean that: core/appkeys.js)
    (await import('../core/profiles.js')).noteFront({ app: 'Safari', bundleId: 'com.apple.Safari', pid: 1, window: 'Start' });
    for (const [text, route, test] of DECISIONS) {
      const t = performance.now();
      const d = router.sureDecision(text);
      times.push(performance.now() - t);
      if (route === null ? d : !(d && d.route === route && (!test || test(d.args || {})))) wrong.push(`"${text}" → ${d ? `${d.route} ${JSON.stringify(d.args)}` : 'kural yok'}`);
    }
    return { ok: !wrong.length, note: `ortanca ${median(times).toFixed(2)} ms, en uzun ${Math.max(...times).toFixed(1)} ms${wrong.length ? `\n${wrong.join('\n')}` : ''}` };
  });

  await check('iCloud hiçbir zaman Claude oturumunun yerine geçmiyor; Claude dosyası/uygulaması ayrı', async () => {
    const claude = ['Claude session\'ını aç', 'Claude sessionını aç', 'iCloud session aç', 'cloud oturumu aç', 'klod sekmesi aç'].map(t => router.sureDecision(t)?.route);
    const icloud = router.sureDecision('iCloud Drive klasörünü aç');
    const app = router.sureDecision('Claude uygulamasını aç');
    return { ok: claude.every(r => r === 'claude_open') && icloud?.route === 'open_item' && app?.route === 'app_open' && app.args.name === 'Claude', note: `${claude.join(', ')} · iCloud Drive → ${icloud?.route} · Claude uygulaması → ${app?.args?.name}` };
  });

  await check('Ses ailesi: miktarlar Türkçe ve İngilizce (sonuna kadar, fulle, biraz, çok, yarıya, %N), parlaklık', async () => {
    const cases = [
      ['sesi sonuna kadar kıs', { level: 0 }], ['sesi tamamen kıs', { level: 0 }], ['sesi sıfırla', { level: 0 }], ['sesi en düşüğe indir', { level: 0 }],
      ['sesi fulle', { level: 100 }], ['sesi sonuna kadar aç', { level: 100 }], ['sesi tamamen aç', { level: 100 }], ['sesi en yükseğe çıkar', { level: 100 }], ['fulle', { level: 100 }],
      ['sesi biraz aç', { delta: 10 }], ['sesi biraz kıs', { delta: -10 }], ['sesi çok kıs', { delta: -25 }], ['sesi epey aç', { delta: 25 }], ['sesi aç', { delta: 10 }], ['sesi kıs', { delta: -10 }],
      ['sesi yarıya indir', { level: 50 }], ['sesi yüzde 30 yap', { level: 30 }], ['sesi %45 yap', { level: 45 }], ['sesi 10 kıs', { delta: -10 }], ['sesi 20 aç', { delta: 20 }],
      ['turn the volume all the way down', { level: 0 }], ['max volume', { level: 100 }], ['turn it up a bit', { delta: 10 }], ['turn it down a lot', { delta: -25 }], ['set the volume to 30%', { level: 30 }], ['half volume', { level: 50 }],
      ['parlaklığı sonuna kadar aç', { level: 100, route: 'brightness' }], ['parlaklığı biraz azalt', { delta: -10, route: 'brightness' }], ['ekranı biraz karart', { delta: -10, route: 'brightness' }],
      ['parlaklığı yüzde 40 yap', { level: 40, route: 'brightness' }], ['brightness all the way up', { level: 100, route: 'brightness' }]
    ];
    const wrong = [];
    for (const [text, want] of cases) {
      const d = router.sureDecision(text);
      const route = want.route || 'volume';
      const a = d?.args || {};
      if (d?.route !== route || a.level !== want.level || a.delta !== want.delta) wrong.push(`"${text}" → ${d ? `${d.route} ${JSON.stringify(a)}` : 'yok'}`);
    }
    const mute = ['sesi kapat', 'sessize al', 'sustur', 'mute'].map(t => router.sureDecision(t)?.route);
    return { ok: !wrong.length && mute.every(r => r === 'mute'), note: `${cases.length} cümle + 4 sessize alma${wrong.length ? `\n${wrong.join('\n')}` : ''}` };
  });

  await check('Yanlış duyulan kısa komut sesinden düzeltiliyor; sohbet düzeltilmiyor', async () => {
    const sissi = router.sureDecision('Sissifulle!');
    const spot = router.sureDecision('spotfay aç');
    const none = ['selam', 'teşekkürler', 'naber', 'güzel', 'tamam'].filter(t => router.sureDecision(t));
    return { ok: sissi?.route === 'volume' && sissi.args.level === 100 && sissi.mended?.text === 'sesi fulle' && spot?.route === 'app_open' && spot.args.name === 'Spotify' && !none.length, note: `Sissifulle → ${sissi?.mended?.text} (%${Math.round((sissi?.mended?.score || 0) * 100)}), spotfay aç → ${spot?.args?.name}${none.length ? ` · yanlışlıkla: ${none.join(', ')}` : ''}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  await check('Birkaç adımlı cümleler: plan adım adım; düşünme isteyen ya da web sayfasına yazan beyne', async () => {
    const plans = {};
    for (const text of ['Safari\'yi aç, sonra şunu yaz: merhaba dünya', 'Spotify\'ı aç ve sesi fulle', 'Hesap Makinesi\'ni aç ve 7\'ye bas', 'Hacker News\'i aç ve ilk 5 başlığı özetle', 'YouTube\'u aç, sonra şunu yaz: lofi', 'open Safari and then type: hello']) plans[text] = await router.planCommand(text, { learned: [] });
    const r = k => plans[k].steps.map(s => s.decision.route).join('+');
    const ok = plans['Safari\'yi aç, sonra şunu yaz: merhaba dünya'].fast && r('Safari\'yi aç, sonra şunu yaz: merhaba dünya') === 'app_open+type_text'
      && plans['Spotify\'ı aç ve sesi fulle'].fast && plans['Hesap Makinesi\'ni aç ve 7\'ye bas'].fast && r('Hesap Makinesi\'ni aç ve 7\'ye bas') === 'app_open+press_named'
      && !plans['Hacker News\'i aç ve ilk 5 başlığı özetle'].fast && !plans['YouTube\'u aç, sonra şunu yaz: lofi'].fast && plans['open Safari and then type: hello'].fast;
    return { ok, note: Object.entries(plans).map(([k, p]) => `${p.fast ? '⚡' : '🧠'} ${r(k)} ← "${k}"`).join('\n') };
  });

  await check('Zincir Jev adımlarıyla, beyinsiz: uygulama açılır, sonra o uygulamaya yazılır (araçlar uydurma)', async () => {
    const tools = fakeTools();
    router.useFakes(tools);
    const t0 = performance.now();
    const out = await router.tryFast('Safari\'yi aç, sonra şunu yaz: merhaba dünya', () => {});
    const calls = tools.calls.map(c => `${c.name}${JSON.stringify(c.args)}`);
    return {
      ok: out.handled && out.steps === 2 && tools.calls[0].name === 'desktop_open_app' && tools.calls[0].args.name === 'Safari' && tools.calls[1].name === 'desktop_type' && tools.calls[1].args.text === 'merhaba dünya' && tools.calls[1].args.app === 'Safari',
      note: `ilk araç ${(tools.firstAt - t0).toFixed(1)} ms'de · ${calls.join(' → ')} · "${out.text}"`
    };
  });

  await check('Zincirde bir adım olmazsa: yapılanlar söylenir, kalanı beyne gider (yeniden yapılmaz)', async () => {
    const tools = fakeTools({ fail: ['desktop_click'] });
    router.useFakes(tools);
    let asked = '';
    const brain = { id: 'test', label: 'Test', run: async ({ text }) => { asked = text; return { text: 'Kalanını yaptım.', sessionId: 's' }; } };
    const out = await runCommand({ text: 'Hesap Makinesi\'ni aç ve Olmayan Tuş\'a bas', brainOverride: brain, chat: false, source: 'bar' });
    return { ok: out.brain === 'test' && /ilk 1 adımını yaptı/.test(asked) && /Olmayan Tuş/.test(asked) && tools.calls.filter(c => c.name === 'desktop_open_app').length === 1, note: asked.split('\n').find(l => /Hızlı yol bu/.test(l)) };
  });

  await check('Tek komutlar doğru araçla (uydurma): X ile aç, Claude oturumu, ses 0, masaüstü, basma (Handry Chrome önde → tarayıcı)', async () => {
    const run = async (text, front) => { const tools = fakeTools(front ? { front } : {}); router.useFakes(tools); const out = await router.tryFast(text, () => {}); return { out, call: tools.calls[0] }; };
    const a = await run('Marketing klasörünü VS Code ile aç');
    const b = await run('Claude oturumu aç');
    const c = await run('sesi sonuna kadar kıs');
    const d = await run('masaüstü 2\'ye geç');
    const e = await run('Kaydet\'e bas');
    const f = await run('Kaydet\'e bas', { app: 'Google Chrome', bundleId: 'com.google.Chrome', pid: 9, handryChrome: true });
    const g = await run('Sissifulle!');
    const ok = a.call.name === 'files_open' && a.call.args.path === '~/Desktop/Marketing' && a.call.args.app === 'Visual Studio Code'
      && b.call.name === 'claude_start' && !b.call.args.task && c.call.name === 'mac_action' && c.call.args.value === '0'
      && d.call.name === 'desktop_space' && d.call.args.to === 2 && e.call.name === 'desktop_click' && e.call.args.target === 'Kaydet' && f.call.name === 'browser_click'
      && g.call.args.value === '100' && /Anladığım: "sesi fulle"/.test(g.out.text);
    return { ok, note: [a, b, c, d, e, f, g].map(x => `${x.call?.name}${JSON.stringify(x.call?.args)}`).join(' · ') };
  });

  // -------------------------------------------------------------------------------------------------------------
  // The talker in front: a slow made-up talker (first word after 700 ms) and the real fast-path judgment.
  function talkRig({ replies = [], first = 700, now = undefined, speaker = null } = {}) {
    const model = { calls: [], replies };
    const transport = async (message, { onDelta }) => {
      model.calls.push(message);
      const reply = model.replies.shift() ?? 'IGNORE';
      await sleep(first);
      for (let i = 0; i < reply.length; i += 6) { onDelta(reply.slice(i, i + 6)); await sleep(2); }
      return { firstMs: first, ms: first + 20 };
    };
    const tools = fakeTools();
    router.useFakes(tools);
    const jobs = [];
    const talk = createTalk({
      talker: createTalker({ transport }),
      speaker,
      ...(now ? { now } : {}),
      startJob: args => {
        jobs.push(args);
        const done = runCommand({ text: args.text, command: args.command, decision: args.decision, fast: args.fast, onEvent: args.onEvent, chat: false, source: args.source,
          brainOverride: { id: 'test', label: 'Test', run: async () => ({ text: 'beyin', sessionId: 's' }) } });
        return { done, abort() {} };
      },
      guessFast: text => router.judge(text),
      context: async () => ({}),
      recall: () => [{ said: 'Spotify\'ı aç', reply: 'Spotify açıldı.' }]
    });
    return { talk, tools, jobs, model };
  }

  await check('Konuşan model daha ilk kelimeyi demeden basit komut yapılıyor (yazılan ve "Sissifulle!" sesi)', async () => {
    const r = talkRig({ replies: ['SAY: Tamam.', 'SAY: Anlamadım.'] });
    const t0 = performance.now();
    const events = [];
    const done = await r.talk.handle({ text: 'Spotify\'ı aç', source: 'bar' }, ev => events.push(ev));
    const first = r.tools.firstAt - t0;
    const r2 = talkRig({ replies: ['IGNORE'] });
    const t1 = performance.now();
    const done2 = await r2.talk.handle({ text: 'Sissifulle!', source: 'voice' }, () => {});
    const first2 = r2.tools.firstAt - t1;
    const end = events.find(e => e.type === 'done' && !e.talk);
    return {
      ok: done.kind === 'fast' && r.tools.calls[0]?.name === 'desktop_open_app' && first < 100 && end?.fast && end.fastVia === 'rules' && typeof end.sinceMs === 'number'
        && done2.kind === 'fast' && r2.tools.calls[0]?.args?.value === '100' && first2 < 100,
      note: `"Spotify'ı aç": araç ${first.toFixed(0)} ms'de (konuşan 700 ms'de konuşacaktı) · "Sissifulle!": ses %100, ${first2.toFixed(0)} ms · çubuk satırı: ${end?.fastVia}, ${end?.sinceMs} ms`
    };
  });

  await check('Önceki konuşmaya bağlı komut: konuşanın DO komutu ("onu kapat" → "Spotify\'ı kapat") hızlı yola gidiyor; sohbette kullanıcının sözü', async () => {
    const r = talkRig({ replies: ['DO: Spotify\'ı kapat'], first: 50 });
    // heard while listening all the time, right after talking with Handry: the talker decides, and fills in "onu"
    const done = await r.talk.handle({ text: 'onu kapat', source: 'voice', open: true, confidence: 0.9 }, () => {});
    const job = r.jobs[0];
    const call = r.tools.calls[0];
    return { ok: done.kind === 'do' && job?.text === 'onu kapat' && job.command === 'Spotify\'ı kapat' && call?.name === 'desktop_quit_app' && call.args.name === 'Spotify', note: `iş: "${job?.text}" / hızlı yol: "${job?.command}" → ${call?.name}${JSON.stringify(call?.args)}` };
  });

  await check('Yeni konuşan oturumu sohbeti hatırlıyor (sunucu yeniden başlasa da sohbetin son sözleri)', async () => {
    const r = talkRig();
    const seed = r.talk.seed();
    return { ok: /Spotify'ı aç/.test(seed) && /Spotify açıldı/.test(seed), note: seed.replace(/\n/g, ' | ') };
  });

  await check('Kullanıcının tarayıcısı öndeyse site ve arama orada açılır (Handry Chrome\'unda değil); arama cümlesi temizlenir, YouTube öndeyse YouTube\'da aranır', async () => {
    const safari = { app: 'Safari', bundleId: 'com.apple.Safari', window: 'YouTube', pid: 7 };
    const go = async (text, front) => { const tools = fakeTools(front ? { front } : {}); router.useFakes(tools); const out = await router.tryFast(text, () => {}); return { out, call: tools.calls.at(-1) }; };
    const site = await go("YouTube'a gir", safari);
    const search = await go("Enes Kirazoğlu yaz bakayım bir aratalım onu", safari);
    const none = await go("YouTube'a gir", { app: 'Finder', bundleId: 'com.apple.finder', window: '', pid: 3 });
    router.useFakes(null);
    const ok = site.call?.name === 'open_in_browser' && site.call.args.app === 'Safari' && /youtube/.test(site.call.args.url)
      && search.call?.name === 'open_in_browser' && /youtube\.com\/results\?search_query=Enes%20Kirazo%C4%9Flu$/.test(search.call.args.url)
      && none.call?.name === 'browser_open';
    return { ok, note: `${site.call?.name} ${site.call?.args?.url} | ${search.call?.name} ${search.call?.args?.url} | ${none.call?.name}` };
  });

  await check('Yön komutları: "sağ", "sola kaydır", "sağ sağ aşağı"; oyunda/slaytta ok tuşu, sayfada tekerlek; oyun modu; "bir daha"; ses modunda adsız oynama', async () => {
    const q = t => quick.quickStep(t);
    const moves = { 'sağ': 'right', 'sola kaydır': 'left', 'sağ kaydır': 'right', 'aşağı': 'down', 'sağ sağ aşağı': 'right right down', 'iki kere sağa sonra yukarı': 'right right up', 'sağa iki kere': 'right right', 'swipe left': 'left', 'sağa doğru kaydır': 'right' };
    const bad = Object.entries(moves).filter(([t, m]) => q(t)?.route !== 'direction' || q(t).args.moves.join(' ') !== m).map(([t]) => t);
    // not directions: an amount is the wheel, a desktop, snapping a window, talk
    const others = { 'biraz aşağı kaydır': 'scroll', 'en alta in': 'scroll', 'sağdaki masaüstüne geç': 'space_switch', 'sağa yasla': 'window_action', 'tekrar yap': 'window_action', 'aynısını yap': undefined, 'sağa dön': undefined, 'solda ne var': undefined };
    for (const [t, r] of Object.entries(others)) if (q(t)?.route !== r) bad.push(t);
    const play = async (front, ...texts) => { const tools = fakeTools({ front }); router.useFakes(tools); for (const t of texts) await router.tryFast(t, () => {}); return tools.calls.map(c => `${c.name}:${c.args.keys || c.args.direction}`).join(' '); };
    const finder = { app: 'Finder', bundleId: 'com.apple.finder', window: 'Masaüstü', pid: 1 };
    const page = await play(finder, 'sağ', 'aşağı kaydır');
    const game = await play({ app: 'Google Chrome', bundleId: 'com.google.Chrome', window: '2048', pid: 1 }, 'sağ sağ aşağı');
    const slides = await play({ app: 'Keynote', bundleId: 'com.apple.iWork.Keynote', window: 'Sunum', pid: 1 }, 'sağa', 'bir daha', 'iki kere daha');
    const named = await play(finder, 'sağ ok');
    const mode = await play(finder, 'oyun modu aç', 'sola', 'oyun modunu kapat', 'sola');
    const nothing = await play(finder, 'bir daha');
    if (page !== 'desktop_scroll:right desktop_scroll:down') bad.push(`sayfa: ${page}`);
    if (game !== 'desktop_key:right desktop_key:right desktop_key:down') bad.push(`oyun: ${game}`);
    if (slides !== 'desktop_key:right desktop_key:right desktop_key:right desktop_key:right') bad.push(`slayt: ${slides}`);
    if (named !== 'desktop_key:right') bad.push(`ok tuşu: ${named}`);
    if (mode !== 'desktop_key:left desktop_scroll:left') bad.push(`oyun modu: ${mode}`);
    if (nothing !== '') bad.push(`tekrar yokken: ${nothing}`);
    // voice mode: a lone "aşağı" heard without the name does nothing; after "Handry, sağ" the next ones go at once
    const r = talkRig({ replies: ['IGNORE', 'IGNORE', 'IGNORE'] });
    await r.talk.handle({ text: 'aşağı', source: 'voice', open: true }, () => {});
    const before = r.jobs.length;
    await r.talk.handle({ text: 'Handry, sağ', source: 'voice', open: true }, () => {});
    await r.talk.handle({ text: 'aşağı', source: 'voice', open: true, confidence: 0.3 }, () => {});
    await r.talk.handle({ text: 'bir daha', source: 'voice', open: true }, () => {});
    await r.talk.handle({ text: 'kapat şunu', source: 'voice', open: true }, () => {});
    const voiced = r.tools.calls.map(c => `${c.name}:${c.direction || c.args.direction}`).join(' ');
    if (before !== 0 || r.jobs.length !== 3 || voiced !== 'desktop_scroll:right desktop_scroll:down desktop_scroll:down') bad.push(`ses modu: ${before} ${r.jobs.length} ${voiced}`);
    // (2026-12-17) a direction done through the talker's DO (cold, unnamed "sağa bas") also starts playing: a bare
    // "aşağı" 5 s later, recognition only 20% sure, is done at once (the talker not asked) and quietly
    let offset = 0;
    const said = [];
    const speaker = { speaking: () => false, say: t => { said.push(t); }, hush: () => false, lastSpokeAt: () => 0, recent: () => '', on() {}, stream: () => null };
    const d = talkRig({ replies: ['DO: sağa bas'], first: 50, now: () => Date.now() + offset, speaker });
    const viaDo = await d.talk.handle({ text: 'sağa bas', source: 'voice', open: true, confidence: 0.9 }, () => {});
    offset += 5000;
    const asked = d.model.calls.length;
    const bare = await d.talk.handle({ text: 'aşağı', source: 'voice', open: true, confidence: 0.2 }, () => {});
    const doMoves = d.tools.calls.map(c => `${c.name}:${c.args.direction}`).join(' ');
    if (viaDo.kind !== 'do' || bare.kind !== 'fast' || asked !== 1 || d.model.calls.length !== 1 || doMoves !== 'desktop_scroll:right desktop_scroll:down' || said.length) bad.push(`DO'dan sonra adsız: ${viaDo.kind} ${bare.kind} ${d.model.calls.length} soru · ${doMoves} · söylenen: ${said.join(' / ')}`);
    router.useFakes(null);
    return { ok: !bad.length, note: bad.length ? bad.join(' | ') : `${Object.keys(moves).length} cümle; sayfa ${page}; 2048 ${game}; Keynote + bir daha ×3 ${slides}` };
  });

  await check('"Biraz daha", "10 daha", "daha da kıs": az önceki ses/parlaklık/kaydırmanın devamı; büyük imleç sesle ("imleci büyüt", "imleci normal yap")', async () => {
    const q = t => quick.quickStep(t);
    const rules = {
      'biraz daha': 'more', 'daha': 'more', 'daha fazla': 'more', 'daha da': 'more', 'biraz daha kıs': 'more', 'biraz daha artır': 'more', '10 daha artır': 'more', '5 daha kıs': 'more',
      '%10 daha': 'more', 'daha da kıs': 'more', 'çok daha': 'more', 'a bit more': 'more', 'more': 'more', '10 more': 'more', 'a little less': 'more', 'less': 'more',
      'sesi biraz daha aç': 'volume', 'bir daha': 'repeat', 'iki kere daha': 'repeat',
      'daha sonra bak': undefined, 'bunu daha iyi yaz': undefined, 'daha iyi': undefined, 'daha ne kadar var?': undefined, 'daha fazla bilgi ver': undefined, 'biraz daha bekle': undefined, 'no more': undefined,
      'imleci büyüt': 'cursor', 'büyük imleç aç': 'cursor', 'imleç büyük olsun': 'cursor', 'fareyi büyüt': 'cursor', 'make the cursor bigger': 'cursor', 'big cursor on': 'cursor',
      'imleci daha da büyüt': 'cursor', 'imleci küçült': 'cursor', 'imleci normal yap': 'cursor', 'büyük imleci kapat': 'cursor', 'imleç normal olsun': 'cursor', 'big cursor off': 'cursor', 'normal cursor': 'cursor',
      'pencereyi büyüt': 'window_action', 'imleç nerede': undefined
    };
    const bad = Object.entries(rules).filter(([t, r]) => q(t)?.route !== r).map(([t, r]) => `${t}: ${q(t)?.route} (${r})`);
    const dirs = { '10 daha artır': [10, 'up'], 'daha da kıs': [null, 'down'], 'less': [null, 'down'], 'biraz daha': [null, null] };
    for (const [t, [n, dir]] of Object.entries(dirs)) if (q(t)?.args.n !== n || q(t)?.args.dir !== dir) bad.push(`${t}: ${JSON.stringify(q(t)?.args)}`);
    const cursorActs = { 'imleci büyüt': 'bigger', 'imleci daha da büyüt': 'more', 'imleci küçült': 'smaller', 'imleci normal yap': 'off', 'big cursor off': 'off' };
    for (const [t, a] of Object.entries(cursorActs)) if (q(t)?.args.action !== a) bad.push(`${t}: ${q(t)?.args.action}`);
    // run time, with stand-in tools
    const play = async (front, ...texts) => {
      const tools = fakeTools({ front });
      router.useFakes(tools);
      const outs = [];
      for (const t of texts) outs.push(await router.tryFast(t, () => {}));
      return { calls: tools.calls.map(c => `${c.name}:${c.args.action || c.args.direction}${c.args.value ? `=${c.args.value}` : ''}`).join(' '), outs };
    };
    const finder = { app: 'Finder', bundleId: 'com.apple.finder', window: 'Masaüstü', pid: 1 };
    const vol = await play(finder, 'sesi biraz kıs', 'biraz daha', '10 daha', 'daha da kıs');
    if (vol.calls !== 'mac_action:volume_down=10 mac_action:volume_down=10 mac_action:volume_down=10 mac_action:volume_down=10' || !vol.outs.every(o => o.handled)) bad.push(`ses: ${vol.calls}`);
    const up = await play(finder, 'parlaklığı biraz azalt', '5 daha artır', 'biraz daha');
    if (up.calls !== 'mac_action:brightness_down=10 mac_action:brightness_up=5 mac_action:brightness_up=10') bad.push(`parlaklık: ${up.calls}`);
    const full = await play(finder, 'sesi fulle', 'biraz daha');
    if (full.calls !== 'mac_action:volume=100' || !full.outs[1].handled || !/seviye/.test(full.outs[1].text)) bad.push(`fulle: ${full.calls} ${full.outs[1].text}`);
    const scroll = await play(finder, 'aşağı kaydır', 'daha', '3 daha');
    if (scroll.calls !== 'desktop_scroll:down desktop_scroll:down desktop_scroll:down desktop_scroll:down desktop_scroll:down') bad.push(`kaydırma: ${scroll.calls}`);
    const none = await play(finder, 'daha');
    if (none.calls !== '' || !none.outs[0].handled) bad.push(`boşken: ${none.calls} ${JSON.stringify(none.outs[0])}`);
    // the big cursor: ~/.jevis/cursor.json (read back through core/cursor.js)
    const { cursorSetting } = await import('../core/cursor.js');
    const start = cursorSetting();
    const seen = [];
    for (const t of ['imleci büyüt', 'imleci büyüt', 'imleci küçült', 'imleci normal yap']) {
      const out = await play(finder, t);
      seen.push({ ...cursorSetting(), text: out.outs[0].text, calls: out.calls });
    }
    const [a, b, c, d] = seen;
    if (start.mode !== 'mouse' || start.scale !== 2.5) bad.push(`dosyasız: ${JSON.stringify(start)}`);
    if (a.mode !== 'always' || a.scale !== 2.5 || b.scale !== 3 || c.scale !== 2.5 || c.mode !== 'always' || d.mode !== 'off' || seen.some(s => s.calls)) bad.push(`imleç: ${JSON.stringify(seen)}`);
    router.useFakes(null);
    return { ok: !bad.length, note: bad.length ? bad.join(' | ') : `${Object.keys(rules).length} cümle; ses ${vol.calls.split(' ').length}× kısıldı; kaydırma ${scroll.calls.split(' ').length}×; imleç ${seen.map(s => `${s.mode}×${s.scale}`).join(' → ')}` };
  });

  await check('Çubuk satırı ve gecikme kaydı: yol (kural / Jev / Claude) ve sözden bitişe süre', async () => {
    // (the sure rules settle "Spotify'ı aç": the talker isn't asked about it)
    const r = talkRig({ replies: ['WORK: Bakıyorum.\nTASK: Masaüstünü düzenle', 'SAY: Tamam.'], first: 30 });
    await r.talk.handle({ text: 'Spotify\'ı aç', source: 'bar' }, () => {});
    await r.talk.handle({ text: 'masaüstündeki dosyaları düzenle', source: 'bar' }, () => {});
    const lat = r.talk.latency();
    await r.talk.handle({ text: 'bugün nasılsın', source: 'bar' }, () => {});
    return { ok: lat.paths.rules?.n === 1 && lat.paths.brain?.n === 1 && r.talk.latency().paths.talker?.n === 1 && typeof lat.median.doneMs === 'number', note: JSON.stringify(r.talk.latency().paths) };
  });

  // -------------------------------------------------------------------------------------------------------------
  await check('Kendiliğinden öğrenilmeyenler: onaylanan adım, şifre/kod, çöpe atma, gönderme; sıradan iş öğrenilebilir', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const file = path.join(process.env.JEVIS_HOME, 'logs', `${day}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const line = (run, tool, args, summary = 'ok') => fs.appendFileSync(file, `${JSON.stringify({ ts: new Date().toISOString(), run, who: 'test', tool, args, ok: true, ms: 1, summary })}\n`);
    line('r-ok', 'desktop_open_app', { name: 'Notes' });
    line('r-approved', 'browser_click', { target: 'Save' }, 'Öğe: "Save" | Kullanıcı onayladı (riskli kelime: "save")');
    line('r-secret', 'browser_fill_secret', { target: 'Password', secret: 'x' });
    line('r-trash', 'files_trash', { paths: ['~/Desktop/a'] });
    const reasons = {
      ok: notLearnable('r-ok', 'Notları aç'), approved: notLearnable('r-approved', 'formu kaydet'), secret: notLearnable('r-secret', 'siteye gir'),
      trash: notLearnable('r-trash', 'şunu temizle'), send: notLearnable('r-ok', 'Ali\'ye raporu gönder'), pay: notLearnable('r-ok', 'siparişi öde')
    };
    return { ok: reasons.ok === null && Object.entries(reasons).filter(([k]) => k !== 'ok').every(([, v]) => typeof v === 'string'), note: JSON.stringify(reasons) };
  });

  // -------------------------------------------------------------------------------------------------------------
  // 2026-12-17: worker jobs took ~24 s each (measured). The talker's leftovers, the answer before learning, Haiku first
  // for small jobs, scrolling one part of the window.
  const { talkerPrompt, replyParser } = await import('../core/talker.js');
  const { resetConfig } = await import('../core/config.js');
  const desktop = await import('../hands/desktop.js');

  await check('Kaldırılan özellikler istemde yok (göz, el/parmak hareketi, okudukça kaydır); "okudukça kaydır" konuşanın DO: aşağı kaydır cevabıyla sadece kaydırıyor', async () => {
    const prompt = talkerPrompt();
    const leftovers = prompt.match(/okudukça|parmakla|elimi|el hareket|göz|gaze/giu) || [];
    const r = talkRig({ replies: ['DO: aşağı kaydır'], first: 20 });
    const done = await r.talk.handle({ text: 'okudukça kaydır', source: 'bar' }, () => {});
    const calls = r.tools.calls.map(c => c.name);
    return { ok: !leftovers.length && /DO: aşağı kaydır/.test(prompt) && ['do', 'fast'].includes(done.kind) && calls.some(n => /desktop_scroll|desktop_key/.test(n)) && !calls.some(n => /read|screenshot/.test(n)) && !r.talk.latency().paths.brain, note: `kalanlar: ${leftovers.join(',') || 'yok'} · ${done.kind} · ${calls.join(' ')}` };
  });

  await check('Cevap önce, öğrenme sonra: iş bitince done hemen, yavaş öğrenici arkada (sonucu done.learning)', async () => {
    let learnedAt = 0;
    const learn = async () => { await sleep(400); learnedAt = performance.now(); return { recipe: { name: 'x', pattern: 'p' } }; };
    const t0 = performance.now();
    const out = await runCommand({ text: 'masaüstündeki dosyaları tarihe göre düzenle ve eskileri arşivle', chat: false, sense: null, onEvent: () => {}, learn,
      brainOverride: { id: 'test', label: 'Test', run: async () => ({ text: 'Düzenledim.', sessionId: 's' }) } });
    const doneAt = performance.now();
    const learned = await out.learning;
    return { ok: out.text === 'Düzenledim.' && doneAt - t0 < 300 && learnedAt > doneAt && learned?.name === 'x' && !JSON.stringify(out).includes('learning'), note: `done ${(doneAt - t0).toFixed(0)} ms · öğrenme ${(learnedAt - t0).toFixed(0)} ms` };
  });

  // a made-up claude-code brain: what each run was asked (model, text), scripted per model
  function modelBrain(script) {
    const b = { runs: [] };
    b.brain = {
      id: 'claude-code', label: 'Claude',
      run: async ({ text, model, onEvent, signal }) => {
        b.runs.push({ model: model || 'claude-sonnet-5-5', text });
        const plan = script[model || 'claude-sonnet-5-5'] || { text: 'Bitti.' };
        if (plan.throws) throw new Error(plan.throws);
        for (let i = 0; i < (plan.tools || 0); i++) {
          if (signal?.aborted) return { text: '', stopped: true, sessionId: 's' };
          onEvent({ type: 'tool', name: `desktop_click`, args: { target: `B${i + 1}` } });
          if (signal?.aborted) return { text: '', stopped: true, sessionId: 's' };
          onEvent({ type: 'tool_result', name: 'desktop_click', text: 'ok', isError: false });
          await sleep(3);
        }
        return { text: plan.text, sessionId: 's' };
      }
    };
    return b;
  }
  const runWith = (b, extra) => runCommand({ text: 'Kütüphaneye tıkla', fast: false, chat: false, sense: null, onEvent: () => {}, brainOverride: b.brain, learn: async () => ({}), ...extra });

  await check('Haiku önce (küçük iş, ayarla açılınca): biterse Haiku; 4 araçta bitmezse durdurulup Sonnet notla; olmazsa / ESCALATE ise Sonnet; Güçlü ya da büyük iş doğrudan; smallModel "" ve varsayılan kapalı', async () => {
    const H = 'claude-haiku-4-5', S = 'claude-sonnet-5-5';
    const res = {};
    // Haiku-first is off by default (core/runner.js › smallModelFor); this check turns it on explicitly
    const cfg = path.join(process.env.JEVIS_HOME, 'config.json');
    fs.writeFileSync(cfg, JSON.stringify({ brain: { providers: { 'claude-code': { smallModel: H } } } }));
    resetConfig();
    let b = modelBrain({ [H]: { text: 'Kütüphane açıldı.', tools: 1 } });
    let d = await runWith(b, { size: 'small' });
    res.small = [b.runs.map(r => r.model).join('>'), d.model];
    b = modelBrain({ [H]: { text: 'bitti', tools: 6 }, [S]: { text: 'Sonnet bitirdi.' } });
    d = await runWith(b, { size: 'small' });
    res.tooLong = [b.runs.map(r => r.model).join('>'), d.model, d.smallFirst];
    const note = b.runs[1]?.text || '';
    b = modelBrain({ [H]: { throws: 'bağlantı koptu' } });
    d = await runWith(b, { size: 'small' });
    res.fails = [b.runs.map(r => r.model).join('>'), d.model];
    b = modelBrain({ [H]: { text: 'ESCALATE' } });
    d = await runWith(b, { size: 'small' });
    res.escalate = [b.runs.map(r => r.model).join('>'), d.model];
    b = modelBrain({});
    d = await runWith(b, { size: 'small', model: 'claude-opus-5-5' });
    res.strong = [b.runs.map(r => r.model).join('>'), d.model];
    b = modelBrain({});
    d = await runWith(b, { size: 'big' });
    res.big = [b.runs.map(r => r.model).join('>')];
    b = modelBrain({});
    d = await runWith(b, { size: null });
    res.shortWords = [b.runs.map(r => r.model).join('>')];
    b = modelBrain({});
    d = await runWith(b, { size: null, text: 'Notlar\'ı aç ve sonra yeni bir not yazıp kaydet' });
    res.longWords = [b.runs.map(r => r.model).join('>')];
    fs.writeFileSync(cfg, JSON.stringify({ brain: { providers: { 'claude-code': { smallModel: '' } } } }));
    resetConfig();
    try { b = modelBrain({}); d = await runWith(b, { size: 'small' }); res.off = [b.runs.map(r => r.model).join('>')]; } finally { fs.rmSync(cfg, { force: true }); resetConfig(); }
    b = modelBrain({}); d = await runWith(b, { size: 'small' }); res.byDefault = [b.runs.map(r => r.model).join('>')];
    const ok = res.small.join() === `${H},${H}` && res.tooLong.join() === `${H}>${S},${S},escalated` && /Hızlı model \(Haiku 4\.5\) bu işe başladı ve şunları yaptı: desktop_click, desktop_click, desktop_click, desktop_click; bitiremedi \(4 araç/.test(note) && /tekrarlama/.test(note)
      && res.fails.join() === `${H}>${S},${S}` && res.escalate.join() === `${H}>${S},${S}` && res.strong.join() === 'claude-opus-5-5,claude-opus-5-5' && res.big[0] === S && res.shortWords[0] === H && res.longWords[0] === S && res.off[0] === S && res.byDefault[0] === S;
    return { ok, note: `${JSON.stringify(res)}\nnot: ${note.split('\n').slice(-1)[0]}` };
  });

  await check('Konuşanın SIZE satırı okunuyor (yoksa null); WORK işine size gidiyor (yoksa big)', async () => {
    const p = replyParser(); p.feed('WORK:\nTASK: Kütüphaneye tıkla.\nANSWER: no\nSIZE: small');
    const a = p.end();
    const q = replyParser(); q.feed('WORK:\nTASK: x');
    const b = q.end();
    const r = talkRig({ replies: ['WORK:\nTASK: Kütüphaneye tıkla.\nSIZE: small', 'WORK:\nTASK: Raporu oku ve özetle.'], first: 10 });
    await r.talk.handle({ text: 'kütüphane kısmına bir tıklayıver', source: 'bar' }, () => {});
    await r.talk.handle({ text: 'şu raporu bir okuyup özetleyiver', source: 'bar' }, () => {});
    return { ok: a.size === 'small' && a.task === 'Kütüphaneye tıkla.' && b.size === null && r.jobs[0]?.size === 'small' && r.jobs[1]?.size === 'big', note: `${a.size} ${b.size} · işler: ${r.jobs.map(j => j.size).join(', ')}` };
  });

  await check('Pencerenin bir kısmını kaydırma: "sol taraftaki listeyi aşağı kaydır" → scroll side; "sola kaydır", "soldaki masaüstüne geç" değil; tekerlek pencerenin %20 / %80\'inde', async () => {
    const table = {
      'sol taraftaki listeyi aşağı kaydır': 'scroll:down:left', 'sağdaki paneli yukarı kaydır': 'scroll:up:right', 'soldaki menüyü kaydır': 'scroll:down:left',
      'scroll the left list down': 'scroll:down:left', 'sağdaki listeyi biraz aşağı kaydır': 'scroll:down:right', 'sola kaydır': 'direction', 'soldaki masaüstüne geç': 'space_switch', 'aşağı kaydır': 'direction'
    };
    const got = Object.fromEntries(Object.keys(table).map(t => { const q = quick.quickStep(t); return [t, q?.route === 'scroll' ? `scroll:${q.args.direction}:${q.args.side}` : q?.route]; }));
    const wrong = Object.entries(table).filter(([t, w]) => got[t] !== w);
    const tools = fakeTools();
    router.useFakes(tools);
    const out = await router.tryFast('sol taraftaki listeyi aşağı kaydır', () => {});
    router.useFakes(null);
    const call = tools.calls[0];
    const b = { X: 100, Y: 50, Width: 1000, Height: 800 };
    const pts = [desktop.scrollPoint(b, 'left'), desktop.scrollPoint(b, 'right'), desktop.scrollPoint(b)].map(p => `${p.x},${p.y}`).join(' ');
    return { ok: !wrong.length && out.handled && call?.name === 'desktop_scroll' && call.args.side === 'left' && call.args.direction === 'down' && pts === '300,450 900,450 600,450', note: `${wrong.map(([t]) => `${t} → ${got[t]}`).join('; ') || 'tablo tamam'} · ${call?.name}${JSON.stringify(call?.args)} · noktalar ${pts}` };
  });

  // -------------------------------------------------------------------------------------------------------------
  if (LIVE) {
    router.useFakes(null);
    // the real talker on its own (Haiku 4.5): which sentences it hands to the fast path (DO) and which to Claude (WORK)
    const SENTENCES = [
      ['sesi fulle', 'DO'], ['Sissifulle!', 'DO'], ['sesi sonuna kadar kıs', 'DO'], ['Claude session\'ını aç', 'DO'], ['iCloud sizin aç', 'DO'],
      ['Marketing klasörünü VS Code ile aç', 'DO'], ['Bluetooth ayarlarını aç', 'DO'], ['başka bir masaüstüne geç', 'DO'], ['Safari\'yi aç, sonra şunu yaz: hava durumu', 'DO'],
      ['yeni sekme aç', 'DO'], ['Kaydet\'e bas', 'DO'], ['parlaklığı biraz azalt', 'DO'],
      ['masaüstündeki PDF\'leri bir klasörde topla', 'WORK'], ['Ali\'ye yarın geliyorum diye mesaj at', 'WORK'], ['bu sayfayı özetle', 'WORK'], ['Notion\'a bağlan ve tabloları incele', 'WORK'],
      ['selam, nasılsın?', 'SAY']
    ];
    delete process.env.JEVIS_TALKER;
    const talker = createTalker();
    const results = [];
    for (const [text, want] of SENTENCES) {
      const t = Date.now();
      const reply = await talker.reply(`[Nasıl geldi: uyandırma sözüyle ya da bas-konuşla söylendi]\n[Çalışan iş yok]\nDuyulan: "${text}"`).catch(err => ({ kind: `HATA ${err.message}` }));
      results.push({ text, want, kind: reply.kind, command: reply.command, ms: Date.now() - t, first: reply.firstMs });
    }
    talker.stop();
    await check(`Gerçek konuşan model (${SENTENCES.length} cümle): DO / WORK / SAY seçimi`, async () => {
      const wrong = results.filter(r => r.kind !== r.want);
      return { ok: wrong.length <= 1, note: results.map(r => `${r.kind === r.want ? '✓' : '✗'} ${r.kind}${r.command ? `: ${r.command}` : ''} ← "${r.text}" (${r.first} ms ilk, ${r.ms} ms)`).join('\n') };
    });
  }
} finally {
  router.useFakes(null);
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
