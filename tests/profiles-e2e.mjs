// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// App profiles (S19, core/profiles.js): while DaVinci Resolve (or QuickTime Player, IINA) is in front, short spoken
// commands are that app's keys, menu items or timecodes, decided by sure rules.
//   - every phrase of every command (Turkish and English), with counts and filler; negatives, questions, later: never;
//   - only with the app in front (the same words elsewhere stay the old rules), the profile beats the generic rule;
//   - the keys / menu items / timecode typing reach the tools in order (counts, a long run as one relative jump);
//   - timecode maths (timeline start, fps, "1 dakika 5 saniye"), "saniyede 30 kare", backMs → frames and its 3 s cap;
//   - the user's own profile files (override, add, a broken file skipped and named by the doctor);
//   - instantWords, runProfileCommand, `profile check` against a made-up menu read;
//   - "kes sonra sil" as a chain, "dur diyene kadar bir kare ileri" (only repeatable commands loop), "bir daha".
// A made-up Mac in a throwaway home, no Jev (JEVIS_JEV=off), stand-in tools and front app: nothing is opened,
// clicked, pressed or typed. Usage: node tests/profiles-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-profiles-'));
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
const APPS = [['DaVinci Resolve', 'com.blackmagic-design.DaVinciResolve'], ['Finder', 'com.apple.finder'], ['Safari', 'com.apple.Safari'], ['QuickTime Player', 'com.apple.QuickTimePlayerX']];
for (const [name, id] of APPS) {
  mk(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents'));
  fs.writeFileSync(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents', 'Info.plist'), `<?xml version="1.0"?><plist><dict><key>CFBundleIdentifier</key>\n<string>${id}</string></dict></plist>`);
}
mk(path.join(HOMEDIR, 'Desktop'));

const computer = await import('../core/computer.js');
const quick = await import('../core/quick.js');
const router = await import('../core/router.js');
const pr = await import('../core/profiles.js');
const loop = await import('../core/loop.js');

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

const RESOLVE = { app: 'DaVinci Resolve', bundleId: 'com.blackmagic-design.DaVinciResolve', pid: 11, window: 'Proje 1 - Edit' };
const STUDIO = { app: 'DaVinci Resolve Studio', bundleId: 'com.blackmagic-design.DaVinciResolveStudio', pid: 12, window: '' };
const FINDER = { app: 'Finder', bundleId: 'com.apple.finder', pid: 3, window: 'Masaüstü' };
const QT = { app: 'QuickTime Player', bundleId: 'com.apple.QuickTimePlayerX', pid: 13, window: 'film.mov' };
const HANDRY = { app: 'Handry', bundleId: 'studio.purpfox.foxie', pid: 2, window: '' };

const q = (text, front) => quick.quickStep(text, { front });
const fmt = d => (d ? `${d.route}${d.args?.command ? `:${d.args.command}` : d.args?.kind ? `:${d.args.kind}` : ''}${d.args?.count ? `×${d.args.count}` : ''}` : 'null');

function fakeTools(front) {
  const t = { calls: [], front };
  t.callTool = async (name, args) => { t.calls.push({ name, args }); return { content: [{ type: 'text', text: `ok ${name}` }] }; };
  t.frontmost = async () => t.front;
  return t;
}
const callsOf = calls => calls.map(c => (c.name === 'desktop_key' ? `key:${c.args.keys}${c.args.app ? `@${c.args.app}` : ''}` : c.name === 'desktop_type' ? `type:${c.args.text}` : c.name === 'desktop_click' ? `menu:${c.args.target}` : c.name)).join(' ');
async function run(texts, front) {
  const tools = fakeTools(front);
  router.useFakes(tools);
  const outs = [];
  try { for (const t of [].concat(texts)) outs.push(await router.tryFast(t, () => {})); } finally { router.useFakes(null); loop.stopLoop('test', { quiet: true }); }
  return { outs, out: outs.at(-1), calls: tools.calls, seq: callsOf(tools.calls) };
}

try {
  await check('Dizin uydurma Mac\'ten kuruluyor; yerleşik profiller yükleniyor (DaVinci Resolve taslak: doğrulanmadı)', async () => {
    await computer.buildIndex({ reason: 'test' });
    const list = pr.listProfiles();
    const dv = pr.getProfile('davinci-resolve');
    return { ok: list.length >= 3 && dv?.verified === false && dv.commands.length >= 30 && /DOĞRULANMADI/.test(pr.describeProfile('davinci-resolve')) && !pr.profileProblems().length, note: list.map(p => `${p.id} (${p.commands.length})`).join(', ') };
  });

  await check('Her komutun her sözü (Türkçe ve İngilizce) DaVinci öndeyken o komut; Studio adıyla da', async () => {
    const bad = [];
    let n = 0;
    for (const c of pr.getProfile('davinci-resolve').commands) {
      for (const s of [...c.say.tr, ...c.say.en]) {
        n++;
        const d = q(s, RESOLVE);
        if (d?.route !== 'profile' || d.args.command !== c.id) bad.push(`"${s}" → ${fmt(d)} (beklenen ${c.id})`);
      }
    }
    if (q('buradan kes', STUDIO)?.args?.command !== 'cut') bad.push('Studio');
    return { ok: !bad.length && n > 150, note: bad.length ? bad.join(' · ') : `${n} söz` };
  });

  await check('Sayılar ve dolgu: "3 kare ileri", "iki saniye geri", "kare ileri 5 kere", "evet buradan kes", "lütfen oynat", "bir kes", "Tamam, dur."', async () => {
    const table = {
      '3 kare ileri': 'profile:frame_fwd×3', 'üç kare ileri git': 'profile:frame_fwd×3', 'bir kare ileri': 'profile:frame_fwd', 'on iki kare geri': 'profile:frame_back×12',
      'iki saniye geri': 'profile:second_back×2', '5 saniye ileri git': 'profile:second_fwd×5', 'kare ileri 5 kere': 'profile:frame_fwd×5', 'iki kere kare geri': 'profile:frame_back×2',
      'evet buradan kes': 'profile:cut', 'Evet, buradan kes.': 'profile:cut', 'lütfen oynat': 'profile:play', 'hadi başlat bakalım': 'profile:play', 'bir kes': 'profile:cut', 'Tamam, dur.': 'profile:stop',
      'şunu sil': 'profile:delete', '3 frames forward': 'profile:frame_fwd×3', 'two seconds back': 'profile:second_back×2', 'okay cut here': 'profile:cut', 'please stop': 'profile:stop',
      'iki kere geri al': 'profile:undo×2', 'saniyede 30 kare': 'profile:fps', '30 fps': 'profile:fps', 'kare hızı 24': 'profile:fps'
    };
    const bad = Object.entries(table).filter(([t, want]) => fmt(q(t, RESOLVE)) !== want).map(([t, want]) => `"${t}" → ${fmt(q(t, RESOLVE))} (beklenen ${want})`);
    // a count on a command that takes none is not read as one ("3 kes")
    if (q('3 kes', RESOLVE)?.route === 'profile') bad.push('"3 kes" yakalandı');
    return { ok: !bad.length, note: bad.join(' · ') || `${Object.keys(table).length} cümle` };
  });

  await check('Olumsuz, soru, sonra, uzun cümle yakalanmıyor ("kesme", "dur mu", "sonra kes", "neden durdu", "don\'t cut", "yarın 12. saniyeye git")', async () => {
    const no = ['kesme', 'buradan kesme', 'silme', 'dur mu', 'durdu mu?', 'neden durdu', 'sonra kes', 'birazdan durdur', 'yarın 12. saniyeye git', 'don\'t cut', 'do not stop', 'why did it stop',
      'kes?', 'bu videoyu nasıl keserim', 'bu klibi kes ve başka bir yere taşı ve sonra kaydet', 'kesimi beğendin mi', '5 saniye sonra dur', 'durdurma', 'oynatma'];
    const bad = no.filter(t => q(t, RESOLVE)?.route === 'profile').map(t => `"${t}" → ${fmt(q(t, RESOLVE))}`);
    return { ok: !bad.length, note: bad.join(' · ') };
  });

  await check('Sadece uygulama öndeyken: aynı sözler Finder\'da eski kurallar ("kes" ⌘X, "geri al" ⌘Z, "dur" hiçbir şey); profil aynı sözün genel kuralını geçiyor', async () => {
    const pairs = [['kes', 'window_action:cmd+x', 'profile:cut'], ['geri al', 'window_action:cmd+z', 'profile:undo'], ['tam ekran', 'window_action:ctrl+cmd+f', 'profile:fullscreen'],
      ['dur', 'null', 'profile:stop'], ['3 kare ileri', 'null', 'profile:frame_fwd×3'], ['12. saniyeye git', 'null', 'profile:timecode'], ['sil', 'window_action:delete', 'profile:delete'], ['kaydet', 'window_action:cmd+s', 'profile:save']];
    const f = d => (d?.route === 'window_action' ? `window_action:${d.args.keys}` : fmt(d));
    const bad = [];
    for (const [t, elsewhere, here] of pairs) {
      if (f(q(t, FINDER)) !== elsewhere) bad.push(`Finder "${t}" → ${f(q(t, FINDER))} (beklenen ${elsewhere})`);
      if (f(q(t, null)) !== elsewhere) bad.push(`öndeki yok "${t}" → ${f(q(t, null))}`);
      if (f(q(t, RESOLVE)) !== here) bad.push(`Resolve "${t}" → ${f(q(t, RESOLVE))} (beklenen ${here})`);
    }
    // the generic rules still win where the profile has nothing ("sağ" is a direction, "sesi kıs" the volume)
    if (q('sağ', RESOLVE)?.route !== 'direction' || q('sesi kıs', RESOLVE)?.route !== 'volume') bad.push('genel kurallar');
    // QuickTime has its own small profile; DaVinci's words it doesn't have stay the old rules there
    if (q('dur', QT)?.args?.command !== 'play_pause' || q('buradan kes', QT)?.route === 'profile') bad.push('QuickTime');
    return { ok: !bad.length, note: bad.join(' · ') };
  });

  await check('Araçlar sırayla (uydurma): tuş × sayı, menü öğesi, zaman kodu yazma; uzun sayı tek göreli atlama; çubuk satırı "DaVinci Resolve: Kes"', async () => {
    const cases = [
      ['buradan kes', 'key:cmd+b'], ['dur', 'key:k'], ['oynat', 'key:space'], ['3 kare ileri', 'key:right key:right key:right'], ['iki saniye geri', 'key:shift+left key:shift+left'],
      ['başını at', 'menu:Trim > Ripple Start to Playhead'], ['kurgu sayfasına geç', 'menu:Workspace > Switch to Page > Edit'], ['işaretleri temizle', 'key:option+x'],
      ['boşluk bırakmadan sil', 'key:shift+delete'], ['25 kare ileri', 'type:+25 key:return'], ['30 saniye geri', 'type:-750 key:return'],
      ['12. saniyeye git', 'key:k type:01001200 key:return'], ['on ikinci saniyeden kes', 'key:k type:01001200 key:return key:cmd+b'],
      ['1 dakika 5 saniyeye git', 'key:k type:01010500 key:return'], ['şu saniyeden kes: 12', 'key:k type:01001200 key:return key:cmd+b'], ["1:05'e git", 'key:k type:01010500 key:return'],
      ['go to 12 seconds', 'key:k type:01001200 key:return'], ['cut at 1 minute 5 seconds', 'key:k type:01010500 key:return key:cmd+b']
    ];
    const bad = [];
    let bar = '';
    for (const [t, want] of cases) {
      const r = await run(t, RESOLVE);
      if (r.seq !== want || !r.out.handled) bad.push(`"${t}" → ${r.seq} (beklenen ${want})${r.out.handled ? '' : ` [${r.out.note}]`}`);
      if (t === 'buradan kes') bar = r.out.text;
    }
    const tc = (await run('12. saniyeye git', RESOLVE)).out.text;
    return { ok: !bad.length && bar === 'DaVinci Resolve: Kes.' && /01:00:00:00/.test(tc) && /25 kare/.test(tc), note: bad.join(' · ') || `${bar} · ${tc}` };
  });

  await check('Zaman kodu hesabı: başlangıç, kare hızı, "1 dakika 5 saniye"; "saniyede 30 kare" ayarı kalıcı; config ve kullanıcı ayarı', async () => {
    const bad = [];
    if (pr.framesOf('01:00:00:00', 25) !== 90000 || pr.digitsOf(90000 + 65 * 25, 25) !== '01010500') bad.push('25 kare');
    if (pr.digitsOf(pr.framesOf('00:59:59:20', 30) + 30, 30) !== '01000020') bad.push('taşma');
    const parsed = { '12. saniyeye git': 12, 'on ikinci saniyeden kes': 12, '1 dakika 5 saniyeye git': 65, 'iki dakikaya git': 120, "0:12:30'dan kes": 750, 'go to second 12': 12, 'jump to 2 minutes': 120 };
    for (const [t, s] of Object.entries(parsed)) if (pr.timecodeIn(t)?.seconds !== s) bad.push(`"${t}" → ${JSON.stringify(pr.timecodeIn(t))}`);
    const set = await run('saniyede 30 kare', RESOLVE);
    if (pr.profileSettings('davinci-resolve').fps !== 30 || !/30 kare/.test(set.out.text) || set.calls.length) bad.push(`fps: ${pr.profileSettings('davinci-resolve').fps} ${set.out.text}`);
    const at30 = await run('1 dakika 5 saniyeye git', RESOLVE);
    if (at30.seq !== 'key:k type:01010500 key:return' || !/30 kare/.test(at30.out.text)) bad.push(`30 fps: ${at30.seq}`);
    // a timeline that starts at zero (the user's setting)
    pr.setProfileSetting('davinci-resolve', { timelineStart: '00:00:00:00' });
    const zero = await run('12. saniyeye git', RESOLVE);
    if (zero.seq !== 'key:k type:00001200 key:return') bad.push(`sıfır: ${zero.seq}`);
    const plusFrames = await run('30 saniye ileri', RESOLVE);
    if (plusFrames.seq !== 'type:+900 key:return') bad.push(`30 s × 30 kare: ${plusFrames.seq}`);
    fs.rmSync(path.join(process.env.JEVIS_HOME, 'profile-settings.json'), { force: true });
    if (pr.profileSettings('davinci-resolve').fps !== 25) bad.push('ayar silinmedi');
    return { ok: !bad.length, note: bad.join(' · ') };
  });

  await check('backMs: durdur, geri sar (saniyede 25 kare: 1 sn = 25 kare), kes; 3 sn sınırı; backMs\'siz sadece kes; runProfileCommand uydurma araçlarla', async () => {
    const plan = (o) => pr.profileActions('davinci-resolve', 'cut', o).steps.map(([t, a]) => (t === 'desktop_key' ? `key:${a.keys}` : t === 'desktop_type' ? `type:${a.text}` : t)).join(' ');
    const one = plan({ backMs: 1000 });
    const capped = plan({ backMs: 9000 });
    const tiny = plan({ backMs: 10 });
    const none = plan({});
    const calls = [];
    const out = await pr.runProfileCommand('davinci-resolve', 'cut', { backMs: 700, callTool: async (name, args) => { calls.push(`${name}:${args.keys || args.text}`); return { content: [{ type: 'text', text: 'ok' }] }; } });
    const ok = one === 'key:k type:-25 key:return key:cmd+b' && capped === 'key:k type:-75 key:return key:cmd+b' && tiny === 'key:k key:cmd+b' && none === 'key:cmd+b'
      && out.ok && calls.join(' ') === 'desktop_key:k desktop_type:-18 desktop_key:return desktop_key:cmd+b' && /18 kare/.test(out.text);
    return { ok, note: `${one} | ${capped} | ${tiny} | ${none} | ${calls.join(' ')} | ${out.text}` };
  });

  await check('instantWords: sadece instantSay sözleri (dur, durdur, stop; başlat, oynat, play; kes, buradan kes, cut, cut here; geri al, undo); "bekle", "devam", "wait", "continue" anında değil ama profil sözü; başka uygulamada boş; instantSay\'siz instant: true bütün sözler', async () => {
    const list = pr.instantWords(RESOLVE);
    const exact = list.map(w => `${w.phrase}→${w.commandId}`).sort().join(', ') === ['dur→stop', 'durdur→stop', 'stop→stop', 'başlat→play', 'oynat→play', 'play→play', 'kes→cut', 'buradan kes→cut', 'cut→cut', 'cut here→cut', 'geri al→undo', 'undo→undo'].sort().join(', ');
    const everyday = ['bekle', 'devam', 'devam et', 'wait', 'hold', 'continue', 'start'];
    const notInstant = everyday.every(w => !list.some(x => x.phrase === w));
    const stillProfile = ['bekle', 'devam et', 'wait', 'continue'].every(w => pr.profileCommand(w, { front: RESOLVE })?.route === 'profile');
    // (a command with instant: true and no instantSay: all its short phrases)
    const p = pr.getProfile('davinci-resolve');
    const all = p.commands.find(c => c.id === 'stop');
    const saved = all.instantSay;
    delete all.instantSay;
    const wide = pr.instantWords(RESOLVE).filter(w => w.commandId === 'stop').map(w => w.phrase);
    all.instantSay = saved;
    const has = (phrase, id) => list.some(w => w.phrase === phrase && w.commandId === id && w.profileId === 'davinci-resolve');
    const ok = exact && notInstant && stillProfile && wide.includes('bekle') && wide.includes('wait') && has('dur', 'stop') && has('başlat', 'play') && has('oynat', 'play') && has('kes', 'cut') && has('buradan kes', 'cut') && has('geri al', 'undo')
      && list.every(w => w.phrase.split(' ').length <= 2) && !list.some(w => w.commandId === 'delete' || w.commandId === 'frame_fwd')
      && pr.instantWords(FINDER).length === 0 && pr.instantWords('com.blackmagic-design.DaVinciResolve').length === list.length && pr.instantWords(null).length === 0;
    return { ok, note: `${list.length}: ${list.slice(0, 12).map(w => `${w.phrase}→${w.commandId}`).join(', ')}…` };
  });

  await check('Handry\'nin çubuğu öndeyken arkadaki DaVinci sayılıyor; tuşlar ona gidiyor', async () => {
    const tools = fakeTools(RESOLVE);
    router.useFakes(tools);
    await router.tryFast('kaydet', () => {});
    tools.front = HANDRY;
    const out = await router.tryFast('buradan kes', () => {});
    router.useFakes(null);
    return { ok: out.handled && callsOf(tools.calls) === 'key:cmd+s key:cmd+b@DaVinci Resolve', note: callsOf(tools.calls) };
  });

  await check('Karar ile iş arasında uygulama değişirse profil komutu yapılmıyor (Finder\'a ⌘B gitmez)', async () => {
    const tools = fakeTools(RESOLVE);
    router.useFakes(tools);
    const plan = await router.planCommand('buradan kes', { learned: [] });
    tools.front = FINDER;
    const out = await router.tryFast('buradan kes', () => {}, { decision: plan });
    router.useFakes(null);
    return { ok: plan.steps[0].decision.route === 'profile' && !out.handled && !tools.calls.length && /önde değil/.test(out.note || ''), note: `${out.note} · ${callsOf(tools.calls)}` };
  });

  await check('Zincir: "kes sonra sil", "kes ve sil" (sadece DaVinci öndeyken iki adım); Finder\'da "kes sonra sil" bölünmüyor', async () => {
    const a = await run('kes sonra sil', RESOLVE);
    const b = await run('kes ve sil', RESOLVE);
    pr.forgetFront();
    const finder = quick.splitSteps('kes sonra sil');
    return { ok: a.seq === 'key:cmd+b key:delete' && a.out.handled && a.out.steps === 2 && b.seq === 'key:cmd+b key:delete' && finder.length === 1, note: `${a.seq} | ${b.seq} | Finder: ${JSON.stringify(finder)}` };
  });

  await check('"dur diyene kadar bir kare ileri" döngü (ilk vuruş →); "dur diyene kadar kes" reddediliyor; "bir daha" sadece tekrarlanan komutta', async () => {
    const tools = fakeTools(RESOLVE);
    router.useFakes(tools);
    const started = await router.tryFast('dur diyene kadar bir kare ileri', () => {});
    const running = Boolean(loop.looping());
    loop.stopLoop('test', { quiet: true });
    const firstBeat = callsOf(tools.calls);
    tools.calls.length = 0;
    const refused = await router.tryFast('dur diyene kadar kes', () => {});
    const refusedCalls = tools.calls.length;
    const loopableOk = quick.loopable('profile', { repeatable: true }) && !quick.loopable('profile', { command: 'cut' });
    router.useFakes(null);
    const again = await run(['bir kare ileri', 'bir daha'], RESOLVE);
    const noAgain = await run(['kes', 'bir daha'], RESOLVE);
    const ok = started.handled && running && firstBeat === 'key:right' && /Sadece basit komutları/.test(refused.text || '') && !refusedCalls && loopableOk
      && again.seq === 'key:right key:right' && noAgain.seq === 'key:cmd+b' && /Tekrarlanacak bir komut yok/.test(noAgain.out.text);
    return { ok, note: `${firstBeat} · ${refused.text} · ${again.seq} · ${noAgain.seq} / ${noAgain.out.text}` };
  });

  await check('Kullanıcı profilleri: aynı id komut komut değiştiriyor, yeni profil ekleniyor, bozuk dosya atlanıyor ve doktor söylüyor', async () => {
    const dir = path.join(process.env.JEVIS_HOME, 'profiles');
    mk(dir);
    fs.writeFileSync(path.join(dir, 'davinci-resolve.json'), JSON.stringify({ id: 'davinci-resolve', settings: { fps: 50 }, commands: [{ id: 'cut', do: { menu: 'Timeline > Split Clip' } }, { id: 'ripple_marker', label: { tr: 'Kırmızı işaret', en: 'Red marker' }, say: { tr: ['kırmızı işaret'], en: ['red marker'] }, do: { keys: ['m', 'm'] } }] }));
    fs.writeFileSync(path.join(dir, 'my-editor.json'), JSON.stringify({ id: 'my-editor', name: 'My Editor', apps: ['com.example.editor'], commands: [{ id: 'go', label: { tr: 'Oynat', en: 'Play' }, say: { tr: ['oynat'], en: ['play'] }, do: { key: 'space' }, instant: true }] }));
    fs.writeFileSync(path.join(dir, 'broken.json'), '{ "id": "x", ');
    fs.writeFileSync(path.join(dir, 'no-actions.json'), JSON.stringify({ id: 'empty', apps: ['com.example.empty'], commands: [{ id: 'a', say: { tr: ['a'] } }] }));
    pr.reloadProfiles();
    const cut = await run('buradan kes', RESOLVE);
    const red = await run('kırmızı işaret', RESOLVE);
    const stop = await run('dur', RESOLVE);
    const mine = await run('oynat', { app: 'My Editor', bundleId: 'com.example.editor', pid: 30, window: '' });
    const problems = pr.profileProblems();
    const doc = pr.profileDoctorLines().join('\n');
    const fps = pr.profileSettings('davinci-resolve').fps;
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
    pr.reloadProfiles();
    const back = await run('buradan kes', RESOLVE);
    const ok = cut.seq === 'menu:Timeline > Split Clip' && red.seq === 'key:m key:m' && stop.seq === 'key:k' && mine.seq === 'key:space' && fps === 50
      && problems.some(p => /broken\.json/.test(p.file)) && problems.some(p => /no-actions/.test(p.file)) && /broken\.json/.test(doc) && /atlandı/.test(doc) && back.seq === 'key:cmd+b';
    return { ok, note: `${cut.seq} | ${red.seq} | ${mine.seq} | fps ${fps} | ${problems.map(p => `${path.basename(p.file)}: ${p.why}`).join('; ')}` };
  });

  await check('profile check: uydurma menü okumasıyla bulunan / olmayan / farklı kısayol; kısayolsuz okumada tuşlu komutlar "bilinmiyor"', async () => {
    const items = [
      { path: 'Timeline > Razor', shortcut: '⌘B' }, { path: 'Edit > Delete Selected', shortcut: '⌫' }, { path: 'Edit > Ripple Delete', shortcut: '⌥⌫' }, { path: 'Edit > Undo', shortcut: '⌘Z' },
      { path: 'Trim > Ripple Start to Playhead', shortcut: '⇧⌘[' }, { path: 'Workspace > Switch to Page > Edit', shortcut: '⇧4' }, { path: 'View > Zoom In', shortcut: '⌘=' }
    ];
    const r = pr.checkProfile('davinci-resolve', items);
    const row = id => r.rows.find(x => x.id === id);
    const table = pr.checkTable(r);
    const bare = pr.checkProfile('davinci-resolve', items.map(i => ({ path: i.path })));
    const ok = row('cut').status === 'ok' && row('cut').found === 'Timeline > Razor' && row('delete').status === 'ok' && row('ripple_delete').status === 'different'
      && row('trim_end').status === 'missing' && row('trim_start').status === 'ok' && row('page_edit').status === 'ok' && row('undo').status === 'ok' && row('undo').found === 'Edit > Undo'
      && row('save').status === 'missing' && /❌ trim_end/.test(table) && /⚠️  ripple_delete/.test(table) && /doğrulanmadı/.test(table)
      && bare.rows.find(x => x.id === 'save').status === 'unknown' && bare.rows.find(x => x.id === 'cut').status === 'ok' && /kısayolları vermiyor/.test(pr.checkTable(bare))
      && pr.normalKeys('Shift+Cmd+Z') === 'cmd+shift+z' && pr.normalKeys('⌥X') === 'option+x' && pr.normalKeys('alt+backspace') === 'option+delete';
    return { ok, note: table.split('\n').filter(l => /cut |ripple_delete|trim_end|save /.test(l)).join(' | ') };
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
