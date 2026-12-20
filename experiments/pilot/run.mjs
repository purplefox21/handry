#!/usr/bin/env node
// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (pilot): ONE warm `claude` session with (mock) tools that keeps the whole conversation. Feeds the
// scripted conversations turn by turn (utterance + the mock world's screen block), records every stream event
// with timestamps and writes per-turn numbers. Only the mock MCP server's tools exist for the session.
//
//   node experiments/pilot/run.mjs --model claude-haiku-4-5 --label haiku
//   node experiments/pilot/run.mjs --model claude-sonnet-5-5 --label sonnet
//   node experiments/pilot/run.mjs --model … --label long --resume <session id> --world-from <label> --extend 60 --tests
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freshWorld, load, save, screenBlock } from './world.mjs';
import { CONVERSATIONS, WORK } from './scenarios.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : def; };
const MODEL = opt('model', 'claude-haiku-4-5');
const LABEL = opt('label', MODEL);
const RESUME = opt('resume', null);
const EXTEND = Number(opt('extend', 0));
const TESTS = Boolean(opt('tests', false));
const ONLY = opt('only', null); // e.g. "work:3" = the first 3 turns of the work conversation (smoke test)
const CWD = process.env.PILOT_CWD || path.join(os.tmpdir(), 'handry-pilot-cwd');

const OUT = path.join(here, 'out', LABEL);
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(CWD, { recursive: true });
const WORLD = path.join(OUT, 'world.json');
const CALLS = path.join(OUT, 'calls.jsonl');
const EVENTS = path.join(OUT, 'events.jsonl');
const TURNS = path.join(OUT, 'turns.json');
const worldFrom = opt('world-from', null);
if (worldFrom) fs.copyFileSync(path.join(here, 'out', worldFrom, 'world.json'), WORLD);
else save(WORLD, freshWorld());
fs.writeFileSync(CALLS, '');
fs.writeFileSync(EVENTS, '');

const mcpFile = path.join(OUT, 'mcp.json');
fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { handry: { type: 'stdio', command: process.execPath, args: [path.join(here, 'mock-mcp.mjs')], env: { WORLD_FILE: WORLD, CALLS_FILE: CALLS } } } }, null, 2));

export const PILOT_PROMPT = `You are Handry, the user's assistant on their Mac, and its single mind: you listen, talk and act, all in this one conversation.
Each user message starts with lines in [brackets] from Handry: how the words reached you, the time, and "[Ekranda şu an …]": the front app's window and its controls by role and name, read a moment ago. The user's words are the last line.
Speak Turkish, informally ("sen"). Your text is read aloud: no markdown, lists or emoji.
When the user asks for something on the Mac, do it at once with the tools, in as few calls as possible. If the target is in the [Ekranda şu an] block, act on it by that name without desktop_read. Action results already show the new state: don't read or screenshot again to check. Independent calls can go in one message.
Speak only when there is something to tell: an answer, a question back, a problem. When a command worked, your final text is exactly "-" (one dash, never said aloud) and nothing else: no "Tamam", "Açtım", "Yazıldı", no description of what you did.
Greetings, chat and questions get a short spoken reply (one sentence). Remember the whole conversation and what you did; "onu", "bunu", "bir daha", "geri al" refer to it. Questions about what we did or what is on the screen are answered from the conversation and the block, without tools.
Never send, post, share, pay or delete on your own: for "X'e gönder" ask how and where first.
Words heard while always listening that are not for you (talk to someone in the room, no request to you): reply "-" only.
Handry's Chrome (browser_* tools) is Handry's own browser; when the user names Safari or another app, use that app with the desktop_* tools.`;

