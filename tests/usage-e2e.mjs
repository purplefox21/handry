// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The usage counter (core/usage.js): lines written with a made-up clock across hours, days and weeks are
// summed per window (this hour, today, this week, last week), by who and by model; the week against last
// week; a broken line is skipped; day files older than 60 days go; only numbers and names are ever written;
// Claude Code's result events (per turn, running totals, after --resume) become the right numbers; the
// talker writes one line per turn when its transport reports usage (a stand-in transport, no model); Jev
// calls are counted, not written one by one.
// Throwaway JEVIS folder; no model, no server, nothing on the screen.
// Usage: node tests/usage-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-usage-'));
process.env.JEVIS_HOME = path.join(root, 'jevis');
process.env.JEVIS_JEV = 'off';
process.env.JEVIS_LANG = 'tr';
process.env.JEVIS_NO_CHAT = '1';

const usage = await import('../core/usage.js');
const { createTalker } = await import('../core/talker.js');
const DIR = path.join(process.env.JEVIS_HOME, 'usage');

let total = 0;
let passed = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${String(note).split('\n').slice(0, 24).join('\n            ')}` : ''}`);
}

const H = 60 * 60 * 1000;
const D = 24 * H;
// a made-up "now", months before the real one (the real-time checks come after these)
const NOW = new Date(2026, 5, 10, 15, 30).getTime();
const allLines = () => fs.readdirSync(DIR).filter(f => f.endsWith('.jsonl')).flatMap(f => fs.readFileSync(path.join(DIR, f), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));

