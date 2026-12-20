#!/usr/bin/env node
// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// A stand-in for the `claude` CLI in stream-json mode (tests/pilot-e2e.mjs): no model, no MCP server, no tool runs.
// It speaks the events core/pilot.js reads, the way the real CLI 2.1.332 did in the probes:
//   init on the first message; a replay (isReplay) of each message when it enters the conversation; message_start
//   per round trip (usage.cache_read_input_tokens = FAKE_CONTEXT or the step's ctx); text deltas; assistant
//   tool_use + user tool_result; result (model_usage_since_last_result); control_request interrupt → control_response
//   and a result error_during_execution. A message written while a turn runs is folded in at the next tool boundary;
//   one written during the closing round trip runs as its own turn after the result.
//   --resume <id>: ids listed in FAKE_KNOWN_SESSIONS (comma-separated) resume; any other id fails like the real CLI.
// Env: FAKE_CLAUDE_SCRIPT = JSON [[pattern, steps]] matched against the last line of a message; steps:
//   { say }, { raw }, { tool, args, result, isError, ms }, { wait: ms }, { die: true }, { silent: true }, { ctx }
// FAKE_CLAUDE_LOG: a file where each start writes one JSON line { args, pid }; messages are appended as { msg } (and
// images: [{ media_type, bytes }] when the message carried image blocks).
// Assistant events carry the round's message id, model and usage (as the real CLI's do: brain/claude-code.js sums
// them for a stopped run); the result's text is the last text said in the turn ('ok' without one).
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

const argv = process.argv.slice(2);
const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const LOG = process.env.FAKE_CLAUDE_LOG;
const logLine = obj => { if (LOG) fs.appendFileSync(LOG, `${JSON.stringify(obj)}\n`); };
logLine({ args: argv, pid: process.pid });

const resume = opt('--resume');
const known = String(process.env.FAKE_KNOWN_SESSIONS || '').split(',').filter(Boolean);
const replayOn = argv.includes('--replay-user-messages');
const model = opt('--model') || 'claude-sonnet-5-5';
const script = JSON.parse(process.env.FAKE_CLAUDE_SCRIPT || '[]');
const baseCtx = Number(process.env.FAKE_CONTEXT) || 12000;
const sessionId = resume || randomUUID();
const out = obj => process.stdout.write(`${JSON.stringify(obj)}\n`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

let started = false;
let busy = false;
let interrupted = false;
let wake = null; // wakes the turn loop when a message or an interrupt comes
const inbox = []; // messages not yet in the conversation
let ctx = baseCtx;
let msgId = 'msg_0';
let lastSaid = '';

function stepsFor(text) {
  const said = String(text).split('\n').at(-1);
  const hit = script.find(([p]) => new RegExp(p, 'iu').test(said));
  if (!hit) return [{ say: '-' }];
  return typeof hit[1] === 'string' ? [{ raw: hit[1] }] : hit[1].map(s => ({ ...s }));
}

const usage = () => ({ input_tokens: 3, cache_read_input_tokens: ctx, cache_creation_input_tokens: 40, output_tokens: 0 });
function round() { msgId = `msg_${randomUUID().slice(0, 8)}`; out({ type: 'stream_event', event: { type: 'message_start', message: { usage: usage() } } }); }
const assistant = content => out({ type: 'assistant', message: { id: msgId, model, usage: usage(), content } });
async function streamText(text) {
  out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } });
  for (let i = 0; i < text.length; i += 4) {
    if (interrupted) return;
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 4) } } });
    await sleep(2);
  }
  if (text.trim()) lastSaid = text.trim();
  assistant([{ type: 'text', text }]);
}

function result({ error = false, n }) {
  const u = { inputTokens: 3, outputTokens: 20, cacheReadInputTokens: ctx, cacheCreationInputTokens: 40, costUSD: 0.001 };
  out({ type: 'result', subtype: error ? 'error_during_execution' : 'success', is_error: error, num_turns: n, result: error ? '' : (lastSaid || 'ok'), session_id: sessionId, duration_ms: 50, usage: { input_tokens: 3, output_tokens: 20, cache_read_input_tokens: ctx, cache_creation_input_tokens: 40 }, modelUsage: { [model]: u }, model_usage_since_last_result: { [model]: u } });
}