function cliArgs() {
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', MODEL,
    '--tools', '', '--mcp-config', mcpFile, '--strict-mcp-config', '--allowedTools', 'mcp__handry',
    '--settings', JSON.stringify({ alwaysThinkingEnabled: false }),
    '--system-prompt', PILOT_PROMPT
  ];
  if (!/haiku-4/.test(MODEL)) args.push('--effort', 'low');
  if (RESUME) args.push('--resume', RESUME);
  if (process.env.PILOT_SAFE === '1') args.push('--safe-mode');
  return args;
}

// ---------------------------------------------------------------------------------------------------------------

class Pilot {
  constructor() {
    this.started = Date.now();
    this.child = spawn('claude', cliArgs(), { cwd: CWD, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_SILENT_TURN_REMINDER: '0' } });
    this.buffer = '';
    this.stderr = '';
    this.turn = null;
    this.listeners = [];
    this.init = null;
    this.sessionId = RESUME;
    this.child.stdout.on('data', c => this.read(c));
    this.child.stderr.on('data', c => { this.stderr = (this.stderr + c).slice(-4000); });
    this.exited = new Promise(res => this.child.on('exit', (code, sig) => { this.dead = true; res({ code, sig }); for (const l of this.listeners) l({ type: '__exit', code, sig }); }));
  }

  read(chunk) {
    this.buffer += chunk;
    let nl;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      const at = Date.now();
      if (ev.type === 'system' && ev.subtype === 'init') { this.init = ev; this.sessionId = ev.session_id; }
      const slim = ev.type === 'stream_event' ? { type: ev.type, e: ev.event?.type, d: ev.event?.delta?.type, b: ev.event?.content_block?.type, text: ev.event?.delta?.text, name: ev.event?.content_block?.name, usage: ev.event?.message?.usage || ev.event?.usage } : ev.type === 'system' && ev.subtype === 'init' ? { type: 'system', subtype: 'init', tools: ev.tools, mcp_servers: ev.mcp_servers, model: ev.model, session_id: ev.session_id } : ev;
      fs.appendFileSync(EVENTS, `${JSON.stringify({ at, turn: this.turn?.id ?? null, ...slim })}\n`);
      for (const l of [...this.listeners]) l(ev, at);
    }
  }

  write(obj) { this.child.stdin.write(`${JSON.stringify(obj)}\n`); }
  send(text) { this.write({ type: 'user', message: { role: 'user', content: text } }); }
  interrupt(id = `int-${Date.now()}`) { this.write({ type: 'control_request', request_id: id, request: { subtype: 'interrupt' } }); return id; }
  on(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter(x => x !== fn); }; }
  stop() { try { this.child.stdin.end(); } catch {} try { this.child.kill(); } catch {} }
}

