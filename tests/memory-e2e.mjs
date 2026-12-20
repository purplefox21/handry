// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry's memory and the keyboard-free commands, in a throwaway home (no Jev, no model, no real app, nothing
// pressed or typed):
//   - the memory (core/memory.js): keeping a fact, the same fact again, a reworded one, passwords refused,
//     forgetting, searching the facts and the kept chats ("dün ne konuşmuştuk"), what the user says to it;
//   - the sure rules (core/quick.js): the keyboard and the wheel said aloud, Claude Code sessions (list, write
//     to one, start one with a task; the text for Claude is never split or read as "later"), the open apps,
//     steps said in one breath; talk and reminders are not caught;
//   - the talker (core/talker.js, core/talk.js): what it knows is in its prompt, its NOTE line is kept and never
//     spoken, a command the sure rules settle never reaches the model, lines from the memory go with a
//     question about earlier, a new session is seeded from all chats;
//   - the tools memory_save / memory_search / memory_list / memory_forget.
// Usage: node tests/memory-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-memory-'));
const HOMEDIR = path.join(root, 'home');
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_INDEX_HOME = HOMEDIR;
process.env.JEVIS_APP_DIRS = path.join(root, 'Applications');
process.env.JEVIS_CLAUDE_PROJECTS_DIR = path.join(HOMEDIR, '.claude', 'projects');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';

