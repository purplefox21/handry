// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Modes (presets): "eller serbest moduna geç", "switch to game mode"… go to the 'preset' route with the right name
// and write ~/.jevis/preset-request.json for the app (app/macos/Presets.swift applies it); the sentences of the single
// switches keep their own routes ("oyun modu aç" game mode's arrow keys, "sessiz moda geç" silent mode, "karanlık moda
// geç" dark mode). Throwaway Handry home, Jev and the talker off; no app, window, key or sound.
// Usage: node tests/presets-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-presets-'));
Object.assign(process.env, { JEVIS_HOME: path.join(root, 'jevis'), JEVIS_JEV: 'off', JEVIS_LANG: 'tr', JEVIS_TALKER: 'off' });
fs.mkdirSync(process.env.JEVIS_HOME, { recursive: true });
const REQUEST = path.join(process.env.JEVIS_HOME, 'preset-request.json');

let passed = 0;
let total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 4).join('\n            ')}` : ''}`);
}

try {
  const quick = await import('../core/quick.js');
  const router = await import('../core/router.js');
  const { PRESETS } = await import('../core/presets.js');

  const want = {
    'eller serbest moduna geç': 'hands-free', 'eller serbest moda geç': 'hands-free', 'eller serbest modunu aç': 'hands-free',
    'günlük moda geç': 'everyday', 'günlük moduna geç': 'everyday', 'hadi günlük moduna geç lütfen': 'everyday', 'normal moda geç': 'everyday',
    'sessiz çalışma moduna geç': 'quiet-work', 'sessiz çalışma moda geç': 'quiet-work',
    'oyun moduna geç': 'game', 'oyun moduna gir': 'game',
    'switch to hands-free mode': 'hands-free', 'hands-free mode': 'hands-free', 'switch to everyday mode': 'everyday', 'quiet work mode': 'quiet-work',
    'switch to game mode': 'game', 'go to game mode': 'game'
  };
  const keep = {
    'oyun modu aç': 'arrow_mode', 'oyun modunu kapat': 'arrow_mode', 'oyun modu': 'arrow_mode', 'game mode': 'arrow_mode', 'turn on game mode': 'arrow_mode',
    'sessiz mod aç': 'silent', 'sessiz moda geç': 'silent', 'sessiz modu kapat': 'silent', 'turn on silent mode': 'silent',
    'ekranı izle': 'watch', 'imleci büyüt': 'cursor'
  };

  await check('Mod cümleleri preset rotasına, doğru adla; kesin kural, zincire girebilir, tetikleyiciye girmez', () => {
    const bad = [];
    for (const [t, name] of Object.entries(want)) {
      const q = quick.quickStep(t);
      if (q?.route !== 'preset' || q.args.name !== name || !q.certain) bad.push(`${t} → ${JSON.stringify(q)}`);
    }
    if (!quick.CHAINABLE.has('preset')) bad.push('CHAINABLE');
    if (!quick.NOT_TRIGGERABLE.has('preset')) bad.push('NOT_TRIGGERABLE');
    return { ok: !bad.length, note: bad.length ? bad.join(' | ') : `${Object.keys(want).length} cümle` };
  });

  await check('Tek anahtarların cümleleri eski rotalarında (oyun modu = ok tuşları, sessiz mod, izleme, imleç); karanlık moda geç mod değil', () => {
    const bad = [];
    for (const [t, route] of Object.entries(keep)) { const q = quick.quickStep(t); if (q?.route !== route) bad.push(`${t} → ${q?.route}`); }
    for (const t of ['karanlık moda geç', 'koyu moda geç', 'uçak moduna geç', 'oyun oynayalım', 'günlük ne yaptım', 'eller serbest']) {
      const q = quick.quickStep(t);
      if (q?.route === 'preset') bad.push(`yakalandı: ${t}`);
    }
    return { ok: !bad.length, note: bad.length ? bad.join(' | ') : `${Object.keys(keep).length} cümle yerinde` };
  });

  await check('Hızlı yoldan: istek dosyası { name, at } yazılır, cevap tek kısa cümle; dört mod tanımı uygulamadakiyle aynı biçimde', async () => {
    const outs = [];
    for (const t of ['oyun moduna geç', 'eller serbest moduna geç']) {
      const before = Date.now();
      const r = await router.tryFast(t, () => {});
      const req = JSON.parse(fs.readFileSync(REQUEST, 'utf-8'));
      outs.push({ t, handled: r.handled, text: r.text, req, fresh: req.at >= before });
    }
    const [a, b] = outs;
    const shape = Object.values(PRESETS).every(p => typeof p.voice === 'boolean' && typeof p.silent === 'boolean' && typeof p.arrows === 'boolean' && p.pointer === 'mouse' && typeof p.watch.on === 'boolean')
      && PRESETS.game.watch.perMinute === 5 && PRESETS.game.arrows && PRESETS['quiet-work'].silent && !PRESETS.everyday.voice && PRESETS['hands-free'].watch.perMinute === 'auto';
    return { ok: a.handled && b.handled && a.req.name === 'game' && b.req.name === 'hands-free' && a.fresh && b.fresh && /Oyun moduna/.test(a.text) && /Eller Serbest/.test(b.text) && shape,
      note: outs.map(o => `"${o.text}" ${JSON.stringify(o.req)}`).join(' · ') };
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