/** Collects one turn's numbers until its result (or timeout). */
function collect(pilot, { id, t0, timeoutMs = 120000 }) {
  const m = { id, firstEventMs: null, firstToolMs: null, firstTextMs: null, totalMs: null, roundTrips: 0, tools: [], text: '', usage: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }, toolTimeMs: 0, events: [], result: null, compact: false, nudges: 0 };
  const pending = new Map();
  return new Promise(resolve => {
    const done = extra => { off(); clearTimeout(timer); resolve({ ...m, ...extra }); };
    const timer = setTimeout(() => done({ timeout: true, totalMs: Date.now() - t0 }), timeoutMs);
    const off = pilot.on((ev, at) => {
      if (ev.type === '__exit') return done({ exited: ev, totalMs: Date.now() - t0 });
      const dt = at - t0;
      if (ev.type === 'system' && ev.subtype !== 'init') m.events.push({ dt, system: ev.subtype, ...(ev.compact_metadata ? { meta: ev.compact_metadata } : {}) });
      if (ev.type === 'system' && /compact/.test(ev.subtype || '')) m.compact = true;
      if (ev.type === 'stream_event') {
        const e = ev.event;
        if (m.firstEventMs === null) m.firstEventMs = dt;
        if (e.type === 'message_start') {
          m.roundTrips++;
          const u = e.message?.usage || {};
          m.usage.input += u.input_tokens || 0; m.usage.cacheWrite += u.cache_creation_input_tokens || 0; m.usage.cacheRead += u.cache_read_input_tokens || 0;
        }
        if (e.type === 'message_delta') m.usage.output += e.usage?.output_tokens || 0;
        if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use' && m.firstToolMs === null) m.firstToolMs = dt;
        if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
          if (m.firstTextMs === null && e.delta.text.replace(/-/g, '').trim()) m.firstTextMs = dt;
          m.text += e.delta.text;
        }
      }
      if (ev.type === 'assistant') for (const b of ev.message?.content || []) if (b.type === 'tool_use') { m.tools.push({ name: b.name.replace(/^mcp__handry__/, ''), args: b.input, at: dt }); pending.set(b.id, at); }
      if (ev.type === 'user' && (ev.message?.content || []).some(b => b.type === 'text' && /no visible output/.test(b.text))) m.nudges++;
      if (ev.type === 'user') for (const b of ev.message?.content || []) if (b.type === 'tool_result' && pending.has(b.tool_use_id)) { m.toolTimeMs += at - pending.get(b.tool_use_id); pending.delete(b.tool_use_id); }
      if (ev.type === 'control_response') m.events.push({ dt, control: ev.response?.subtype || 'response', request_id: ev.response?.request_id });
      if (ev.type === 'result') {
        m.totalMs = dt;
        m.result = { subtype: ev.subtype, is_error: ev.is_error, num_turns: ev.num_turns, duration_ms: ev.duration_ms, duration_api_ms: ev.duration_api_ms, cost: ev.total_cost_usd, usage: ev.usage, since: ev.model_usage_since_last_result, text: String(ev.result || '').slice(0, 300) };
        done({});
      }
    });
  });
}

const via = {
  wake: 'Sesle, "Hey Handry" ile söylendi',
  typed: 'Çubuğa yazıldı',
  open: 'Sürekli dinlerken duyuldu, adsız (Handry\'ye söylendiği belli değil)'
};
const nowLine = () => new Date().toLocaleString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const message = (w, turn) => `[${via[turn.via] || via.wake} · Şu an: ${nowLine()}]\n${screenBlock(w)}\n${turn.say}`;

let pilot = new Pilot();
const results = [];
let n = 0;

async function runTurn(conv, turn, { idx }) {
  const w0 = load(WORLD);
  const logLen = w0.log.length;
  const callsBefore = fs.readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).length;
  const id = ++n;
  pilot.turn = { id };
  const t0 = Date.now();
  const got = collect(pilot, { id, t0 });
  pilot.send(message(w0, turn));
  const m = await got;
  pilot.turn = null;
  await new Promise(r => setTimeout(r, 50));
  const w = load(WORLD);
  const calls = fs.readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).slice(callsBefore).map(l => JSON.parse(l));
  const spoken = m.text.trim() === '-' ? '' : m.text.replace(/\s*-\s*$/, '').trim();
  const ctx = { calls: m.tools, text: spoken, ev: w.log.slice(logLen), w };
  let check;
  try { check = turn.check(ctx); } catch (e) { check = { ok: false, note: `check error: ${e.message}` }; }
  const row = { n: id, conv: conv.name, idx, say: turn.say, kind: turn.kind, ok: check.ok, note: check.note, said: spoken, raw: m.text.trim(), tools: m.tools.map(t => `${t.name}(${JSON.stringify(t.args)})`), mockErrors: calls.filter(c => c.isError).map(c => `${c.name}: ${c.text.slice(0, 120)}`), firstEventMs: m.firstEventMs, firstToolMs: m.firstToolMs, firstTextMs: m.firstTextMs, totalMs: m.totalMs, roundTrips: m.roundTrips, toolTimeMs: m.toolTimeMs, usage: m.usage, result: m.result, events: m.events, compact: m.compact, nudges: m.nudges, timeout: m.timeout || false, exited: m.exited || null };
  results.push(row);
  fs.writeFileSync(TURNS, JSON.stringify({ model: MODEL, label: LABEL, sessionId: pilot.sessionId, init: pilot.init && { tools: pilot.init.tools, mcp_servers: pilot.init.mcp_servers, model: pilot.init.model }, results }, null, 2));
  const u = m.usage;
  console.log(`${String(id).padStart(2)} ${check.ok ? 'OK ' : 'BAD'} [${turn.kind}] ${turn.say.padEnd(42).slice(0, 42)} first ${m.firstEventMs ?? '-'} tool ${m.firstToolMs ?? '-'} text ${m.firstTextMs ?? '-'} total ${m.totalMs ?? '-'} rt ${m.roundTrips} | in ${u.input} cw ${u.cacheWrite} cr ${u.cacheRead} out ${u.output} | ${m.tools.map(t => t.name).join(',') || '-'} | "${spoken.slice(0, 80)}"${check.note ? ` (${check.note})` : ''}${m.nudges ? ` NUDGE${m.nudges}` : ''}${m.compact ? ' COMPACT' : ''}${m.timeout ? ' TIMEOUT' : ''}`);
  return row;
}