const mk = p => fs.mkdirSync(p, { recursive: true });
for (const [name, id] of [['Safari', 'com.apple.Safari'], ['Google Chrome', 'com.google.Chrome'], ['Spotify', 'com.spotify.client'], ['Visual Studio Code', 'com.microsoft.VSCode']]) {
  mk(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents'));
  fs.writeFileSync(path.join(process.env.JEVIS_APP_DIRS, `${name}.app`, 'Contents', 'Info.plist'), `<?xml version="1.0"?><plist><dict><key>CFBundleIdentifier</key>\n<string>${id}</string></dict></plist>`);
}
for (const d of ['Desktop/jev', 'Desktop/perfume-mobil']) mk(path.join(HOMEDIR, d));
const storage = path.join(HOMEDIR, 'Library', 'Application Support', 'Code', 'User', 'workspaceStorage');
for (const [i, d] of ['Desktop/jev', 'Desktop/perfume-mobil'].entries()) {
  mk(path.join(storage, `ws${i}`));
  fs.writeFileSync(path.join(storage, `ws${i}`, 'workspace.json'), JSON.stringify({ folder: `file://${path.join(HOMEDIR, d)}` }));
}

const memory = await import('../core/memory.js');
const computer = await import('../core/computer.js');
const quick = await import('../core/quick.js');
const { createTalk } = await import('../core/talk.js');
const { replyParser, talkerPrompt } = await import('../core/talker.js');
const { callTool } = await import('../core/tools.js');
await computer.buildIndex({ reason: 'test' });

let passed = 0, failed = 0;
async function test(name, fn) {
  const t = Date.now();
  try { const info = await fn(); passed++; console.log(`✅ ${String(Date.now() - t).padStart(5)} ms  ${name}${info ? `\n          → ${info}` : ''}`); }
  catch (err) { failed++; console.log(`❌ ${name}\n          ${err.message}`); }
}
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
const ok = (v, what) => { if (!v) throw new Error(what); };

// ---------------------------------------------------------------------------------------------------------------

await test('Hafıza: tutma, aynısı, yeniden söylenen, şifre tutulmaz, unutma', () => {
  ok(memory.remember('Handry projesi jev klasöründe, en önemli projem').ok, 'kaydedilmedi');
  ok(memory.remember('Handry projesi jev klasöründe, en önemli projem').known, 'aynısı yeniden yazıldı');
  eq(memory.facts().length, 1, 'aynı şey iki kez');
  // the talker's rewording of what the user asked to keep doesn't replace the user's words
  ok(memory.remember('Handry projesi jev klasöründe, onun en önemli projesi.', { source: 'talker' }).known, 'konuşanın yeniden yazımı kullanıcının sözünü ezdi');
  memory.remember('perfume-mobil müşteri işi, Flutter ile yazılıyor');
  memory.remember('Kısa cevapları sever', { source: 'talker' });
  eq(memory.facts().length, 3, 'üç şey');
  ok(!memory.remember('GitHub şifrem: hunter2abc').ok, 'şifre tutuldu');
  ok(!memory.remember('api key sk-abcdefghijklmnop1234').ok, 'anahtar tutuldu');
  const gone = memory.forget('perfume');
  ok(gone.ok && gone.removed.length === 1 && /perfume/.test(gone.removed[0].text), 'unutulmadı');
  ok(!memory.forget('olmayan bir şey').ok, 'olmayan şey unutuldu');
  ok(JSON.parse(fs.readFileSync(path.join(process.env.JEVIS_HOME, 'memory', 'removed.json'), 'utf-8')).length === 1, 'unutulan saklanmadı');
  memory.remember('perfume-mobil müşteri işi, Flutter ile yazılıyor');
  return memory.facts().map(f => f.text).join(' · ');
});

await test('Hafıza: eski sohbetlerde arama ("dün ne konuşmuştuk"), bulunmayan uydurulmaz', () => {
  const day = 86400000;
  const chat = (id, at, pairs) => fs.writeFileSync(path.join(process.env.JEVIS_HOME, 'chats', `${id}.json`), JSON.stringify({
    id, title: pairs[0][0], created: at, updated: at + 1000,
    entries: pairs.flatMap(([q, a], i) => [{ at: at + i * 100, role: 'user', text: q, source: 'bar' }, { at: at + i * 100 + 50, role: 'jevis', text: a, via: 'talk' }])
  }));
  mk(path.join(process.env.JEVIS_HOME, 'chats'));
  chat('c1', Date.now() - day, [['aiTinder projesinde eşleşme ekranını yeniden tasarlayalım', 'Olur, kartları büyütelim.'], ['Spotify\'da lofi çal', 'Çalıyor.']]);
  chat('c2', Date.now() - 3 * day, [['fatura klasörünü düzenle', 'Düzenledim.']]);
  const r = memory.search('aiTinder eşleşme ekranı');
  ok(r.talk.length && /eşleşme/.test(r.talk[0].said), 'sohbet bulunamadı');
  ok(/dün/.test(r.talk[0].when), `ne zaman: ${r.talk[0].when}`);
  ok(memory.search('perfume flutter').facts.length === 1, 'bilgi bulunamadı');
  eq(memory.searchLines('kuantum fiziği sınavı'), '', 'ilgisiz şey bulundu');
  ok(memory.asksPast('dün ne konuşmuştuk') && memory.asksPast('sana ne demiştim') && !memory.asksPast('Safari\'yi aç'), 'geçmiş sorusu');
  const recent = memory.recentExchanges({ n: 10 });
  ok(recent.length === 3 && recent.at(-1).said.includes('lofi'), 'son konuşmalar');
  return r.talk.map(x => `(${x.when}) ${x.said}`).join(' | ');
});

await test('Hafıza cümleleri: tut / listele / unut; hatırlatma ve sohbet hafıza değil', () => {
  const m = t => memory.memoryCommand(t);
  eq(m('bunu unutma: toplantılar salı günü'), { action: 'save', text: 'toplantılar salı günü' }, 'bunu unutma');
  eq(m('benim adım Berat bunu unutma'), { action: 'save', text: 'benim adım Berat' }, 'sonda');
  eq(m('şunu hatırla: kahveyi şekersiz içerim'), { action: 'save', text: 'kahveyi şekersiz içerim' }, 'şunu hatırla');
  eq(m('remember that I work at night'), { action: 'save', text: 'I work at night' }, 'remember that');
  eq(m('ne hatırlıyorsun'), { action: 'list' }, 'liste');
  eq(m('hakkımda ne biliyorsun'), { action: 'list' }, 'liste 2');
  eq(m('what do you remember about me'), { action: 'list' }, 'liste en');
  eq(m('şunu unut: perfume'), { action: 'forget', what: 'perfume' }, 'unut');
  for (const t of ['yarın toplantıyı hatırlat', 'bunu unut', 'merhaba nasılsın', 'unutma', 'dün ne konuşmuştuk']) eq(m(t), null, t);
  eq(quick.quickStep('bunu unutma: toplantılar salı günü')?.route, 'memory', 'kesin kural');
  return 'tamam';
});

await test('Sesle klavye ve tekerlek: kopyala, yapıştır, geri al, hepsini seç, kaydet, tuşlar, kaydırma', () => {
  const q = t => quick.quickStep(t);
  const keys = { 'kopyala': 'cmd+c', 'bunu kopyala': 'cmd+c', 'yapıştır': 'cmd+v', 'şuraya yapıştır': 'cmd+v', 'kes': 'cmd+x', 'geri al': 'cmd+z', 'yinele': 'cmd+shift+z', 'hepsini seç': 'cmd+a', 'kaydet': 'cmd+s',
    'dosyayı kaydet': 'cmd+s', "enter'a bas": 'return', 'enter': 'return', "escape'e bas": 'escape', "tab'a bas": 'tab', 'sil': 'delete', 'son kelimeyi sil': 'option+delete',
    'copy': 'cmd+c', 'paste': 'cmd+v', 'undo': 'cmd+z', 'select all': 'cmd+a', 'press enter': 'return' };
  for (const [t, k] of Object.entries(keys)) { const r = q(t); ok(r?.route === 'window_action' && r.args.keys === k, `${t} → ${JSON.stringify(r)}`); }
  eq(q('3 kere aşağı ok')?.args.moves?.join(' '), 'down down down', 'üç kere');
  eq(q('aşağı ok')?.args.keys, true, 'ok tuşu söylendi');
  // a bare direction is a direction: the app in front decides arrow key or wheel (core/arrows.js)
  for (const t of ['aşağı kaydır', 'scroll down']) eq(q(t)?.route, 'direction', t);
  const scroll = { 'biraz yukarı kaydır': ['up', 220], 'çok aşağı kaydır': ['down', 1400], 'aşağı in': ['down', 600], 'yukarı çık': ['up', 600], 'scroll up a little': ['up', 220] };
  for (const [t, [d, px]] of Object.entries(scroll)) { const r = q(t); ok(r?.route === 'scroll' && r.args.direction === d && r.args.pixels === px, `${t} → ${JSON.stringify(r)}`); }
  for (const t of ['en alta in', 'sayfanın sonuna git', 'en üste çık', 'sayfanın başına çık']) ok(q(t)?.args?.end === true, t);
  // not these: a desktop, a named button, a later thing, talk
  ok(q('okudukça kaydır') === null, 'okudukça kaydır kaydırma değil');
  eq(q('sağdaki masaüstüne geç')?.route, 'space_switch', 'masaüstü');
  eq(q("Kaydet'e bas")?.route, 'press_named', 'adı söylenen düğme');
  eq(q('sesi kıs')?.route, 'volume', 'ses');
  for (const t of ['bunu kopyalayıp arkadaşıma gönder', 'yukarıdaki yazıyı özetle', 'aşağıdaki linke tıkla ve formu doldur', 'kaydetmeden önce bana sor', 'neden kaydırdın']) ok(!['window_action', 'scroll'].includes(q(t)?.route), `${t} → ${JSON.stringify(q(t))}`);
  return `${Object.keys(keys).length} tuş, ${Object.keys(scroll).length + 4} kaydırma`;
});

await test('Claude oturumları Claude\'suz: listele, açık olana yaz, görevle yenisini aç; yazılan metin bölünmez', async () => {
  const q = t => quick.quickStep(t);
  for (const t of ['Claude oturumlarını göster', 'Claude ne durumda', 'claude bitti mi', 'cloud sessionlarını listele']) eq(q(t)?.route, 'claude_list', t);
  let r = q("jev'deki Claude'a şunu yaz: testleri çalıştır, sonra push'la");
  ok(r?.route === 'claude_send' && r.args.session === 'jev' && r.args.text === "testleri çalıştır, sonra push'la", JSON.stringify(r));
  eq(quick.splitSteps("jev'deki Claude'a şunu yaz: testleri çalıştır, sonra push'la").length, 1, 'metin bölündü');
  r = q("Claude'a de ki devam et");
  ok(r?.route === 'claude_send' && !r.args.session && r.args.text === 'devam et', JSON.stringify(r));
  r = q('perfume mobil projesindeki cloud oturumuna şunu yaz: yarın bakarız');
  ok(r?.route === 'claude_send' && /perfume.mobil/.test(r.args.session) && r.args.text === 'yarın bakarız', JSON.stringify(r));
  r = q("jev projesinde Claude'a şunu yaptır: giriş ekranı açılmıyor, sebebini bul ve düzelt");
  ok(r?.route === 'claude_start' && /jev$/.test(r.args.project) && r.args.task.startsWith('giriş ekranı'), JSON.stringify(r));
  r = q('perfume mobil projesinde yeni Claude oturumu aç ve şunu yaz: testleri çalıştır');
  ok(r?.route === 'claude_start' && /perfume.mobil/.test(r.args.project) && r.args.task === 'testleri çalıştır', JSON.stringify(r));
  eq(q('yeni Claude oturumu aç')?.route, 'claude_open', 'boş oturum');
  ok(!String(q('iCloud ayarlarını aç')?.route).startsWith('claude'), 'iCloud');
  // "şu videoyu aç" points at something (on the screen, in the talk): never a folder that happens to be called "video"
  mk(path.join(HOMEDIR, 'Desktop', 'video'));
  await computer.buildIndex({ reason: 'test' });
  eq(q('video klasörünü aç')?.route, 'open_item', 'klasör adıyla');
  for (const t of ['şu videoyu bi açsana', 'bu videoyu aç', 'şunu aç']) ok(q(t)?.route !== 'open_item', `${t} → ${JSON.stringify(q(t))}`);
  eq(q("şu Safari'yi aç")?.route, 'app_open', 'şu + uygulama');
  eq(q('açık uygulamaları say')?.route, 'apps_list', 'açık uygulamalar');
  eq(q('hangi uygulamalar açık')?.route, 'apps_list', 'açık uygulamalar 2');
  return 'tamam';
});

await test('Bir nefeste söylenen adımlar bölünür; tek adım bölünmez', () => {
  eq(quick.splitSteps("Chrome'u aç YouTube'a gir"), ["Chrome'u aç", "YouTube'a gir"], 'iki adım');
  eq(quick.splitSteps("Spotify'ı aç müziği başlat"), ["Spotify'ı aç", 'müziği başlat'], 'iki adım 2');
  eq(quick.splitSteps('sesi aç biraz').length, 1, 'tek adım');
  eq(quick.splitSteps('bana jev projesini aç').length, 1, 'tek adım 2');
  eq(quick.splitSteps('şunu yaz: kapıyı aç pencereyi kapat').length, 1, 'yazılacak metin');
  return 'tamam';
});

await test('Konuşan: bildikleri isteminde, NOTE satırı tutulur ve söylenmez', () => {
  ok(talkerPrompt().includes('Kısa cevapları sever') && talkerPrompt().includes('perfume-mobil müşteri işi'), 'bilinenler istemde yok');
  const spoken = [];
  const p = replyParser({ onSpeech: d => spoken.push(d) });
  for (const ch of 'SAY: Anladım, gece kuşusun.\nNOTE: Genelde gece çalışıyor.') p.feed(ch);
  const out = p.end();
  eq(out.note, 'Genelde gece çalışıyor.', 'not');
  ok(!spoken.join('').includes('NOTE') && !spoken.join('').includes('gece çalışıyor'), `not söylendi: ${spoken.join('')}`);
  const w = replyParser({}); w.feed('WORK: Bakıyorum.\nTASK: PDF\'leri topla.\nNOTE: PDF\'lerini Raporlar\'da tutar.');
  const wo = w.end();
  eq([wo.task, wo.note], ["PDF'leri topla.", "PDF'lerini Raporlar'da tutar."], 'görev ve not');
  const i = replyParser({ strict: true }); i.feed('IGNORE\nNOTE: bir şey'); eq(i.end().note, '', 'IGNORE notu');
  return out.say;
});

await test('Konuşma: kesin kuralın bildiği komut modele gitmez; not hafızaya; geçmiş sorusuna hafıza satırı; tohum bütün sohbetlerden', async () => {
  const asked = [];
  const kept = [];
  const jobs = [];
  const talker = {
    model: 'fake', available: () => ({ ok: true }),
    reply: async (message, { onKind, onSpeech }) => {
      asked.push(message);
      onKind('SAY'); onSpeech('Tamam.');
      return { kind: 'SAY', say: 'Tamam.', task: '', command: '', note: /gece/.test(message) ? 'Genelde gece çalışıyor.' : '', firstMs: 5, ms: 9 };
    }
  };
  const talk = createTalk({
    talker, speaker: null,
    startJob: ({ text, decision }) => { jobs.push({ text, decision }); return { done: Promise.resolve({ type: 'done', text: 'Yapıldı.', fast: true }), abort() {} }; },
    guessFast: async text => { const d = quick.quickStep(text); return { fast: Boolean(d), decision: { steps: [{ text, decision: d ? { ...d, intent: 'do_now', confidence: 1 } : { route: 'needs_brain', intent: 'chat', confidence: 1 } }], fast: Boolean(d), single: true } }; },
    memorize: fact => kept.push(fact),
    remembered: text => memory.searchLines(text, { max: 4, skip: text }),
    recall: () => memory.recentExchanges({ n: 16 })
  });
  const kinds = [];
  for (const text of ['kopyala', 'aşağı kaydır', 'ben genelde gece çalışırım', 'aiTinder eşleşme ekranı için dün ne konuşmuştuk']) kinds.push((await talk.handle({ text, source: 'bar' })).kind);
  eq(kinds, ['fast', 'fast', 'say', 'say'], 'türler');
  eq(asked.length, 2, 'modele giden cümle sayısı');
  eq(jobs.map(j => j.decision.steps[0].decision.route), ['window_action', 'direction'], 'hızlı yol');
  eq(kept, ['Genelde gece çalışıyor.'], 'not');
  ok(/\[Hafızadan:[\s\S]*eşleşme ekranını yeniden tasarlayalım/.test(asked[1]), `hafıza satırı yok: ${asked[1]}`);
  ok(/hızlı yol "kopyala" komutunu yaptı/.test(asked[0]), 'konuşan hızlı yolun yaptığını duymadı');
  const seed = talk.seed();
  ok(/\(dün [\d:]+\)/.test(seed) && /fatura klasörünü düzenle/.test(seed), `tohum: ${seed}`);
  return `${asked.length} model turu, ${jobs.length} hızlı iş`;
});

await test('Araçlar: memory_save / memory_search / memory_list / memory_forget', async () => {
  const say = async (name, args) => (await callTool(name, args)).content[0].text;
  ok(/aklımda/.test(await say('memory_save', { text: 'Annesinin adı Ayşe' })), 'kayıt');
  ok(/Ayşe/.test(await say('memory_list', {})), 'liste');
  ok(/Ayşe/.test(await say('memory_search', { query: 'annesinin adı' })), 'arama');
  ok(/eşleşme/.test(await say('memory_search', { query: 'aiTinder eşleşme' })), 'sohbet araması');
  ok(/Unuttum/.test(await say('memory_forget', { what: 'Ayşe' })), 'unutma');
  ok(!/Ayşe/.test(await say('memory_list', {})), 'hâlâ duruyor');
  ok(/tutmuyorum/.test(await say('memory_save', { text: 'banka şifrem: 4421xx' })), 'şifre');
  return 'tamam';
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed}/${passed + failed} geçti`);
process.exit(failed ? 1 : 0);
