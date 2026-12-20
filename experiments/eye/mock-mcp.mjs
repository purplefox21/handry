#!/usr/bin/env node
// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (S18): a mock "handry" MCP server with three tools, for the loop comparison (loop.mjs). Same names,
// descriptions and input schemas as core/tools.js; the "window" is a made-up 2048 game (frames.mjs, state in
// GAME_FILE). Nothing touches the Mac:
//   desktop_screenshot → the game window as a picture (JPEG ≤ 1000 px, like the real tool's size)
//   desktop_look       → the SAME picture to the real Haiku eye (core/eye.js, desktop_look's prompt), its text back
//   desktop_key        → left / right / up / down moves the made-up board (then a new 2 or 4), text back
// Every call is logged to CALLS_FILE with its time and, for looks, the eye's tokens. stdout belongs to the protocol.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const GAME = process.env.GAME_FILE;
const CALLS = process.env.CALLS_FILE;
if (!GAME || !CALLS) { process.stderr.write('GAME_FILE and CALLS_FILE are needed\n'); process.exit(2); }
process.env.JEVIS_HOME ||= fs.mkdtempSync(path.join(os.tmpdir(), 'handry-eye-mock-'));
process.env.JEVIS_LANG = 'en';
process.env.JEVIS_JEV = 'off';
const F = await import('./frames.mjs');
const E = await import('../../core/eye.js');
const { TOOLS } = await import('../../core/tools.js');
const DEFS = ['desktop_screenshot', 'desktop_look', 'desktop_key'].map(n => TOOLS.find(t => t.name === n)).map(({ name, description, inputSchema }) => ({ name, description: typeof description === 'function' ? description() : description, inputSchema }));

const eye = E.createEye({ system: E.lookPrompt, model: 'claude-haiku-4-5', rotateEvery: 15, firstAnswerSec: 20 });
eye.warm();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-eye-mockframes-'));
process.on('exit', () => { try { eye.stop(); } catch {} try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

const load = () => JSON.parse(fs.readFileSync(GAME, 'utf8'));
const save = g => fs.writeFileSync(GAME, JSON.stringify(g));
const log = rec => fs.appendFileSync(CALLS, `${JSON.stringify({ at: Date.now(), ...rec })}\n`);
let n = 0;
function picture(g) {
  const src = path.join(TMP, `f${++n}.png`), dst = path.join(TMP, `f${n}.jpg`);
  fs.writeFileSync(src, F.boardFrame(g.board, { score: g.score }));
  execFileSync('sips', ['-s', 'format', 'jpeg', '-Z', '1000', src, '--out', dst], { stdio: 'ignore' });
  const out = { base64: fs.readFileSync(dst).toString('base64'), mimeType: 'image/jpeg', width: 1000, height: 750 };
  fs.rmSync(src, { force: true }); fs.rmSync(dst, { force: true });
  return out;
}

const server = new Server({ name: 'handry', version: '0.0.1' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: DEFS }));
server.setRequestHandler(CallToolRequestSchema, async req => {
  const { name, arguments: args = {} } = req.params;
  const g = load();
  const t0 = Date.now();
  if (name === 'desktop_screenshot') {
    const img = picture(g);
    log({ tool: name, step: g.moves.length, truth: F.boardGrid(g.board), ms: Date.now() - t0 });
    return { content: [{ type: 'image', data: img.base64, mimeType: img.mimeType }, { type: 'text', text: `2048 — 2048 (image ${img.width}×${img.height} pixels; desktop_click_at clicks in these pixels)` }] };
  }
  if (name === 'desktop_look') {
    const img = picture(g);
    const format = String(args.format || '');
    const text = E.lookQuestion({ question: String(args.question || ''), format, app: '2048', window: '2048', width: img.width, height: img.height });
    try {
      const r = await eye.look({ text, image: img }, { totalMs: 15000 });
      const answer = E.cleanAnswer(r.text, format);
      const u = (r.usage || []).reduce((s, e) => ({ input: s.input + e.input, output: s.output + e.output, cacheRead: s.cacheRead + e.cacheRead, cacheWrite: s.cacheWrite + e.cacheWrite }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      log({ tool: name, step: g.moves.length, question: args.question, format, answer, truth: F.boardGrid(g.board), ms: Date.now() - t0, eyeMs: r.ms, eyeUsage: u });
      return { content: [{ type: 'text', text: `${answer}\n(2048 — "2048" · eye ${(r.ms / 1000).toFixed(1)} s)` }] };
    } catch (err) {
      log({ tool: name, step: g.moves.length, error: err.message, ms: Date.now() - t0 });
      return { content: [{ type: 'text', text: err.message }], isError: true };
    }
  }
  if (name === 'desktop_key') {
    const k = String(args.keys || '').toLowerCase().replace(/^arrow\s*|\s*arrow$/g, '').trim();
    const dir = { left: 'left', right: 'right', up: 'up', down: 'down', '←': 'left', '→': 'right', '↑': 'up', '↓': 'down' }[k];
    if (!dir) { log({ tool: name, keys: args.keys, error: 'not an arrow' }); return { content: [{ type: 'text', text: `Pressed ${args.keys} in 2048 (nothing happened).` }] }; }
    const values = Object.fromEntries(['left', 'right', 'up', 'down'].map(d => [d, F.moveValue(g.board, d)]));
    const best = Math.max(...Object.values(values).filter(v => v !== null));
    const m = F.move(g.board, dir);
    const before = F.boardGrid(g.board);
    if (m.moved) {
      const r = F.rng(g.seed + g.moves.length * 7919);
      g.board = F.spawnTile(m.board, r);
      g.score += m.gained;
    }
    g.moves.push({ dir, moved: m.moved, value: values[dir], best });
    save(g);
    log({ tool: name, step: g.moves.length, dir, moved: m.moved, value: values[dir], best, before, ms: Date.now() - t0 });
    return { content: [{ type: 'text', text: `Pressed ${dir} in 2048.` }] };
  }
  return { content: [{ type: 'text', text: `Unknown tool ${name}` }], isError: true };
});
await server.connect(new StdioServerTransport());