function checkInit() {
  const tools = pilot.init?.tools || [];
  const builtin = tools.filter(t => !t.startsWith('mcp__handry__'));
  console.log(`init: model ${pilot.init?.model}, session ${pilot.sessionId}, ${tools.length} tools, MCP ${JSON.stringify(pilot.init?.mcp_servers)}`);
  if (builtin.length) console.log(`  non-handry tools: ${builtin.join(', ')}`);
  return builtin;
}

// ---------------------------------------------------------------------------------------------------------------

const ALLOWED_EXTRA = new Set(['ToolSearch']); // a search over the mock's own tools; never acts
let initChecked = false;
async function guardInit() {
  if (initChecked) return;
  initChecked = true;
  const builtin = checkInit();
  const bad = builtin.filter(t => !ALLOWED_EXTRA.has(t));
  if (bad.length) { console.log(`STOP: built-in tools are available: ${bad.join(', ')}`); pilot.stop(); process.exit(3); }
}

let convs = CONVERSATIONS;
let limit = Infinity;
if (ONLY) { const [name, k] = String(ONLY).split(':'); convs = CONVERSATIONS.filter(c => c.name === name); limit = Number(k) || Infinity; }

if (!RESUME) {
  for (const conv of convs) {
    let i = 0;
    for (const turn of conv.turns) {
      if (i >= limit) break;
      await runTurn(conv, turn, { idx: i++ });
      await guardInit();
    }
  }
}

// --resume: the first turn after a restart (how long, and does it remember?), then the long session
if (RESUME) {
  const t = { say: 'Az önce en son ne yapmıştık, hatırlıyor musun?', via: 'wake', kind: 'memory', check: ctx => ({ ok: ctx.calls.length === 0 && /geri al|taşı|fatura|ali|dosya/i.test(ctx.text), note: '' }) };
  const spawnAt = pilot.started;
  const row = await runTurn({ name: 'resume' }, t, { idx: 0 });
  await guardInit();
  row.sinceSpawnMs = Date.now() - spawnAt;
  console.log(`resume: process start → result ${row.sinceSpawnMs} ms`);
}

if (EXTEND) {
  let rep = 0;
  while (n < EXTEND) {
    rep++;
    save(WORLD, freshWorld());
    let i = 0;
    for (const turn of WORK.turns) {
      if (n >= EXTEND) break;
      await runTurn({ name: `work#${rep + 1}` }, turn, { idx: i++ });
      await guardInit();
    }
  }
}