function admit(msgs) {
  for (const m of msgs) if (replayOn) out({ type: 'user', message: { role: 'user', content: m }, isReplay: true, session_id: sessionId });
}

async function runTurn() {
  busy = true;
  interrupted = false;
  lastSaid = '';
  const first = inbox.splice(0);
  admit(first);
  const steps = first.flatMap(stepsFor);
  if (steps[0]?.silent) await new Promise(() => {}); // never answers
  let n = 0;
  round(); n++;
  await sleep(20);
  while (steps.length) {
    if (interrupted) break;
    const st = steps.shift();
    if (st.ctx) ctx = st.ctx;
    if (st.die) { process.exit(3); }
    if (st.silent) { await new Promise(() => {}); }
    if (st.wait) { await sleep(st.wait); continue; }
    if (st.tool) {
      const id = `tu_${randomUUID().slice(0, 8)}`;
      out({ type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id, name: `mcp__handry__${st.tool}` } } });
      await sleep(5);
      assistant([{ type: 'tool_use', id, name: `mcp__handry__${st.tool}`, input: st.args || {} }]);
      await sleep(Number(st.ms) || 5);
      out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: st.result ?? 'tamam' }], is_error: Boolean(st.isError) }] } });
      if (interrupted) break;
      // a tool boundary: messages that came meanwhile join this turn
      if (inbox.length) { const more = inbox.splice(0); admit(more); steps.push(...more.flatMap(stepsFor)); }
      round(); n++;
      await sleep(20);
      continue;
    }
    await streamText(st.say != null ? `${st.say}\n` : `${st.raw ?? ''}`);
  }
  if (interrupted) {
    out({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
    result({ error: true, n });
  } else {
    result({ n });
  }
  busy = false;
  interrupted = false;
  if (inbox.length) setTimeout(runTurn, 5);
}

let buf = '';
process.stdin.on('data', d => {
  buf += d;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type === 'control_request' && ev.request?.subtype === 'interrupt') {
      out({ type: 'control_response', response: { subtype: 'success', request_id: ev.request_id, response: { still_queued: [] } } });
      if (busy) interrupted = true;
      continue;
    }
    if (ev.type !== 'user') continue;
    // a content array (S16: image blocks, then the text): the words are the text blocks; the images are counted
    const content = ev.message?.content;
    const blocks = Array.isArray(content) ? content : null;
    const text = typeof content === 'string' ? content : blocks ? blocks.filter(b => b?.type === 'text').map(b => b.text).join('\n') : JSON.stringify(content);
    const images = blocks ? blocks.filter(b => b?.type === 'image' && b.source?.type === 'base64' && b.source.data).map(b => ({ media_type: b.source.media_type, bytes: Buffer.from(b.source.data, 'base64').length })) : [];
    logLine(images.length ? { msg: text, images } : { msg: text });
    if (!started) {
      started = true;
      if (resume && !known.includes(resume)) {
        out({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, result: '', errors: [`No conversation found with session ID: ${resume}`], session_id: randomUUID(), usage: {}, modelUsage: {} });
        process.stderr.write(`No conversation found with session ID: ${resume}\n`);
        setTimeout(() => process.exit(1), 10);
        return;
      }
      out({ type: 'system', subtype: 'init', session_id: sessionId, tools: ['mcp__handry__desktop_click', 'mcp__handry__more_tools'], mcp_servers: [{ name: 'handry', status: 'connected' }], model });
    }
    inbox.push(text);
    if (!busy) runTurn();
  }
});
// FAKE_LINGER_MS: stays that long after its input ended (the real CLI took ~0.7 s from result to exit)
process.stdin.on('end', () => setTimeout(() => process.exit(0), Number(process.env.FAKE_LINGER_MS) || 0));
