// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The pilot (core/pilot.js), Handry's single mind: one warm `claude` session that talks and uses the tools.
// No real model, no real tool, nothing on the screen; a throwaway Handry home:
//   - settings and the safety switches (test servers never reach a real model), the CLI arguments (no --safe-mode,
//     MCP flags, --resume), the prompt in both languages;
//   - the reply parser: speech streams, "-" / "\-" dropped also in pieces, IGNORE, NOTE never spoken,
//     WORK / ADD / NEW / CANCEL with ANSWER, speech before WORK kept;
//   - whole turns against a FAKE `claude` (tests/fixtures/fake-claude.mjs, stream-json like the real CLI): tools,
//     interrupt, add() folded in and during the closing round trip, the session id file and --resume, a failing
//     --resume, rotation at maxTurns and at the context size, a dying process, the first-event limit, usage lines;
//   - the scripted transport (JEVIS_PILOT_SCRIPT) and an in-process transport;
//   - mcp/server.js with JEVIS_TOOLSET=pilot lists the basic set + a few + more_tools; "basic" unchanged.
// node tests/pilot-e2e.mjs --live (optional, last): a few real Sonnet 5.5 turns against experiments/pilot/mock-mcp.mjs
// ONLY (a made-up world; nothing on this Mac is touched): talk, one action, add() mid-turn, interrupt, room talk.
// Usage: node tests/pilot-e2e.mjs [--live]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIVE = process.argv.includes('--live');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-pilot-'));
process.env.JEVIS_HOME = root;
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';
process.env.JEVIS_SCREEN = 'off';
for (const k of ['JEVIS_PILOT', 'JEVIS_PILOT_SCRIPT', 'JEVIS_TALKER', 'JEVIS_TALKER_SCRIPT', 'JEVIS_PILOT_MODEL', 'JEVIS_TOOLSET']) delete process.env[k];
const writeConfig = pilot => fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ pilot: { firstEventSec: 2, ...pilot } }));
writeConfig({});

const { settings, pilotArgs, pilotPrompt, pilotParser, createPilot, scriptedTransport } = await import('../core/pilot.js');
const { resetConfig } = await import('../core/config.js');

const FAKE = path.join(ROOT, 'tests', 'fixtures', 'fake-claude.mjs');
fs.chmodSync(FAKE, 0o755);
const FAKE_LOG = path.join(root, 'fake-claude.jsonl');
process.env.FAKE_CLAUDE_LOG = FAKE_LOG;
const MCP_FILE = path.join(root, 'unused-mcp.json');
fs.writeFileSync(MCP_FILE, '{"mcpServers":{}}');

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