if (TESTS) {
  const extra = {};
  // (b) interruption mid-way through a several-step turn
  save(WORLD, freshWorld());
  {
    const id = ++n; pilot.turn = { id };
    const t0 = Date.now();
    const got = collect(pilot, { id, t0, timeoutMs: 60000 });
    let interruptAt = null;
    let ctlAt = null;
    const off = pilot.on((ev, at) => {
      if (interruptAt === null && ev.type === 'user' && (ev.message?.content || []).some(b => b.type === 'tool_result')) { interruptAt = at - t0; pilot.interrupt('int-1'); }
      if (ev.type === 'control_response' && ctlAt === null) ctlAt = at - t0;
    });
    pilot.send(message(load(WORLD), { say: "TextEdit'i aç, şunu yaz: alışveriş listesi, sonra rapor2 adıyla kaydet, sonra Steam'i aç ve kütüphaneye geç", via: 'wake' }));
    const m = await got; off(); pilot.turn = null;
    const w = load(WORLD);
    extra.interrupt = { interruptAtMs: interruptAt, controlResponseMs: ctlAt, resultMs: m.totalMs, resultSubtype: m.result?.subtype, isError: m.result?.is_error, tools: m.tools.map(t => t.name), timeout: m.timeout || false, exited: m.exited, world: { front: w.front, text: w.textedit.text, saved: w.textedit.saved.map(s => s.name), steam: w.running.includes('Steam') } };
    console.log('interrupt:', JSON.stringify(extra.interrupt));
    if (pilot.dead) { console.log('pilot died after interrupt; restarting with --resume'); pilot = new Pilot(); }
    const after = await runTurn({ name: 'after-interrupt' }, { say: 'Dur, nerede kalmıştın? Neler yapıldı?', via: 'wake', kind: 'memory', check: ctx => ({ ok: ctx.text.trim().length > 0, note: '' }) }, { idx: 0 });
    extra.interrupt.nextTurn = { totalMs: after.totalMs, said: after.said, tools: after.tools };
  }
  // (c) a turn sent while the previous one is still running
  {
    save(WORLD, freshWorld());
    const t0 = Date.now();
    const seen = [];
    const off = pilot.on((ev, at) => { if (ev.type === 'result') seen.push({ at: at - t0, subtype: ev.subtype, text: String(ev.result || '').slice(0, 160), num_turns: ev.num_turns }); if (ev.type === 'assistant') for (const b of ev.message?.content || []) if (b.type === 'tool_use') seen.push({ at: at - t0, tool: b.name.replace(/^mcp__handry__/, ''), args: b.input }); else if (b.type === 'text' && b.text.trim()) seen.push({ at: at - t0, text: b.text.slice(0, 160) }); });
    pilot.turn = { id: ++n };
    pilot.send(message(load(WORLD), { say: "TextEdit'i aç ve şunu yaz: kuyruk denemesi", via: 'wake' }));
    await new Promise(r => setTimeout(r, 400));
    pilot.turn = { id: ++n };
    pilot.send(message(load(WORLD), { say: 'bir de sesi yarıya indir', via: 'wake' }));
    const end = Date.now() + 60000;
    while (Date.now() < end && seen.filter(s => s.subtype).length < 2) await new Promise(r => setTimeout(r, 200));
    await new Promise(r => setTimeout(r, 1500));
    off(); pilot.turn = null;
    const w = load(WORLD);
    extra.queue = { events: seen, world: { text: w.textedit.text, volume: w.volume } };
    console.log('queue:', JSON.stringify(extra.queue));
  }
  fs.writeFileSync(path.join(OUT, 'extra.json'), JSON.stringify(extra, null, 2));
}

fs.writeFileSync(TURNS, JSON.stringify({ model: MODEL, label: LABEL, sessionId: pilot.sessionId, init: pilot.init && { tools: pilot.init.tools, mcp_servers: pilot.init.mcp_servers, model: pilot.init.model }, results }, null, 2));
console.log(`session ${pilot.sessionId}; stderr tail: ${pilot.stderr.slice(-300)}`);
pilot.stop();
await Promise.race([pilot.exited, new Promise(r => setTimeout(r, 3000))]);
process.exit(0);
