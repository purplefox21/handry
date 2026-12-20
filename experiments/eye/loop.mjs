#!/usr/bin/env node
// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (S18): the loop comparison. One Sonnet 5.5 session with the worker's settings (thinking off, effort low)
// and ONLY the mock MCP (mock-mcp.mjs: a made-up 2048 window) plays 10 moves:
//   way A: desktop_screenshot before every move (the pictures stay in Sonnet's context)
//   way B: desktop_look before every move (the Haiku eye reads the same picture, Sonnet gets text)
// Same tool list, same start board, same new tiles. Per step: wall time, Sonnet tokens per API call, eye tokens.
//   node experiments/eye/loop.mjs --way A|B [--moves 10]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as F from './frames.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const WAY = opt('way', 'A');
const MOVES = Number(opt('moves', 10));
const MODEL = opt('model', 'claude-sonnet-5-5');
const OUT = path.join(here, 'out', `loop-${WAY}`);
fs.mkdirSync(OUT, { recursive: true });
const GAME = path.join(OUT, 'game.json'), CALLS = path.join(OUT, 'calls.jsonl');
const CWD = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-eye-loop-'));
// a mid-game start board (seeded), the same for both ways
const start = [2, 4, 8, 0, 4, 16, 2, 0, 32, 8, 0, 0, 2, 0, 0, 0];
fs.writeFileSync(GAME, JSON.stringify({ board: start, score: 120, seed: 4242, moves: [] }));
fs.writeFileSync(CALLS, '');
const mcp = path.join(OUT, 'mcp.json');
fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { handry: { type: 'stdio', command: process.execPath, args: [path.join(here, 'mock-mcp.mjs')], env: { GAME_FILE: GAME, CALLS_FILE: CALLS } } } }));

const { INSTRUCTIONS } = await (async () => { process.env.JEVIS_HOME ||= fs.mkdtempSync(path.join(os.tmpdir(), 'handry-eye-loophome-')); process.env.JEVIS_LANG = 'en'; process.env.JEVIS_JEV = 'off'; return import('../../core/tools.js'); })();
const macLine = INSTRUCTIONS.split('\n').find(l => l.startsWith('Mac apps'));
const SYSTEM = `You are Handry's worker on the user's Mac: you do the task with the tools, briefly, without asking back.\n${macLine}`;
const TASK = WAY === 'A'
  ? `The 2048 game window (app "2048") is open. Play ${MOVES} moves. Before each move take desktop_screenshot to see the board, choose the best arrow key and press it with desktop_key (keys: left, right, up or down). One move per step. After the ${MOVES}th move answer with one short line.`
  : `The 2048 game window (app "2048") is open. Play ${MOVES} moves. Before each move read the board with desktop_look (question: the 2048 board, the number on each tile; format: "grid 4x4"), choose the best arrow key and press it with desktop_key (keys: left, right, up or down). One move per step. After the ${MOVES}th move answer with one short line.`;

const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', MODEL,
  '--tools', '', '--mcp-config', mcp, '--strict-mcp-config', '--allowedTools', 'mcp__handry', '--no-session-persistence',
  '--settings', JSON.stringify({ alwaysThinkingEnabled: false }), '--effort', 'low', '--system-prompt', SYSTEM];
