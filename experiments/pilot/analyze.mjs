// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (pilot): per-turn tables and medians from out/<label>/turns.json, as Markdown.
//   node experiments/pilot/analyze.mjs haiku sonnet sonnet-long haiku-steam
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const med = xs => { const s = xs.filter(x => x != null).sort((a, b) => a - b); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const sec = ms => (ms == null ? '–' : (ms / 1000).toFixed(2));
const silent = r => !r.said || /^\\?-$/.test(r.said.trim());
const k = n => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

for (const label of process.argv.slice(2)) {
  const d = JSON.parse(fs.readFileSync(path.join(here, 'out', label, 'turns.json'), 'utf8'));
  const rows = d.results;
  console.log(`\n### ${label} (${d.model}), ${rows.length} turns\n`);
  console.log('| # | said by user | did | ok | 1st event | 1st tool | total | RT | fresh in / cache read / out |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const did = [r.tools.map(t => t.replace(/\(.*$/, '')).join(', '), silent(r) ? '' : `"${r.said.slice(0, 60).replace(/\|/g, '/')}${r.said.length > 60 ? '…' : ''}"`].filter(Boolean).join(' · ') || '(silent)';
    const u = r.usage;
    console.log(`| ${r.n} | ${r.say} | ${did} | ${r.ok ? 'yes' : '**no**'} | ${sec(r.firstEventMs)} | ${sec(r.firstToolMs)} | ${sec(r.totalMs)} | ${r.roundTrips} | ${k(u.input + u.cacheWrite)} / ${k(u.cacheRead)} / ${u.output} |`);
  }
  const groups = {
    'talk (no tool)': rows.filter(r => !r.tools.length),
    'one tool call': rows.filter(r => r.tools.length === 1),
    '2+ tool calls': rows.filter(r => r.tools.length >= 2)
  };
  console.log('\n| group | n | right | median 1st event | median 1st tool | median total | median RT | median fresh in | median cache read | median out |');
  console.log('|---|---|---|---|---|---|---|---|---|---|');
  for (const [g, rs] of Object.entries(groups)) {
    if (!rs.length) continue;
    console.log(`| ${g} | ${rs.length} | ${rs.filter(r => r.ok).length} | ${sec(med(rs.map(r => r.firstEventMs)))} | ${sec(med(rs.map(r => r.firstToolMs)))} | ${sec(med(rs.map(r => r.totalMs)))} | ${med(rs.map(r => r.roundTrips))} | ${k(med(rs.map(r => r.usage.input + r.usage.cacheWrite)))} | ${k(med(rs.map(r => r.usage.cacheRead)))} | ${med(rs.map(r => r.usage.output))} |`);
  }
  const acted = rows.filter(r => r.tools.length);
  const narrated = acted.filter(r => !silent(r));
  const byKind = kind => rows.filter(r => r.kind === kind);
  const okOf = rs => `${rs.filter(r => r.ok).length}/${rs.length}`;
  console.log(`\nright: all ${okOf(rows)} · actions (one/multi) ${okOf([...byKind('one'), ...byKind('multi')])} · memory ${okOf(byKind('memory'))} · screen ${okOf(byKind('screen'))} · must-not-act ${okOf(byKind('mustNot'))} · chat ${okOf(byKind('chat'))}`);
  console.log(`spoke after acting: ${narrated.length}/${acted.length} turns with tools · nudges ("no visible output"): ${rows.reduce((a, r) => a + (r.nudges || 0), 0)} · compactions: ${rows.filter(r => r.compact).length} · API-price estimate of these turns (the CLI's cumulative total_cost_usd): $${(Math.max(...rows.map(r => r.result?.cost || 0)) - (d.label.endsWith('-long') ? 0.2518 : 0)).toFixed(3)}`);
}
