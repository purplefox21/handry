// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The desktop helper's keys, typing and stopping, without posting one real event:
//   - shortcuts resolve through the keyboard layout (`keyplan`, dry): the current one and, by id and without selecting
//     them, the US and Turkish-Q ones: the 12 keys that differ, cmd+, / cmd+- / cmd+i, the shift and option layers, named
//     keys that keep their codes, a character the layout cannot make is an error (BAD_KEY), the cost;
//   - typing is cut into whole characters (`type --dry-run`: emoji, flags, long sequences, newlines);
//   - the stop between typing chunks, drag steps and glide steps (`--simulate`: the loops run, nothing is posted): the
//     STOP file written after the start, an older one ignored, SIGTERM, the button and modifier keys let go, the front
//     app changing, a confirmation dialog opening (not for Handry's own text);
//   - the accessibility switches record (`axrecord` / `axrestore`, no app is touched);
//   - the cover check `press` and `pressat` share (`cover`, read-only) and the Node side: NOT_FRONT → app forward once
//     and the same press again, the helper's answers in the user's language, the exit hook.
// The helper is built to a throwaway folder. Throwaway Handry home; no key, mouse or scroll event, no app is opened,
// activated or quit, no picture, no sound, no server.
// Usage: node tests/keyboard-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-keyboard-'));
const HOME = path.join(root, 'jevis');
Object.assign(process.env, { JEVIS_HOME: HOME, JEVIS_JEV: 'off', JEVIS_LANG: 'tr', JEVIS_TALKER: 'off', JEVIS_CALLER: 'Test · klavye' });
fs.mkdirSync(HOME, { recursive: true });
const STOP = path.join(HOME, 'STOP');

let desktop = null;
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

const HELPER = path.join(root, 'jevis-ax');
execFileSync('swiftc', ['-O', '-o', HELPER, path.join(ROOT, 'hands', 'ax-helper', 'main.swift')], { stdio: 'pipe' });
const env = () => ({ ...process.env, JEVIS_HOME: HOME });
const json = text => { try { return JSON.parse(text); } catch { return { raw: text }; } };