const child = spawn('claude', args, { cwd: CWD, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } });
let buf = '';
const calls = []; // API calls: { at, input, cacheRead, cacheWrite, output, tools: [] }
const toolUses = []; // { at, name, input }
const results = []; // { at, id }
let result = null;
const t0 = Date.now();
let stderr = '';
child.stderr.on('data', c => { stderr = (stderr + c).slice(-3000); });
const done = new Promise(res => {
  child.stdout.on('data', c => {
    buf += c;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      const at = Date.now() - t0;
      if (ev.type === 'stream_event') {
        const e = ev.event;
        if (e.type === 'message_start') { const u = e.message?.usage || {}; calls.push({ at, input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: 0, tools: [] }); }
        if (e.type === 'message_delta' && calls.length) calls.at(-1).output += e.usage?.output_tokens || 0;
        if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use' && calls.length) calls.at(-1).tools.push(e.content_block.name.replace(/^mcp__handry__/, ''));
      }
      if (ev.type === 'assistant') for (const b of ev.message?.content || []) if (b.type === 'tool_use') toolUses.push({ at, name: b.name.replace(/^mcp__handry__/, ''), input: b.input });
      if (ev.type === 'user') for (const b of ev.message?.content || []) if (b.type === 'tool_result') results.push({ at });
      if (ev.type === 'result') { result = { at, subtype: ev.subtype, num_turns: ev.num_turns, usage: ev.usage, cost: ev.total_cost_usd, text: String(ev.result || '').slice(0, 300) }; res(); }
    }
  });
  child.on('exit', () => res());
  setTimeout(res, 15 * 60000);
});
child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: TASK } })}\n`);
await done;
try { child.stdin.end(); child.kill(); } catch {}

// per step: the API calls up to and including the one that pressed the step's key
const log = fs.readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const steps = [];
let cur = { calls: [] };
for (const c of calls) {
  cur.calls.push(c);
  if (c.tools.includes('desktop_key')) { steps.push(cur); cur = { calls: [] }; }
}
if (cur.calls.length) steps.push({ ...cur, tail: true });
let prevAt = 0;
const rows = steps.map((s, i) => {
  const end = s.tail ? (result?.at ?? s.calls.at(-1).at) : s.calls.at(-1).at;
  const sum = k => s.calls.reduce((a, c) => a + c[k], 0);
  const keyLog = log.filter(l => l.tool === 'desktop_key')[i];
  const looks = log.filter(l => l.tool === 'desktop_look' && l.step === i);
  const shots = log.filter(l => l.tool === 'desktop_screenshot' && l.step === i);
  const eye = looks.reduce((a, l) => ({ input: a.input + (l.eyeUsage?.input || 0), cacheRead: a.cacheRead + (l.eyeUsage?.cacheRead || 0), cacheWrite: a.cacheWrite + (l.eyeUsage?.cacheWrite || 0), output: a.output + (l.eyeUsage?.output || 0) }), { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
  const last = s.calls.at(-1);
  const row = {
    step: s.tail ? 'end' : i + 1, wallMs: end - prevAt, apiCalls: s.calls.length, input: sum('input'), cacheRead: sum('cacheRead'), cacheWrite: sum('cacheWrite'), output: sum('output'),
    context: last.input + last.cacheRead + last.cacheWrite, looks: looks.length, shots: shots.length, eye,
    eyeRight: looks.length ? looks.every(l => l.answer === l.truth) : null, move: keyLog?.dir || '', moveValue: keyLog?.value ?? null, best: keyLog?.best ?? null
  };
  prevAt = end;
  return row;
});
const out = { way: WAY, model: MODEL, task: TASK, totalMs: result?.at ?? Date.now() - t0, result, rows, toolUses: toolUses.map(t => `${t.name}(${JSON.stringify(t.input)})`), stderr: result ? '' : stderr };
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(out, null, 2));
console.log(`way ${WAY}: ${out.totalMs} ms, ${result?.num_turns} turns, ${result?.subtype}; "${result?.text}"`);
console.log('step  wall ms  calls  in  cacheRead  cacheWrite  out  context  eye(in+cr+cw/out)  eyeRight  move value/best');
for (const r of rows) console.log(`${String(r.step).padStart(4)} ${String(r.wallMs).padStart(8)} ${String(r.apiCalls).padStart(6)} ${String(r.input).padStart(4)} ${String(r.cacheRead).padStart(10)} ${String(r.cacheWrite).padStart(11)} ${String(r.output).padStart(4)} ${String(r.context).padStart(8)}  ${r.eye.input + r.eye.cacheRead + r.eye.cacheWrite}/${r.eye.output}  ${r.eyeRight}  ${r.move} ${r.moveValue}/${r.best}`);
process.exit(0);