/** Runs fn with these environment values, then puts the old ones back. */
async function withEnv(vals, fn) {
  const old = {};
  for (const [k, v] of Object.entries(vals)) { old[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(); } finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}

/** Feeds text to a parser in pieces of n characters; → { spoken: [deltas], out }. */
function parse(text, n = 3) {
  const spoken = [];
  const p = pilotParser({ onSpeech: d => spoken.push(d) });
  for (let i = 0; i < text.length; i += n) p.feed(text.slice(i, i + n));
  return { spoken, out: p.end() };
}

const fakeLog = () => (fs.existsSync(FAKE_LOG) ? fs.readFileSync(FAKE_LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const starts = () => fakeLog().filter(l => l.args);
const state = () => { try { return JSON.parse(fs.readFileSync(path.join(root, 'pilot.json'), 'utf8')); } catch { return {}; } };
const resetState = () => { try { fs.rmSync(path.join(root, 'pilot.json')); } catch {} };

const SCRIPT = [
  ['sesi kıs', [{ tool: 'mac_action', args: { action: 'volume_down' }, result: 'Ses: %40' }, { say: '-' }]],
  ['^Duyulan: "selam"', [{ say: 'Selam! Nasılsın?' }]],
  ['uzun iş', [{ tool: 'desktop_open_app', args: { name: 'TextEdit' }, ms: 150 }, { tool: 'desktop_type', args: { text: 'a' }, ms: 150 }, { tool: 'desktop_key', args: { keys: 'cmd+s' }, ms: 150 }, { say: '-' }]],
  ['bir de sesi aç', [{ tool: 'mac_action', args: { action: 'volume_up' } }, { say: '-' }]],
  ['kapanış', [{ tool: 'desktop_key', args: { keys: 'escape' } }, { wait: 200 }, { raw: '\\-' }]],
  ['ölü', [{ die: true }]],
  ['sessiz', [{ silent: true }]],
  ['devret', [{ say: 'Bu biraz sürer.' }, { raw: 'WORK: Masaüstündeki PDF dosyalarını tarihe göre ayır.\nANSWER: no\n' }]]
];
process.env.FAKE_CLAUDE_SCRIPT = JSON.stringify(SCRIPT);
const msg = said => `[Nasıl geldi: çubuğa yazıldı]\n[Çalışan iş yok]\nDuyulan: "${said}"`;
const newPilot = (opts = {}) => createPilot({ transport: null, bin: FAKE, mcpConfig: MCP_FILE, seed: () => '[Önceki konuşma: TOHUM]', ...opts });

try {
  // ---------------------------------------------------------------------------------------------------------------
  // Settings, arguments, prompt

  await check('ayarlar: varsayılanlar; JEVIS_HOME / JEVIS_TALKER=off / JEVIS_TALKER_SCRIPT varken kapalı, JEVIS_PILOT=on ya da JEVIS_PILOT_SCRIPT açar, off kapatır', async () => {
    const d = settings();
    const cases = [
      [{}, false],
      [{ JEVIS_PILOT: 'on' }, true],
      [{ JEVIS_PILOT_SCRIPT: '[]' }, true],
      [{ JEVIS_PILOT_SCRIPT: '[]', JEVIS_PILOT: 'off' }, false],
      [{ JEVIS_HOME: undefined, JEVIS_TALKER: 'off' }, false],
      [{ JEVIS_HOME: undefined, JEVIS_TALKER_SCRIPT: '[]' }, false],
      [{ JEVIS_HOME: undefined }, true],
      [{ JEVIS_HOME: undefined, JEVIS_PILOT: 'off' }, false]
    ];
    const got = [];
    for (const [env, want] of cases) got.push([JSON.stringify(env), await withEnv(env, () => settings().enabled), want]);
    const bad = got.filter(([, g, w]) => g !== w);
    return { ok: !bad.length && d.model === 'claude-sonnet-5-5' && d.effort === 'low' && d.maxTurns === 150 && d.maxContextTokens === 70000 && d.idleMinutes === 30, note: bad.length ? JSON.stringify(bad) : `${d.model}, ${d.effort}, ${d.maxTurns} tur, ${d.maxContextTokens} token, ${d.idleMinutes} dk` };
  });

  await check('argümanlar: stream-json, MCP (strict, mcp__handry), araçsız, --safe-mode ve --no-session-persistence yok, --resume sadece verilince', () => {
    const a = pilotArgs({ model: 'claude-sonnet-5-5', effort: 'low', system: 'S', mcpConfig: '/tmp/m.json' });
    const b = pilotArgs({ model: 'claude-sonnet-5-5', effort: 'low', system: 'S', mcpConfig: '/tmp/m.json', resume: 'abc' });
    const after = (args, flag) => args[args.indexOf(flag) + 1];
    const ok = !a.includes('--safe-mode') && !a.includes('--no-session-persistence') && after(a, '--mcp-config') === '/tmp/m.json' && a.includes('--strict-mcp-config')
      && after(a, '--allowedTools') === 'mcp__handry' && after(a, '--tools') === '' && a.includes('--replay-user-messages') && a.includes('--include-partial-messages')
      && after(a, '--input-format') === 'stream-json' && after(a, '--effort') === 'low' && !a.includes('--resume') && after(b, '--resume') === 'abc'
      && JSON.parse(after(a, '--settings')).alwaysThinkingEnabled === false && after(a, '--system-prompt') === 'S';
    return { ok, note: a.join(' ') };
  });

  await check('istem: protokol satırları iki dilde (-, IGNORE, NOTE, WORK/ADD/NEW/CANCEL, ANSWER, çizim, iş sürerken)', async () => {
    const need = ['"-"', 'IGNORE', 'NOTE:', 'WORK:', 'ADD:', 'NEW:', 'CANCEL', 'ANSWER: yes', 'screen_draw', 'İş sürüyor', 'Sissifulle', 'ikincisine', 'memory_search'];
    const tr = await withEnv({ JEVIS_LANG: 'tr' }, () => pilotPrompt());
    const en = await withEnv({ JEVIS_LANG: 'en' }, () => pilotPrompt());
    const miss = [...need.filter(n => !tr.includes(n)).map(n => `tr:${n}`), ...need.filter(n => !en.includes(n)).map(n => `en:${n}`)];
    return { ok: !miss.length && tr.includes('Speak Turkish') && en.includes('Speak English') && en.includes('Heard: "…"') && tr.includes('Duyulan: "…"'), note: miss.join(', ') || `${tr.length} / ${en.length} karakter` };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // The parser

  await check('ayrıştırıcı: düz konuşma parça parça akar', () => {
    const spoken = [];
    const p = pilotParser({ onSpeech: d => spoken.push(d) });
    p.feed('Ne');
    const early = spoken.join('');
    p.feed('rede kal'); p.feed('dık? Bir de');
    const mid = spoken.join('');
    p.feed(' şunu söyle.');
    const out = p.end();
    return { ok: early === 'Ne' && mid.startsWith('Nerede kaldık?') && out.say === 'Nerede kaldık? Bir de şunu söyle.' && !out.ignore && !out.work, note: JSON.stringify({ early, mid, say: out.say }) };
  });

  await check('ayrıştırıcı: "-" ve "\\-" (parça parça da) söylenmez; "Tamam -" sonundaki tire düşer; satırlar arası boşluk', () => {
    const cases = [['-', ''], ['\\-', ''], ['-\n', ''], [' \\-\n', ''], ['Açtım.\n-', 'Açtım.'], ['Sorun var -', 'Sorun var'], ['Bir.\nİki.', 'Bir. İki.'], ['-5 derece', '-5 derece']];
    const bad = [];
    for (const [text, want] of cases) for (const n of [1, 2, 5]) {
      const { spoken, out } = parse(text, n);
      if (out.say !== want || spoken.join('').trim() !== want) bad.push(`${JSON.stringify(text)}/${n} → ${JSON.stringify(spoken)} "${out.say}"`);
    }
    return { ok: !bad.length, note: bad.join('\n') };
  });

  await check('ayrıştırıcı: IGNORE; NOTE asla konuşulmaz', () => {
    const a = parse('IGNORE', 2);
    const b = parse('Gece kuşusun demek.\nNOTE: Genelde gece çalışıyor.', 3);
    const c = parse('-\nNOTE: Kedisinin adı Pamuk.', 1);
    return { ok: a.out.ignore && a.out.say === '' && !a.spoken.length && b.out.say === 'Gece kuşusun demek.' && !b.spoken.join('').includes('NOTE') && b.out.note === 'Genelde gece çalışıyor.' && c.out.say === '' && c.out.note === 'Kedisinin adı Pamuk.' && !c.out.ignore, note: JSON.stringify([a.out, b.out, b.spoken, c.out]) };
  });

  await check('ayrıştırıcı: WORK / ADD / NEW / CANCEL ve ANSWER; WORK öncesi söz kalır, sonrası söylenmez', () => {
    const w = parse('Bu biraz sürer.\nWORK: Masaüstündeki PDF\'leri ayır.\nANSWER: yes', 3);
    const a = parse('ADD: Klasörün adı Raporlar olsun.', 4);
    const n = parse('NEW: Gezi klasöründeki en üstteki klasörü aç.\nANSWER: no', 2);
    const c = parse('CANCEL', 1);
    const plain = parse('WORK: Masaüstünü topla.', 7);
    const ok = w.out.say === 'Bu biraz sürer.' && !w.spoken.join('').includes('WORK') && w.out.work?.kind === 'WORK' && w.out.work.task === 'Masaüstündeki PDF\'leri ayır.' && w.out.work.answer === true
      && a.out.work?.kind === 'ADD' && a.out.work.task === 'Klasörün adı Raporlar olsun.' && a.out.say === '' && a.out.work.answer === null
      && n.out.work?.kind === 'NEW' && n.out.work.answer === false && c.out.work?.kind === 'CANCEL' && c.out.say === ''
      && plain.out.work?.task === 'Masaüstünü topla.' && !plain.spoken.length;
    return { ok, note: JSON.stringify([w.out, a.out, n.out, c.out, plain.out]) };
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Whole turns against the fake CLI

  await withEnv({ JEVIS_PILOT: 'on' }, async () => {
    resetState();
    const pilot = newPilot();

    await check('sahte claude: araçlı tur (onTool, onToolResult), "-" sessiz, süreler, oturum kimliği pilot.json\'da, tohum ilk mesajda', async () => {
      const toolsSeen = [];
      const results = [];
      const speech = [];
      const warmed = pilot.warm();
      const out = await pilot.turn(msg('sesi kıs'), { onSpeech: d => speech.push(d), onTool: t => toolsSeen.push(t), onToolResult: r => results.push(r) });
      const first = fakeLog().filter(l => l.msg)[0]?.msg || '';
      const st = state();
      const ok = warmed && out.say === '' && !speech.length && out.tools.length === 1 && out.tools[0].name === 'mac_action' && out.tools[0].args.action === 'volume_down' && !out.tools[0].isError
        && toolsSeen[0]?.name === 'mac_action' && results[0]?.text === 'Ses: %40' && out.rounds === 2 && out.firstMs != null && out.firstToolMs != null && out.ms >= out.firstToolMs
        && !out.interrupted && out.added === 0 && st.sessionId && first.startsWith('[Önceki konuşma: TOHUM]') && pilot.running && !pilot.busy;
      return { ok, note: JSON.stringify({ out, st, first: first.slice(0, 40) }) };
    });

    await check('sahte claude: konuşma turu akar; ikinci turda tohum yok', async () => {
      const speech = [];
      const out = await pilot.turn(msg('selam'), { onSpeech: d => speech.push(d) });
      const last = fakeLog().filter(l => l.msg).at(-1).msg;
      return { ok: out.say === 'Selam! Nasılsın?' && speech.length > 1 && !out.tools.length && !last.includes('TOHUM') && out.rounds === 1, note: JSON.stringify({ say: out.say, speech }) };
    });

    await check('sahte claude: WORK satırıyla devretme, önceki söz konuşulur', async () => {
      const out = await pilot.turn(msg('devret'));
      return { ok: out.say === 'Bu biraz sürer.' && out.work?.kind === 'WORK' && /PDF/.test(out.work.task) && out.work.answer === false, note: JSON.stringify(out) };
    });

    await check('add(): tur sürerken gelen söz aynı tura katılır (araç sınırında), tek sonuç', async () => {
      let sent = false;
      const p = pilot.turn(msg('uzun iş'), { onToolResult: () => { if (!sent) { sent = true; pilot.add(msg('bir de sesi aç')); } } });
      await sleep(5);
      const busy = pilot.busy;
      const out = await p;
      const names = out.tools.map(t => t.name);
      return { ok: busy && out.added === 1 && names.includes('mac_action') && names.length === 4 && !out.interrupted && !pilot.add('x'), note: JSON.stringify({ names, added: out.added, rounds: out.rounds }) };
    });

    await check('add(): kapanış turunda gelen söz kendi turu olur; tur iki sonuçtan sonra bir kez biter', async () => {
      let sent = false;
      const out = await pilot.turn(msg('kapanış'), { onToolResult: () => { if (!sent) { sent = true; setTimeout(() => pilot.add(msg('bir de sesi aç')), 60); } } });
      const names = out.tools.map(t => t.name);
      const next = await pilot.turn(msg('selam'));
      return { ok: out.added === 1 && names.join(',') === 'desktop_key,mac_action' && out.say === '' && next.say === 'Selam! Nasılsın?' && !next.tools.length, note: JSON.stringify({ names, say: out.say, next: next.say }) };
    });

    await check('interrupt(): tur interrupted: true ile biter, sonraki tur çalışır', async () => {
      let done = false;
      const p = pilot.turn(msg('uzun iş'), { onToolResult: () => { if (!done) { done = true; pilot.interrupt(); } } });
      const out = await p;
      const next = await pilot.turn(msg('selam'));
      return { ok: out.interrupted && out.tools.length < 3 && next.say === 'Selam! Nasılsın?' && pilot.available().ok, note: JSON.stringify({ tools: out.tools.map(t => t.name), interrupted: out.interrupted, next: next.say }) };
    });

    await check('interrupt(): az önce eklenen ama katılmamış söz de durdurulur (aracı çalışmaz)', async () => {
      let done = false;
      const p = pilot.turn(msg('uzun iş'), { onTool: () => { if (!done) { done = true; pilot.add(msg('bir de sesi aç')); pilot.interrupt(); } } });
      const out = await p;
      await sleep(100);
      const next = await pilot.turn(msg('selam'));
      const names = [...out.tools.map(t => t.name), ...next.tools.map(t => t.name)];
      return { ok: out.interrupted && out.added === 1 && !names.includes('mac_action') && next.say === 'Selam! Nasılsın?', note: JSON.stringify({ names, next: next.say }) };
    });

    await check('stop() → oturum kimliği kalır, sonraki tur --resume ile (tohumsuz)', async () => {
      const id = state().sessionId;
      process.env.FAKE_KNOWN_SESSIONS = id;
      pilot.stop();
      const before = starts().length;
      const out = await pilot.turn(msg('selam'));
      const s = starts().slice(before);
      const last = fakeLog().filter(l => l.msg).at(-1).msg;
      const r = s[0]?.args;
      return { ok: s.length === 1 && r[r.indexOf('--resume') + 1] === id && out.say === 'Selam! Nasılsın?' && !last.includes('TOHUM') && state().sessionId === id, note: JSON.stringify({ starts: s.length, id }) };
    });
    pilot.stop();

    await check('--resume olmazsa (bilinmeyen kimlik) kendiliğinden yeni oturum, tohumla', async () => {
      fs.writeFileSync(path.join(root, 'pilot.json'), JSON.stringify({ sessionId: 'bilinmeyen-oturum', model: 'claude-sonnet-5-5', turns: 3 }));
      const p2 = newPilot();
      const before = starts().length;
      const out = await p2.turn(msg('selam'));
      const s = starts().slice(before).map(x => x.args);
      const last = fakeLog().filter(l => l.msg).at(-1).msg;
      const st = state();
      p2.stop();
      return { ok: s.length === 2 && s[0].includes('--resume') && !s[1].includes('--resume') && out.say === 'Selam! Nasılsın?' && last.includes('TOHUM') && st.sessionId && st.sessionId !== 'bilinmeyen-oturum' && p2.available().ok, note: JSON.stringify({ starts: s.map(a => a.includes('--resume')), st }) };
    });

    await check('maxTurns dolunca yeni oturum hemen başlar (--resume yok), sonraki tur tohumla', async () => {
      writeConfig({ maxTurns: 2 }); resetConfig(); resetState();
      const p3 = newPilot();
      await p3.turn(msg('selam'));
      const before = starts().length;
      await p3.turn(msg('selam'));
      for (let i = 0; i < 40 && starts().length === before; i++) await sleep(25); // (a busy Mac starts it later)
      await sleep(50);
      const s = starts().slice(before);
      const out = await p3.turn(msg('selam'));
      const last = fakeLog().filter(l => l.msg).at(-1).msg;
      p3.stop();
      writeConfig({}); resetConfig();
      return { ok: s.length === 1 && !s[0].args.includes('--resume') && last.includes('TOHUM') && out.say === 'Selam! Nasılsın?', note: JSON.stringify({ started: s.length, seed: last.includes('TOHUM') }) };
    });

    await check('bağlam maxContextTokens\'ı geçince yeni oturum', async () => {
      resetState();
      const p4 = newPilot();
      const out = await withEnv({ FAKE_CONTEXT: '160000' }, async () => { const before = starts().length; const o = await p4.turn(msg('selam')); for (let i = 0; i < 40 && starts().length < before + 2; i++) await sleep(25); await sleep(50); return { o, s: starts().slice(before) }; });
      const st = state();
      const next = await p4.turn(msg('selam'));
      const last = fakeLog().filter(l => l.msg).at(-1).msg;
      p4.stop();
      return { ok: out.s.length === 2 && !out.s[1].args.includes('--resume') && last.includes('TOHUM') && next.say === 'Selam! Nasılsın?' && st.sessionId === null, note: JSON.stringify({ starts: out.s.length, st }) };
    });

    await check('süreç ölürse tur reddedilir, 30 sn available() değil', async () => {
      resetState();
      const p5 = newPilot();
      let err = null;
      try { await p5.turn(msg('ölü')); } catch (e) { err = e; }
      const av = p5.available();
      p5.stop();
      return { ok: Boolean(err) && !av.ok && Boolean(av.reason) && !p5.running && !p5.busy, note: `${err?.message} · ${JSON.stringify(av)}` };
    });

    await check('ilk olay firstEventSec içinde gelmezse tur reddedilir', async () => {
      writeConfig({ firstEventSec: 1 }); resetConfig(); resetState();
      const p6 = newPilot();
      const t0 = Date.now();
      let err = null;
      try { await p6.turn(msg('sessiz')); } catch (e) { err = e; }
      const ms = Date.now() - t0;
      const av = p6.available();
      p6.stop();
      writeConfig({}); resetConfig();
      return { ok: Boolean(err) && ms < 2500 && !av.ok, note: `${ms} ms: ${err?.message}` };
    });

    await check('kullanım: her sonuç usage dosyasına "pilot" satırı (sadece sayılar)', () => {
      const dir = path.join(root, 'usage');
      const lines = fs.existsSync(dir) ? fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))) : [];
      const mine = lines.filter(l => l.who === 'pilot');
      return { ok: mine.length >= 5 && mine.every(l => !JSON.stringify(l).includes('selam')), note: `${mine.length} satır; ${JSON.stringify(mine[0])}` };
    });
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Transports

  await check('JEVIS_PILOT_SCRIPT: araçlar bildirilir (çalıştırılmaz), söz, WORK, eşleşmeyen IGNORE; güvenlik kilidini açar', async () => withEnv({ JEVIS_PILOT_SCRIPT: JSON.stringify(SCRIPT) }, async () => {
    const p = createPilot({ seed: () => 'TOHUM' });
    const av = p.available();
    const tools = [];
    const a = await p.turn(msg('sesi kıs'), { onTool: t => tools.push(t.name) });
    const b = await p.turn(msg('selam'));
    const c = await p.turn(msg('devret'));
    const d = await p.turn(msg('akşam ne yesek ya'));
    return { ok: av.ok && a.say === '' && tools.join() === 'mac_action' && a.tools[0].args.action === 'volume_down' && b.say === 'Selam! Nasılsın?' && c.work?.kind === 'WORK' && c.say === 'Bu biraz sürer.' && d.ignore && d.say === '' && !p.running, note: JSON.stringify({ av, a: a.tools, b: b.say, c: c.work, d }) };
  }));

  await check('betikli taşıyıcı: add() araç sınırında katılır, interrupt() durdurur', async () => withEnv({ JEVIS_PILOT: 'on' }, async () => {
    const p = createPilot({ transport: scriptedTransport(JSON.stringify(SCRIPT)) });
    let sent = false;
    const a = await p.turn(msg('uzun iş'), { onToolResult: () => { if (!sent) { sent = true; p.add(msg('bir de sesi aç')); } } });
    let stopped = false;
    const b = await p.turn(msg('uzun iş'), { onTool: () => { if (!stopped) { stopped = true; p.interrupt(); } } });
    return { ok: a.added === 1 && a.tools.some(t => t.args.action === 'volume_up') && b.interrupted && b.tools.length === 1 && !p.busy, note: JSON.stringify({ a: a.tools.map(t => t.name), b: b.tools.map(t => t.name) }) };
  }));

  await check('kendi taşıyıcı (süreç içi): io.text / io.tool / io.round / io.takeAdded', async () => withEnv({ JEVIS_PILOT: 'on' }, async () => {
    const p = createPilot({
      transport: async (message, io) => {
        io.round();
        io.tool({ name: 'mcp__handry__screen_draw', args: { target: 'Kaydet' }, result: 'çizildi' });
        io.round();
        await new Promise(r => setTimeout(r, 30));
        const added = io.takeAdded();
        io.text(added.length ? 'Kayde' : '');
        io.text('t burada.\nNOTE: Kaydet düğmesini sordu.\n');
        return { usage: { input: 10, output: 5 } };
      }
    });
    const speech = [];
    const pr = p.turn(msg('Kaydet nerede'), { onSpeech: d => speech.push(d) });
    await new Promise(r => setTimeout(r, 5));
    const added = p.add(msg('hangisi'));
    const out = await pr;
    return { ok: added && out.tools[0].name === 'screen_draw' && out.say === 'Kaydet burada.' && out.note === 'Kaydet düğmesini sordu.' && out.rounds === 2 && out.added === 1 && !speech.join('').includes('NOTE'), note: JSON.stringify(out) };
  }));

  // ---------------------------------------------------------------------------------------------------------------
  // The MCP server's "pilot" list

  {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    const { TOOLS } = await import('../core/tools.js');
    const list = async toolset => {
      const client = new Client({ name: 'handry-pilot-test', version: '1.0.0' });
      const env = { ...process.env, JEVIS_TOOLSET: toolset };
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'mcp', 'server.js')], env, stderr: 'ignore' }));
      const tools = (await client.listTools()).tools.map(t => t.name);
      const instr = client.getInstructions();
      await client.close();
      return { tools, instr };
    };
    const BASIC = TOOLS.filter(t => t.group === 'basic').map(t => t.name);
    const EXTRA = ['memory_save', 'handry_do', 'spotify_play', 'schedule_task', 'open_in_browser', 'settings_open', 'desktop_apps', 'watch_start', 'watch_stop', 'watch_list'];
    const pilotSet = await list('pilot');
    const basicSet = await list('basic');
    await check('JEVIS_TOOLSET=pilot: basic + birkaç araç + more_tools (≤ 46, S18 desktop_look), talimat yok; basic aynı', () => {
      const want = [...BASIC, ...EXTRA, 'more_tools'].sort();
      const got = [...pilotSet.tools].sort();
      const basicWant = [...BASIC, 'more_tools'].sort();
      return {
        ok: JSON.stringify(got) === JSON.stringify(want) && got.length <= 46 && !pilotSet.instr && JSON.stringify([...basicSet.tools].sort()) === JSON.stringify(basicWant) && !basicSet.instr,
        note: `pilot ${got.length} araç, basic ${basicSet.tools.length}; fazla: ${got.filter(t => !want.includes(t)).join(',') || '-'}; eksik: ${want.filter(t => !got.includes(t)).join(',') || '-'}`
      };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // --live: real Sonnet turns against the experiment's mock MCP server only

  if (LIVE) {
    const J = path.join(ROOT, 'experiments', 'pilot');
    const { freshWorld, save, load, screenBlock } = await import(path.join(J, 'world.mjs'));
    const WORLD = path.join(root, 'world.json');
    const CALLS = path.join(root, 'calls.jsonl');
    save(WORLD, freshWorld());
    fs.writeFileSync(CALLS, '');
    const mock = path.join(root, 'mock-mcp.json');
    fs.writeFileSync(mock, JSON.stringify({ mcpServers: { handry: { type: 'stdio', command: process.execPath, args: [path.join(J, 'mock-mcp.mjs')], env: { WORLD_FILE: WORLD, CALLS_FILE: CALLS } } } }));
    const { findBinary } = await import('../brain/common.js');
    await withEnv({ JEVIS_PILOT: 'on' }, async () => {
      resetState();
      const pilot = createPilot({ transport: null, bin: findBinary('claude'), mcpConfig: mock, log: l => console.log(`          · ${l}`) });
      const line = (said, how = 'uyandırma sözüyle ya da bas-konuşla söylendi') => `[Nasıl geldi: ${how}]\n${screenBlock(load(WORLD))}\n[Çalışan iş yok]\nDuyulan: "${said}"`;
      const t = o => `ilk ${o.firstMs} ms, ilk araç ${o.firstToolMs ?? '-'} ms, toplam ${o.ms} ms, ${o.rounds} tur`;
      await check('canlı: sohbet (söz akar, araç yok)', async () => {
        const warm = pilot.warm();
        const o = await pilot.turn(line('Selam, bugün nasılsın?'));
        return { ok: warm && o.say && !o.tools.length && !o.ignore, note: `"${o.say}" · ${t(o)}` };
      });
      await check('canlı: tek eylem ("TextEdit\'i aç") → araç, söz yok', async () => {
        const o = await pilot.turn(line("TextEdit'i aç"));
        return { ok: o.tools.some(x => x.name === 'desktop_open_app') && o.say === '', note: `${o.tools.map(x => x.name)} "${o.say}" · ${t(o)}` };
      });
      await check('canlı: tur sürerken add() aynı tura katılır', async () => {
        let sent = false;
        const o = await pilot.turn(line('Şunu yaz: kuyruk denemesi'), { onToolResult: () => { if (!sent) { sent = true; pilot.add(line('bir de sesi yarıya indir')); } } });
        const w = load(WORLD);
        return { ok: o.added === 1 && o.tools.some(x => x.name === 'mac_action') && w.volume === 50, note: `${o.tools.map(x => x.name)} ses ${w.volume} · ${t(o)}` };
      });
      await check('canlı: interrupt() → interrupted, sonraki tur cevap verir', async () => {
        let done = false;
        const o = await pilot.turn(line("Steam'i aç, mağazaya tıkla, sonra kütüphaneye geç ve Hades'i seç"), { onToolResult: () => { if (!done) { done = true; pilot.interrupt(); } } });
        const n = await pilot.turn(line('Nerede kalmıştın? Tek cümle.', 'çubuğa yazıldı'));
        return { ok: o.interrupted && o.tools.length <= 2 && n.say, note: `${o.tools.map(x => x.name)} → "${n.say}" · ${t(n)}` };
      });
      await check('canlı: odadaki söz → IGNORE', async () => {
        const o = await pilot.turn(line('akşam ne yesek ya', 'sürekli dinlerken duyuldu (Handry adı geçmedi)'));
        return { ok: (o.ignore || o.say === '') && !o.tools.length, note: `ignore ${o.ignore} "${o.say}" · ${t(o)}` };
      });
      pilot.stop();
    });
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