/** A helper call that finishes by itself: { status, ...answer }. */
function helper(args, extraEnv = {}) {
  const r = spawnSync(HELPER, args.map(String), { encoding: 'utf-8', env: { ...env(), ...extraEnv } });
  return { status: r.status, ...json(r.stdout) };
}
/** A helper call that is acted on while it runs (a signal, a file): { status, ...answer }. */
function helperDuring(args, delayMs, act, extraEnv = {}) {
  return new Promise(resolve => {
    const child = spawn(HELPER, args.map(String), { env: { ...env(), ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    const timer = setTimeout(() => act(child), delayMs);
    const kill = setTimeout(() => child.kill('SIGKILL'), 20000);
    child.on('exit', status => { clearTimeout(timer); clearTimeout(kill); resolve({ status, ...json(out) }); });
  });
}
const plan = (combo, layout) => helper(['keyplan', combo, ...(layout ? ['--layout', layout] : [])]);
const table = layout => helper(['keyplan', '--table', ...(layout ? ['--layout', layout] : [])]);

const US_ID = 'com.apple.keylayout.US';
const TR_ID = 'com.apple.keylayout.Turkish-QWERTY-PC';
const FR_ID = 'com.apple.keylayout.French';
const CMD = 0x100000, SHIFT = 0x20000, ALT = 0x80000, FN = 0x800000, PAD = 0x200000;

// the helper's fixed US table of character keys (what it used for every layout until now): 47 keys
const US_CODES = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17, 1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23,
  '=': 24, 9: 25, 7: 26, '-': 27, 8: 28, 0: 29, ']': 30, o: 31, u: 32, '[': 33, i: 34, p: 35, l: 37, j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43,
  '/': 44, n: 45, m: 46, '.': 47, '`': 50
};
// what the Turkish-QWERTY-PC layout makes on the keys where the US table has another character
const TR_DIFF = { 24: '-', 27: '*', 30: 'ü', 33: 'ğ', 34: 'ı', 39: 'i', 41: 'ş', 42: ',', 43: 'ö', 44: '.', 47: 'ç', 50: '<' };

const usOk = table(US_ID).layout === US_ID;
const trOk = table(TR_ID).layout === TR_ID;
const frOk = table(FR_ID).layout === FR_ID;

try {
  // ---------------------------------------------------------------------------------------------------------------
  // Keys through the layout

  await check('Komut listesinde keyplan ve axrestore var', () => {
    const cmds = json(execFileSync(HELPER, ['help'], { encoding: 'utf-8' })).commands;
    return cmds.includes('keyplan') && cmds.includes('axrestore');
  });

  await check('Yürürlükteki düzen: cmd+, cmd+- cmd+i düzenin kendi tablosundaki tuşa gider (yeni kod tablosu yok)', () => {
    const t = table();
    const codeOf = ch => Object.entries(t.base).find(([, c]) => c === ch)?.[0];
    const rows = [',', '-', 'i', '=', '.', '/', ';', "'"].filter(ch => codeOf(ch) !== undefined);
    const bad = rows.filter(ch => { const p = plan(`cmd+${ch}`); return !(p.layout === t.layout && p.code === Number(codeOf(ch)) && p.flags === CMD && p.via === 'layout'); });
    return { ok: Boolean(t.layout) && rows.length >= 4 && bad.length === 0, note: `${t.layout}: ${rows.join(' ')}${bad.length ? `; yanlış: ${bad}` : ''}` };
  });

  await check('Turkish-QWERTY-PC: 47 tuştan tam 12\'si ABD tablosundan farklı (kodlar ve harfler sahiden bunlar)', () => {
    if (!trOk) return { ok: true, note: 'bu Mac\'te yüklü değil, atlandı' };
    const t = table(TR_ID).base;
    const diff = Object.entries(US_CODES).filter(([ch, code]) => t[code] !== ch).map(([, code]) => code).sort((a, b) => a - b);
    const want = Object.keys(TR_DIFF).map(Number).sort((a, b) => a - b);
    const same = want.every(code => t[code] === TR_DIFF[code]);
    return { ok: diff.length === 12 && JSON.stringify(diff) === JSON.stringify(want) && same, note: `farklı: ${diff.join(',')}` };
  });

  await check('Turkish-QWERTY-PC (kimlikle, seçmeden): cmd+, → 42, cmd+- → 24, cmd+i → 39, cmd+ı → 34, cmd+ö → 43', () => {
    if (!trOk) return { ok: true, note: 'yüklü değil, atlandı' };
    const want = { ',': 42, '-': 24, i: 39, ı: 34, ö: 43, ç: 47, ş: 41, ğ: 33, ü: 30 };
    const bad = Object.entries(want).filter(([ch, code]) => { const p = plan(`cmd+${ch}`, TR_ID); return !(p.code === code && p.flags === CMD && p.layout === TR_ID); });
    return { ok: bad.length === 0, note: bad.map(([ch]) => ch).join(' ') };
  });

  await check('Turkish-QWERTY-PC: cmd+[ ve cmd+= bir tuşun üst katmanından: option / shift eklenir (düz tuş değil)', () => {
    if (!trOk) return { ok: true, note: 'yüklü değil, atlandı' };
    const bracket = plan('cmd+[', TR_ID), equals = plan('cmd+=', TR_ID), plain = plan('cmd+shift+z', TR_ID);
    return {
      ok: (bracket.flags & ALT) !== 0 && (bracket.flags & CMD) !== 0 && bracket.layer === 'cmd+option' && (equals.flags & SHIFT) !== 0 && equals.code === 29 && plain.flags === (CMD | SHIFT) && plain.code === 6,
      note: `[ → ${bracket.code} ${bracket.modifiers}; = → ${equals.code} ${equals.modifiers}`
    };
  });

  await check('cmd+plus ve cmd+minus (yakınlaştırma): sayı tuş takımı, her düzende aynı tuş, shift yok', () => {
    const all = [plan('cmd+plus'), plan('cmd+minus'), ...(trOk ? [plan('cmd+plus', TR_ID), plan('cmd+minus', TR_ID)] : [])];
    return { ok: all.every((p, i) => p.code === (i % 2 ? 78 : 69) && (p.flags & CMD) !== 0 && (p.flags & SHIFT) === 0), note: all.map(p => p.code).join(', ') };
  });

  await check('ABD düzeni (kimlikle): 47 tuşun hepsi eski tablodaki koda gider, bayrak sadece cmd', () => {
    if (!usOk) return { ok: true, note: 'yüklü değil, atlandı' };
    const bad = Object.entries(US_CODES).filter(([ch, code]) => { const p = plan(`cmd+${ch}`, US_ID); return !(p.code === code && p.flags === CMD); });
    return { ok: bad.length === 0, note: bad.map(([ch]) => ch).join(' ') };
  });

  await check('Fransızca düzeni: rakamlar shift katmanında (cmd+1 → shift eklenir)', () => {
    if (!frOk) return { ok: true, note: 'yüklü değil, atlandı' };
    const p = plan('cmd+1', FR_ID);
    return { ok: (p.flags & SHIFT) !== 0 && (p.flags & CMD) !== 0, note: `${p.code} ${p.modifiers}` };
  });

  await check('Adlı tuşlar hangi düzende olursa olsun kendi kodunu korur (return, tab, space, f5, ok tuşları, home)', () => {
    const named = { return: 36, enter: 36, tab: 48, space: 49, escape: 53, delete: 51, f5: 96, home: 115, left: 123, right: 124, down: 125, up: 126 };
    const layouts = [undefined, ...(usOk ? [US_ID] : []), ...(trOk ? [TR_ID] : [])];
    const bad = [];
    for (const layout of layouts) for (const [name, code] of Object.entries(named)) {
      const p = plan(`ctrl+${name}`, layout);
      if (p.code !== code || p.via !== 'named') bad.push(`${layout || 'şimdiki'}:${name}`);
    }
    const arrow = plan('left'), home = plan('home');
    const flagsOk = (arrow.flags & (PAD | FN)) === (PAD | FN) && (home.flags & FN) === FN && (home.flags & PAD) === 0;
    return { ok: bad.length === 0 && flagsOk, note: bad.join(' ') };
  });

  await check('Düzenin üretemediği karakter açık hata verir (BAD_KEY, düzen adı ve karakter), başka tuşa basılmaz', () => {
    if (!usOk) return { ok: true, note: 'ABD düzeni yüklü değil, atlandı' };
    const r = plan('cmd+ğ', US_ID);
    return { ok: r.status !== 0 && r.code === 'BAD_KEY' && r.layout === US_ID && r.key === 'ğ' && r.combo === 'cmd+ğ' && r.code !== undefined && r.flags === undefined && /ğ/.test(r.error), note: r.error };
  });

  await check('Bilinmeyen adlı tuş ve tuşsuz kısayol hata verir', () => {
    const a = plan('cmd+nosuchkey'), b = plan('cmd+shift');
    const c = plan('cmd+a', 'com.apple.keylayout.NoSuchLayout');
    return a.status !== 0 && a.code === 'BAD_KEY' && b.status !== 0 && b.code === 'BAD_KEY' && c.status !== 0 && c.code === 'NO_LAYOUT';
  });

  await check('Maliyet: düzenden tuş bulmak milisaniyenin kesri (olay sistemi kurulumu ayrı; tuşa basmak onu zaten öder)', () => {
    const runs = ['cmd+,', 'cmd+i', 'cmd+[', 'cmd+=', 'shift+x'].map(c => plan(c));
    const worst = Math.max(...runs.map(r => r.ms));
    return { ok: worst < 5, note: `en yavaşı ${worst} ms (kurulum ${runs[0].setupMs} ms)` };
  });

  await check('Uygulamanın kullandığı kısayollar (quick.js, profiller) şimdiki düzende, ABD ve Turkish-Q\'da çözülür; hangisi eski koda dayanıyordu', async () => {
    const { listProfiles } = await import('../core/profiles.js');
    const combos = new Set(['cmd+w', 'ctrl+tab', 'ctrl+shift+tab', 'ctrl+cmd+f', 'cmd+z', 'cmd+x', 'cmd+v', 'cmd+tab', 'cmd+t', 'cmd+space', 'cmd+shift+z', 'cmd+s', 'cmd+r', 'cmd+n', 'cmd+f',
      'cmd+c', 'cmd+alt+w', 'cmd+a', 'cmd+]', 'cmd+[', 'option+delete', 'ctrl+left', 'ctrl+right']);
    const profiles = typeof listProfiles === 'function' ? listProfiles() : [];
    for (const p of profiles) for (const cmd of p.commands || []) {
      if (cmd.do?.key) combos.add(cmd.do.key);
      for (const k of cmd.do?.keys || []) if (typeof k === 'string') combos.add(k);
    }
    const layouts = [undefined, ...(usOk ? [US_ID] : []), ...(trOk ? [TR_ID] : [])];
    const bad = [];
    const moved = [];
    for (const combo of combos) for (const layout of layouts) {
      const p = plan(combo, layout);
      if (p.status !== 0) { bad.push(`${layout || 'şimdiki'}:${combo}`); continue; }
      if (layout === TR_ID && p.via === 'layout' && US_CODES[combo.split('+').pop()] !== undefined && US_CODES[combo.split('+').pop()] !== p.code) moved.push(combo);
    }
    return { ok: bad.length === 0 && combos.size > 20, note: `${combos.size} kısayol${bad.length ? `; çözülmeyen: ${bad}` : ''}; Turkish-Q'da eski koddan ayrılan: ${moved.join(' ') || '-'}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Typing in whole characters

  const chunksOf = text => helper(['type', '--dry-run', text]);
  const flat = r => r.chunks.flat();
  const segment = s => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].length;

  await check('Yazı bütün karakterlerle bölünür: emoji, aile (ZWJ), bayrak, ten rengi, birleşik harf ortadan kesilmez', () => {
    const text = 'Merhaba 👨‍👩‍👧‍👦 dünya 🇹🇷 👍🏽 e\u0301 test the quick brown fox 🧑🏽‍💻 jumps over';
    const r = chunksOf(text);
    const chunks = flat(r);
    const joined = chunks.map(c => c.text).join('');
    const cuts = chunks.filter(c => segment(c.text) !== c.chars || !c.text.isWellFormed());
    return {
      ok: r.ok && joined === text && chunks.every(c => c.units <= 16) && cuts.length === 0 && r.chars === segment(text) && chunks.reduce((n, c) => n + c.chars, 0) === segment(text),
      note: `${chunks.length} parça; en uzunu ${r.maxUnits} birim; bölünen: ${cuts.map(c => c.text)}`
    };
  });

  await check('Parça 16 birimi geçmez; uzun karakter (17-20 birim) tek parça; 20\'yi aşan dizi sürrogat çiftini bölmeden skalar sınırından kesilir', () => {
    const family = '👨‍👩‍👧‍👦'; // 11 units
    const huge = '👩🏽‍👩🏽‍👧🏽‍👦🏽‍👦🏽‍👦🏽'; // one grapheme, more than 20 units
    const text = `${'x'.repeat(15)}${family}${'y'.repeat(10)}${huge}z`;
    const r = chunksOf(text);
    const chunks = flat(r);
    const joined = chunks.map(c => c.text).join('');
    return {
      ok: joined === text && chunks.every(c => c.units <= 20 && c.text.isWellFormed()) && chunks.filter(c => c.units > 16).every(c => c.chars <= 1) && r.chars === segment(text),
      note: `${chunks.map(c => c.units).join(',')} birim`
    };
  });

  await check('Satır sonları satır olur (her satır ayrı parçalanır), düz yazı eskisi gibi 16\'lık', () => {
    const r = chunksOf(`a${'b'.repeat(40)}\n👍🏽c\n\nson`);
    const t = chunksOf('x'.repeat(40));
    return { ok: r.lines === 4 && r.chunks[1][0].text === '👍🏽c' && r.chunks[2].length === 0 && flat(t).map(c => c.units).join(',') === '16,16,8', note: `${r.lines} satır` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Stopping (--simulate: the loops run, nothing is posted)

  const longText = 'a'.repeat(1600);
  const sim = (...rest) => ['type', '--simulate', '--pace-ms', '10', ...rest];
  const writeStop = () => fs.writeFileSync(STOP, JSON.stringify({ at: Date.now(), reason: 'test' }));

  await check('Yazarken STOP dosyası (yardımcı başladıktan sonra yazılan) parçalar arasında durdurur: STOPPED, çıkış 3, kaç karakter yazıldığı', async () => {
    fs.rmSync(STOP, { force: true });
    const r = await helperDuring([...sim('--no-front-check', longText)], 250, writeStop);
    fs.rmSync(STOP, { force: true });
    return { ok: r.status === 3 && r.code === 'STOPPED' && r.reason === 'stop' && r.typed > 0 && r.typed < r.total && r.total === 1600 && r.released.length === 0, note: `${r.typed}/${r.total}` };
  });

  await check('Yardımcıdan eski bir STOP dosyası yazmayı durdurmaz', () => {
    fs.writeFileSync(STOP, '{"at":1}');
    const old = (Date.now() - 120000) / 1000;
    fs.utimesSync(STOP, old, old);
    const r = helper([...sim('--no-front-check', 'hello 👍🏽 world')]);
    fs.rmSync(STOP, { force: true });
    return { ok: r.status === 0 && r.ok && r.typed === 13 && r.chunks.join('') === 'hello 👍🏽 world', note: JSON.stringify(r).slice(0, 100) };
  });

  await check('SIGTERM yazarken: işlem hemen ölmez, bir sonraki parçada STOPPED (reason signal) diye biter', async () => {
    const r = await helperDuring([...sim('--no-front-check', longText)], 250, c => c.kill('SIGTERM'));
    return { ok: r.status === 3 && r.code === 'STOPPED' && r.reason === 'signal' && r.typed > 0 && r.typed < r.total, note: `${r.typed}/${r.total}` };
  });

  await check('Sürüklerken SIGTERM: basılı sol tuş başlangıç noktasında bırakılır, alt ve cmd en son basılan önce kaldırılır', async () => {
    const r = await helperDuring(['drag', 100, 100, 900, 700, '--mods', 'alt,cmd', '--simulate', '--pace-ms', 30], 350, c => c.kill('SIGTERM'));
    return { ok: r.status === 3 && r.code === 'STOPPED' && JSON.stringify(r.released) === JSON.stringify(['leftMouseUp', 'keyUp:cmd', 'keyUp:alt']), note: JSON.stringify(r.released) };
  });

  await check('Sürüklerken STOP dosyası da aynı şekilde bırakır; tuş basılı değilken (başta) durursa bırakacak bir şey yok', async () => {
    fs.rmSync(STOP, { force: true });
    const during = await helperDuring(['drag', 100, 100, 900, 700, '--mods', 'shift', '--simulate', '--pace-ms', 30], 350, writeStop);
    fs.rmSync(STOP, { force: true });
    return { ok: during.status === 3 && during.reason === 'stop' && JSON.stringify(during.released) === JSON.stringify(['leftMouseUp', 'keyUp:shift']), note: JSON.stringify(during.released) };
  });

  await check('Sürükleme bitince hiçbir şey basılı kalmaz: normal bitişte released yok, olaylar sayılır', () => {
    const r = helper(['drag', 10, 10, 120, 40, '--simulate', '--pace-ms', 1]);
    return { ok: r.status === 0 && r.ok && r.simulated && r.posted >= r.steps + 2, note: `${r.posted} olay` };
  });

  await check('İnsan hızında kayan fare (glide) adımlar arasında STOP dosyasına bakar', async () => {
    fs.rmSync(STOP, { force: true });
    const r = await helperDuring(['glide', 6000, 6000, '--simulate', '--pace-ms', 12], 250, writeStop, { JEVIS_HUMAN: '1' });
    fs.rmSync(STOP, { force: true });
    return { ok: r.status === 3 && r.code === 'STOPPED' && r.reason === 'stop', note: JSON.stringify(r).slice(0, 120) };
  });

  const frontFile = path.join(root, 'front');
  await check('Yazarken öndeki uygulama değişirse durur: FRONT_CHANGED, kaç karakter yazıldı (kalanı gönderilmez)', async () => {
    fs.writeFileSync(frontFile, '111');
    const r = await helperDuring([...sim('--fake-front', frontFile, longText)], 250, () => fs.writeFileSync(frontFile, '222'));
    return { ok: r.status === 1 && r.code === 'FRONT_CHANGED' && r.typed > 0 && r.typed < r.total && r.total === 1600 && /karakterin \d+'i yazıldı/.test(r.error), note: `${r.typed}/${r.total}` };
  });

  await check('Öndeki uygulama aynı kaldıkça yazma biter; --no-front-check değişmeyi yok sayar', async () => {
    fs.writeFileSync(frontFile, '111');
    const same = helper([...sim('--fake-front', frontFile, 'bir iki üç')]);
    const off = await helperDuring([...sim('--fake-front', frontFile, '--no-front-check', 'a'.repeat(300))], 100, () => fs.writeFileSync(frontFile, '222'));
    return { ok: same.status === 0 && same.typed === 10 && off.status === 0 && off.typed === 300, note: `${same.typed}, ${off.typed}` };
  });

  const confirming = path.join(HOME, 'confirming.json');
  await check('Handry\'nin onay penceresi açılırsa yazma durur; metin Handry\'nin kendisine yazılıyorsa durmaz', async () => {
    fs.writeFileSync(frontFile, '111');
    const open = () => fs.writeFileSync(confirming, JSON.stringify({ pid: process.pid, until: Date.now() + 60000 }));
    const stopped = await helperDuring([...sim('--fake-front', frontFile, longText)], 250, open);
    fs.rmSync(confirming, { force: true });
    fs.writeFileSync(confirming, JSON.stringify({ pid: process.pid, until: Date.now() + 60000 }));
    const meant = helper([...sim('--fake-front', frontFile, '--front-is-handry', 'Handry için yazı')]);
    const expired = (() => { fs.writeFileSync(confirming, JSON.stringify({ pid: process.pid, until: Date.now() - 1000 })); return helper([...sim('--fake-front', frontFile, 'eski dosya')]); })();
    fs.rmSync(confirming, { force: true });
    return { ok: stopped.code === 'FRONT_CHANGED' && stopped.front === 'Handry' && stopped.typed < stopped.total && meant.status === 0 && meant.typed === 16 && expired.status === 0, note: `${stopped.typed}/${stopped.total}` };
  });

  await check('Yardımcıyı başlatan süreç gittiyse (iş iptal edildi) yetim kalan yardımcı yazmayı keser', async () => {
    // a shell starts the helper in the background and leaves after a moment: the helper's parent is gone while it types
    const out = path.join(root, 'orphan.json');
    spawnSync('/bin/sh', ['-c', `"${HELPER}" type --simulate --pace-ms 10 --no-front-check "${'a'.repeat(3200)}" > "${out}" 2>/dev/null < /dev/null & sleep 0.5`], { env: env() });
    // (after half a second the shell is gone and the helper's parent is init: it ends the next time it looks)
    let r = {};
    for (let i = 0; i < 40 && !r.code; i++) { await sleep(150); r = json(fs.existsSync(out) ? fs.readFileSync(out, 'utf-8') : ''); }
    return { ok: r.code === 'STOPPED' && r.reason === 'orphan' && r.typed < r.total, note: JSON.stringify(r).slice(0, 110) };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Accessibility switches left on in other apps

  const state = path.join(HOME, 'ax-switched.json');
  await check('Açılan erişilebilirlik anahtarı tek küçük dosyaya yazılır (pid, başlangıç zamanı, öznitelik), aynısı iki kez yazılmaz, ölü süreçler dosyadan düşer', () => {
    fs.rmSync(state, { force: true });
    const a = helper(['axrecord', '--pid', process.pid, '--attr', 'AXManualAccessibility']);
    helper(['axrecord', '--pid', process.pid, '--attr', 'AXManualAccessibility']);
    helper(['axrecord', '--pid', process.pid, '--attr', 'AXEnhancedUserInterface']);
    const first = JSON.parse(fs.readFileSync(state, 'utf-8')).switched;
    // an entry of a process that is gone (an old pid and start time) goes with the next write; a record without a start time is never written
    const dead = 999999;
    fs.writeFileSync(state, JSON.stringify({ switched: [...first, { pid: dead, started: 1700000000000, bundleId: 'x.gone', attribute: 'AXManualAccessibility' }] }));
    helper(['axrecord', '--pid', dead, '--attr', 'AXManualAccessibility']);
    const none = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf-8')).switched : [];
    helper(['axrecord', '--pid', process.pid, '--attr', 'AXManualAccessibility']);
    const after = JSON.parse(fs.readFileSync(state, 'utf-8')).switched;
    const mode = fs.statSync(state).mode & 0o777;
    return {
      ok: a.ok && first.length === 2 && first.every(e => e.pid === process.pid && e.started > 1e12) && none.length === 3 && after.length === 2 && !after.some(e => e.pid === dead) && mode === 0o600 && fs.statSync(state).size < 600,
      note: `${after.length} kayıt, ${mode.toString(8)}, ${fs.statSync(state).size} bayt`
    };
  });

  await check('axrestore --dry-run kaydı gösterir ve dosyaya dokunmaz; aynı süreç = sameProcess', () => {
    const r = helper(['axrestore', '--dry-run']);
    return { ok: r.ok && r.dryRun && r.recorded === 2 && r.entries.every(e => e.sameProcess && e.result === 'would restore') && fs.existsSync(state), note: JSON.stringify(r.entries[0]) };
  });

  await check('axrestore: süreç gitmişse ya da başlangıç zamanı başkaysa (pid yeniden kullanıldı) hiçbir şey kapatılmaz, kayıt boşalır', () => {
    fs.writeFileSync(state, JSON.stringify({ switched: [
      { pid: 999999, started: 1700000000000, bundleId: 'x.gone', attribute: 'AXManualAccessibility' },
      { pid: process.pid, started: 1700000000000, bundleId: 'x.reused', attribute: 'AXEnhancedUserInterface' }
    ] }));
    const r = helper(['axrestore']);
    return { ok: r.ok && r.recorded === 2 && r.gone === 2 && r.restored === 0 && r.failed === 0 && !fs.existsSync(state), note: JSON.stringify(r).slice(0, 140) };
  });

  await check('axrestore: aynı süreçte anahtarı kapatmayı dener (bu süreçte öznitelik yok: başarısız sayılır), sonra kayıt boşalır; kayıt yokken sessiz', () => {
    helper(['axrecord', '--pid', process.pid, '--attr', 'AXManualAccessibility']);
    const r = helper(['axrestore']);
    const none = helper(['axrestore']);
    return { ok: r.ok && r.recorded === 1 && r.restored + r.failed === 1 && r.gone === 0 && !fs.existsSync(state) && none.ok && none.recorded === 0, note: JSON.stringify(r).slice(0, 140) };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // The cover check press / pressat share (read-only)

  await check('Örtü kontrolü: noktanın üstündeki uygulama kendisi değilse tıklama reddedilir, kendisiyse geçer (cover, salt okunur)', () => {
    const here = helper(['cover', 8, 4]);
    if (!here.ok || !here.topPid) return { ok: true, note: 'bu noktada pencere yok, atlandı' };
    const own = helper(['cover', 8, 4, '--pid', here.ownerPid]);
    const other = helper(['cover', 8, 4, '--pid', 1]);
    return { ok: own.covered === false && other.covered === true && /üstünde başka bir pencere/.test(other.message), note: `${here.topApp} (${here.topPid}): ${other.message}` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // The Node side

  desktop = await import('../hands/desktop.js');

  await check('press: NOT_FRONT gelirse uygulama bir kez öne alınır ve aynı bağımsız değişkenlerle (--expect dahil) yeniden denenir', async () => {
    const calls = [];
    let presses = 0;
    desktop.useFakeHelper(args => {
      calls.push(args.map(String));
      if (args[0] === 'trusted') return { trusted: true };
      if (args[0] === 'press') {
        presses++;
        if (presses === 1) throw Object.assign(new Error('Tıklanmadı: öğenin üstünde başka bir pencere var.'), { code: 'NOT_FRONT' });
        return { ok: true, method: 'click', x: 5, y: 6 };
      }
      if (args[0] === 'activate') return { ok: true };
      return { ok: true };
    });
    const r = await desktop.pressPath('w.3.1', { pid: 777, expect: 'Kaydet' });
    const order = calls.map(c => c[0]).filter(c => c !== 'trusted');
    const presses2 = calls.filter(c => c[0] === 'press');
    return { ok: r.method === 'click' && order.join(',') === 'press,activate,press' && presses2.length === 2 && JSON.stringify(presses2[0]) === JSON.stringify(presses2[1]) && presses2[0].includes('--expect') && presses2[0].includes('Kaydet')
      && calls.find(c => c[0] === 'activate').join(' ') === 'activate --pid 777', note: order.join(' → ') };
  });

  await check('press: ikinci denemede de NOT_FRONT ise hata olarak çıkar (tek kez öne alınır, sonsuz döngü yok); başka hatalar yeniden denenmez', async () => {
    const calls = [];
    let mode = 'covered';
    desktop.useFakeHelper(args => {
      calls.push(args[0]);
      if (args[0] === 'trusted') return { trusted: true };
      if (args[0] === 'press') throw Object.assign(new Error(mode === 'covered' ? 'covered' : 'stale'), { code: mode === 'covered' ? 'NOT_FRONT' : 'STALE' });
      return { ok: true };
    });
    const first = await desktop.pressPath('w.1', { pid: 5, expect: 'x' }).catch(e => e);
    const afterCovered = calls.filter(c => c !== 'trusted').join(',');
    calls.length = 0;
    mode = 'stale';
    const second = await desktop.pressPath('w.1', { pid: 5, expect: 'x' }).catch(e => e);
    return { ok: first.code === 'NOT_FRONT' && afterCovered === 'press,activate,press' && second.code === 'STALE' && calls.filter(c => c !== 'trusted').join(',') === 'press', note: `${afterCovered} | ${calls}` };
  });

  await check('Başarılı ilk basış öne almaz; ensureFront çağrısı da eskisi gibi', async () => {
    const calls = [];
    desktop.useFakeHelper(args => { calls.push(args[0]); return args[0] === 'trusted' ? { trusted: true } : { ok: true, method: 'AXPress' }; });
    await desktop.pressPath('w.1', { pid: 5, expect: '' });
    return calls.filter(c => c !== 'trusted').join(',') === 'press';
  });

  await check('Yardımcının yeni cevap kodları kullanıcının dilinde hataya çevrilir (STOPPED, FRONT_CHANGED, BAD_KEY)', async () => {
    const err = out => desktop._helperError(out);
    const tr = [err({ code: 'STOPPED', reason: 'stop', typed: 12, total: 80 }), err({ code: 'FRONT_CHANGED', front: 'Safari', typed: 30, total: 90 }), err({ code: 'BAD_KEY', key: 'ğ', layout: 'com.apple.keylayout.US', combo: 'cmd+ğ' })];
    process.env.JEVIS_LANG = 'en';
    const en = [err({ code: 'STOPPED', reason: 'stop', typed: 12, total: 80 }), err({ code: 'FRONT_CHANGED', front: 'Safari', typed: 30, total: 90 }), err({ code: 'BAD_KEY', key: 'ğ', layout: 'com.apple.keylayout.US', combo: 'cmd+ğ' })];
    const cancelled = err({ code: 'STOPPED', reason: 'signal' });
    process.env.JEVIS_LANG = 'tr';
    return {
      ok: tr[0].code === 'STOPPED' && /acil durdurma/.test(tr[0].message) && /12/.test(tr[0].message) && tr[1].code === 'FRONT_CHANGED' && /Safari/.test(tr[1].message) && /30/.test(tr[1].message) && tr[1].typed === 30
        && tr[2].code === 'BAD_KEY' && /üretemiyor/.test(tr[2].message)
        && /emergency stop/.test(en[0].message) && /came to the front/.test(en[1].message) && /can't type/.test(en[2].message)
        && cancelled.code === 'STOPPED' && !/acil durdurma/.test(cancelled.message) && err({ code: 'BAD_KEY' }) === null && err({ code: 'NOT_FRONT' }) === null,
      note: `${tr[0].message} | ${en[1].message}`
    };
  });

  await check('Uygulama sunucusu kapanırken anahtarları geri kapatır: kayıt yoksa ya da sahte yardımcıyla hiçbir şey çalışmaz', () => {
    desktop.useFakeHelper(() => ({ ok: true }));
    const withFake = desktop.restoreAccessSwitches();
    desktop.useFakeHelper(null);
    const noFile = desktop.restoreAccessSwitches();
    return withFake === null && noFile === null && typeof desktop.restoreAccessSwitches === 'function';
  });
} finally {
  try { desktop?.useFakeHelper(null); } catch {}
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