try {
  // two old day files: one past 60 days (goes), one within (stays)
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, '2026-03-01.jsonl'), `${JSON.stringify({ t: new Date(2026, 2, 1).getTime(), who: 'worker', model: 'x', in: 1, out: 1, cr: 0, cw: 0, n: 1 })}\n`);
  fs.writeFileSync(path.join(DIR, '2026-05-01.jsonl'), `${JSON.stringify({ t: new Date(2026, 4, 1).getTime(), who: 'worker', model: 'x', in: 1, out: 1, cr: 0, cw: 0, n: 1 })}\n`);

  usage.recordUsage({ who: 'talker', model: 'claude-haiku-4-5', input: 200, output: 0 }, { now: NOW - 10 * D });
  usage.recordUsage({ who: 'worker', model: 'claude-sonnet-5-5', input: 1000, output: 1000 }, { now: NOW - 8 * D });
  usage.recordUsage({ who: 'talker', model: 'claude-haiku-4-5', input: 50, output: 10 }, { now: NOW - D });
  usage.recordUsage({ who: 'worker', model: 'claude-sonnet-5-5', input: 500, output: 300, cacheRead: 5000, cacheWrite: 2000, costUsd: 0.05, ms: 4100 }, { now: NOW - 2 * H });
  // words that must never reach the file
  usage.recordUsage({ who: 'talker', model: 'claude-haiku-4-5', input: 100, output: 20, cacheRead: 1000, costUsd: 0.001, ms: 640, act: true, text: 'gizli söz', said: 'Spotify\'ı aç', task: 'masaüstünü topla' }, { now: NOW - 10 * 60 * 1000 });
  // Jev calls: recorded, never shown
  usage.recordUsage({ who: 'jev', model: 'jev', turns: 5 }, { now: NOW - 5 * 60 * 1000 });
  await usage.flushUsage();

  await check('Pencereler: bu saat, bugün, bu hafta, geçen hafta; kime ve modele göre', async () => {
    const s = usage.usageSummary({ now: NOW });
    const ok = s.hour.total === 1120 && s.hour.turns === 1 && s.hour.byWho.talker?.total === 1120 && !s.hour.byWho.worker
      && s.today.total === 8920 && s.today.turns === 2 && s.today.byModel['claude-sonnet-5-5']?.total === 7800 && s.today.byModel['claude-haiku-4-5']?.total === 1120
      && Math.abs(s.today.costUsd - 0.051) < 1e-9 && s.today.cacheRead === 6000 && s.today.cacheWrite === 2000
      && s.week.total === 8980 && s.week.turns === 3 && s.week.byWho.talker.total === 1180 && s.week.byWho.worker.total === 7800
      && s.lastWeek.total === 2200 && s.lastWeek.turns === 2 && s.lastWeek.costUsd === null;
    return { ok, note: `saat ${s.hour.total} (${s.hour.turns} tur) · bugün ${s.today.total} ($${s.today.costUsd}) · hafta ${s.week.total} · geçen hafta ${s.lastWeek.total}` };
  });

  await check('Geçen haftaya göre değişim (↑ %308), geçen hafta yoksa yok', async () => {
    const s = usage.usageSummary({ now: NOW });
    const later = usage.usageSummary({ now: NOW + 30 * D });
    return { ok: s.weekChange === 308 && later.weekChange === null, note: `${s.weekChange} · 30 gün sonra ${later.weekChange}` };
  });

  await check('Asıl sayı yeni okunan + yazılan (önbellekten tekrar okunan ayrı); modele göre, rolüyle; cevap ve iş ayrı', async () => {
    const s = usage.usageSummary({ now: NOW });
    const [first, second] = s.today.models;
    const ok = s.hour.fresh === 120 && s.hour.cacheRead === 1000 && s.today.fresh === 2920 && s.today.cacheRead === 6000 && s.week.fresh === 2980
      && first?.name === 'Sonnet 5.5' && first.role === 'worker' && first.fresh === 2800 && second?.name === 'Haiku 4.5' && second.role === 'talker' && second.fresh === 120
      && s.today.answers === 1 && s.today.fastAnswers === 1 && s.today.jobs === 1 && s.week.answers === 2 && s.week.jobs === 1
      && s.weekChangeFresh === 35 && s.hour.jevCalls === 5 && s.hour.total === 1120
      && usage.displayName('claude-opus-4-1-20250805') === 'Opus 4.1' && usage.displayName('gemini-4-hydrogen-low') === 'Gemini 4 Hydrogen Low';
    return { ok, note: `saat ${s.hour.fresh} (+${s.hour.cacheRead} önbellek) · bugün ${s.today.fresh} · ${s.today.models.map(m => `${m.name}/${m.role} ${m.fresh}`).join(', ')} · ${s.today.answers} cevap, ${s.today.jobs} iş · hafta ${s.weekChangeFresh}%` };
  });

  await check('Görünen satırlar: Türkçe ve İngilizce; Jev ve dolar yok; geçen haftaya göre', async () => {
    const text = v => v.rows.map(r => [r.label, r.main, ...r.lines].join('\n')).join('\n') + v.note;
    const tr = usage.usageSummary({ now: NOW }).view;
    process.env.JEVIS_LANG = 'en';
    const en = usage.usageSummary({ now: NOW }).view;
    process.env.JEVIS_LANG = 'tr';
    const today = tr.rows.find(r => r.key === 'today');
    const all = text(tr) + text(en);
    const ok = tr.rows.map(r => r.key).join() === 'hour,today,week' && today.main === '2,9 bin token' && today.lines[0] === '1 cevap (hızlı beyin: 1) · 1 iş'
      && today.lines[1] === 'Sonnet 5.5 (iş yapan): 2,8 bin · Haiku 4.5 (konuşan, hızlı cevap): 120' && /önbellekten tekrar okunan: 6 bin/.test(today.lines[2])
      && tr.rows[2].lines.includes('geçen haftaya göre ↑ %35') && en.rows[1].main === '2.9k tokens' && en.rows[1].lines[0] === '1 answer (fast brain: 1) · 1 job'
      && /limitinden düşer/.test(tr.note) && !/jev|\$|dolar|dollar|tur\b|turn/i.test(all);
    return { ok, note: text(tr).replace(/\n/g, ' | ') };
  });

  await check('Bu saat, bugün ve bu hafta aynıysa (ilk gün) tek satır: Bugün', async () => {
    const v = usage.usageSummary({ now: NOW - 10 * D + 30 * 60 * 1000 }).view;
    const s = usage.usageSummary({ now: NOW - 10 * D + 30 * 60 * 1000 });
    return { ok: v.rows.length === 1 && v.rows[0].key === 'today' && s.today.fresh === 200, note: v.rows.map(r => `${r.label}: ${r.main} · ${r.lines.join(' · ')}`).join(' | ') };
  });

  await check('Bozuk satır atlanır, gerisi sayılır', async () => {
    fs.appendFileSync(path.join(DIR, `${usage.dayKey(NOW)}.jsonl`), '{bozuk satır\nnull\n[1,2]\n{"t":"x"}\n');
    const s = usage.usageSummary({ now: NOW });
    return { ok: s.today.total === 8920 && s.today.turns === 2, note: `bugün ${s.today.total}` };
  });

  await check('60 günden eski gün dosyası silinir, yenisi kalır', async () => {
    const files = fs.readdirSync(DIR);
    return { ok: !files.includes('2026-03-01.jsonl') && files.includes('2026-05-01.jsonl'), note: files.join(', ') };
  });

  await check('Dosyada söz yok: sadece izin verilen anahtarlar, sayılar ve adlar', async () => {
    const text = fs.readdirSync(DIR).map(f => fs.readFileSync(path.join(DIR, f), 'utf8')).join('');
    const lines = allLines().filter(l => typeof l === 'object' && !Array.isArray(l) && l.who);
    const extra = lines.flatMap(l => Object.keys(l).filter(k => !usage.LINE_KEYS.includes(k)));
    const act = lines.find(l => l.ms === 640);
    return { ok: !extra.length && !/gizli|Spotify|masaüstü/.test(text) && act?.act === true && act.cost === 0.001, note: `anahtarlar: ${[...new Set(lines.flatMap(Object.keys))].join(', ')}${extra.length ? ` · fazlası: ${extra.join(', ')}` : ''}` };
  });

  await check('Claude Code sonucu: tur başına (model_usage_since_last_result), birikenden fark (modelUsage), --resume sonrası usage', async () => {
    const mu = (i, o, cr, cw, c) => ({ inputTokens: i, outputTokens: o, cacheReadInputTokens: cr, cacheCreationInputTokens: cw, costUSD: c });
    const since = usage.fromClaudeResult({ type: 'result', model_usage_since_last_result: { 'claude-haiku-4-5': mu(10, 5, 300, 0, 0.0004) }, modelUsage: { 'claude-haiku-4-5': mu(90, 40, 900, 500, 0.003) } });
    const first = usage.fromClaudeResult({ type: 'result', modelUsage: { 'claude-haiku-4-5': mu(30, 10, 0, 800, 0.001) } });
    const second = usage.fromClaudeResult({ type: 'result', modelUsage: { 'claude-haiku-4-5': mu(45, 22, 800, 800, 0.0015) } }, { prev: first.snapshot });
    const resumed = usage.fromClaudeResult({ type: 'result', usage: { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 }, modelUsage: { 'claude-sonnet-5-5': mu(9000, 900, 0, 0, 1) } }, { resumed: true, model: 'claude-sonnet-5-5' });
    const two = usage.fromClaudeResult({ type: 'result', modelUsage: { 'claude-sonnet-5-5': mu(100, 50, 0, 0, 0.01), 'claude-haiku-4-5': mu(20, 5, 0, 0, 0.0001) } });
    const s0 = since.entries[0];
    const s2 = second.entries[0];
    const r0 = resumed.entries[0];
    const ok = since.entries.length === 1 && s0.input === 10 && s0.output === 5 && s0.cacheRead === 300 && s0.costUsd === 0.0004
      && s2.input === 15 && s2.output === 12 && s2.cacheRead === 800 && s2.cacheWrite === 0 && Math.abs(s2.costUsd - 0.0005) < 1e-9
      && resumed.entries.length === 1 && r0.model === 'claude-sonnet-5-5' && r0.input === 7 && r0.cacheRead === 100
      && two.entries.length === 2 && usage.fromClaudeResult({ type: 'result' }).entries.length === 0;
    return { ok, note: `tur: ${JSON.stringify(s0)} · fark: ${JSON.stringify(s2)} · resume: ${JSON.stringify(r0)}` };
  });

  await check('Tek akıl (pilot): turları cevap sayılır; Sonnet 5.5 hem tek akıl hem iş yapansa birleşik rol', async () => {
    const T2 = new Date(2026, 1, 10, 12, 0).getTime();
    usage.recordUsage({ who: 'pilot', model: 'claude-sonnet-5-5', input: 400, output: 50, cacheRead: 23000 }, { now: T2 - 20 * 60 * 1000 });
    usage.recordUsage({ who: 'pilot', model: 'claude-sonnet-5-5', input: 600, output: 80, cacheRead: 37000 }, { now: T2 - 10 * 60 * 1000 });
    await usage.flushUsage();
    const one = usage.usageSummary({ now: T2 });
    usage.recordUsage({ who: 'worker', model: 'claude-sonnet-5-5', input: 100, output: 10 }, { now: T2 - 5 * 60 * 1000 });
    await usage.flushUsage();
    const both = usage.usageSummary({ now: T2 });
    const line = s => s.view.rows.find(r => r.key === 'today').lines.join(' | ');
    const ok = one.today.answers === 2 && one.today.jobs === 0 && one.today.models[0]?.role === 'pilot' && /2 cevap/.test(line(one)) && /Sonnet 5\.5 \(tek akıl, konuşur ve yapar\): 1,1 bin/.test(line(one))
      && both.today.models[0]?.role === 'pilot_worker' && /Sonnet 5\.5 \(tek akıl ve iş yapan\)/.test(line(both)) && /2 cevap · 1 iş/.test(line(both));
    return { ok, note: `${line(one)} || ${line(both)}` };
  });

  // ---- real time from here on (a new day's file: the made-up June files are now past 60 days)
  await check('Konuşan: taşıyıcı kullanım bildirince her tura bir satır (ACT işaretli), bildirmezse hiç', async () => {
    const before = usage.usageSummary().hour;
    const replies = [['SAY: Merhaba.', { input: 12, output: 4, cacheRead: 3000 }], ['ACT: kaydet\nclick "Kaydet"', [{ model: 'claude-haiku-4-5', input: 20, output: 9, cacheRead: 3100, costUsd: 0.0006 }]], ['SAY: Yok.', null]];
    const transport = async (message, { onDelta }) => {
      const [reply, used] = replies.shift();
      onDelta(reply);
      return { firstMs: 5, ms: 30, ...(used ? { usage: used } : {}) };
    };
    const talker = createTalker({ transport });
    const kinds = [];
    for (const text of ['merhaba', 'kaydet', 'yok']) kinds.push((await talker.reply(text)).kind);
    await usage.flushUsage();
    const after = usage.usageSummary().hour;
    const today = path.join(DIR, `${usage.dayKey(Date.now())}.jsonl`);
    const lines = fs.readFileSync(today, 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter(l => l.who === 'talker');
    const ok = kinds.join(',') === 'SAY,ACT,SAY' && after.byWho.talker.turns - (before.byWho.talker?.turns || 0) === 2 && lines.length === 2
      && lines[0].model === talker.model && lines[0].in === 12 && !lines[0].act && lines[1].act === true && lines[1].cost === 0.0006 && lines.every(l => l.ms === 30)
      && !fs.readdirSync(DIR).some(f => f.startsWith('2026-05') || f.startsWith('2026-06'));
    return { ok, note: `${kinds.join(', ')} · satırlar: ${lines.map(l => JSON.stringify(l)).join(' | ')}` };
  });

  await check('Jev: her soru ayrı satır değil; sayaç tek satır olarak yazılır', async () => {
    for (let i = 0; i < 3; i++) usage.countJev();
    const file = path.join(DIR, `${usage.dayKey(Date.now())}.jsonl`);
    const beforeFlush = fs.readFileSync(file, 'utf8').split('\n').filter(l => l.includes('"jev"')).length;
    await usage.flushUsage();
    const jev = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter(l => l.who === 'jev');
    const s = usage.usageSummary();
    return { ok: beforeFlush === 0 && jev.length === 1 && jev[0].n === 3 && s.hour.jevCalls === 3 && s.hour.total === s.hour.byWho.talker.total, note: `jev satırı: ${JSON.stringify(jev[0])} · bu saat ${s.hour.jevCalls} soru` };
  });

  await check('Okunur token: 12,4 bin / 1,2 milyon, 12.4k / 1.2M', async () => {
    const got = [usage.formatTokens(12400), usage.formatTokens(1200000), usage.formatTokens(12400, 'en'), usage.formatTokens(1200000, 'en'), usage.formatTokens(950), usage.formatTokens(250000, 'en')];
    return { ok: got.join('|') === '12,4 bin|1,2 milyon|12.4k|1.2M|950|250k', note: got.join(' · ') };
  });

  await check('Bozuk kayıt (boş, yazı, eksi sayı) hata vermez, turu bekletmez', async () => {
    const t = performance.now();
    usage.recordUsage(null);
    usage.recordUsage({ who: 'talker', input: 'çok', output: -5, costUsd: 'NaN' });
    usage.recordEntries('talker', null);
    return { ok: performance.now() - t < 20, note: `${(performance.now() - t).toFixed(2)} ms` };
  });
} finally {
  await usage.flushUsage().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
