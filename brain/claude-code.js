// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Brain: Claude Code in print mode on the user's subscription. Handry tools
// come in through MCP; only those tools are allowed.
import { spawn, execFile } from 'node:child_process';
import { homeDir, config } from '../core/config.js';
import { brainPrompt, findBinary, mcpConfigFile, shortName, resultText } from './common.js';
import { MCP_NAME } from '../core/brand.js';
import { T } from '../core/i18n.js';
import { fromClaudeResult, recordEntries } from '../core/usage.js';
import { noteSession } from '../core/chats.js';

export const id = 'claude-code';
export const label = () => T('Claude (abonelik)', 'Claude (subscription)');

// Installed but not signed in: every run would fail, so the sign-in is asked of `claude auth status` (~0.3 s) and
// kept: 10 min when signed in, 5 s when not (the user may be signing in right now). Only a clear "no" counts: an
// old CLI, an odd answer or a slow one is taken as signed in, and the run itself tells.
const SIGNED_IN_TTL = 10 * 60_000, SIGNED_OUT_TTL = 5_000;
let login = null; // { at, bin, ok }
export function resetDetect() { login = null; }

/** { installed, loggedIn } */
export async function detect({ fresh = false } = {}) {
  const bin = findBinary('claude');
  if (!bin) return { installed: false, loggedIn: false };
  if (fresh || !login || login.bin !== bin || Date.now() - login.at > (login.ok ? SIGNED_IN_TTL : SIGNED_OUT_TTL)) {
    const ok = await new Promise(resolve => {
      execFile(bin, ['auth', 'status'], { timeout: 8000 }, (err, stdout) => {
        try { resolve(JSON.parse(stdout).loggedIn !== false); } catch { resolve(true); }
      });
    });
    login = { at: Date.now(), bin, ok };
  }
  return { installed: true, loggedIn: login.ok };
}

/**
 * Known to be signed out? The talker and the pilot ask before each turn, so it answers at once from the last
 * detect() and lets an old "no" be asked again in the background (the user signs in, the next sentence works).
 */
export function signedOut() {
  if (!login || login.ok) return false;
  if (Date.now() - login.at > SIGNED_OUT_TTL) detect().catch(() => {});
  return login.bin === findBinary('claude');
}

export async function available() {
  const d = await detect();
  if (!d.installed) return { ok: false, reason: T('kurulu değil', 'not installed') };
  if (!d.loggedIn) return { ok: false, reason: T('giriş yapılmamış', 'not signed in') };
  return { ok: true };
}

/** Thinking off for this run? Effort "low" with the default ("Hızlı") model or a Haiku; not for "Güçlü" or effort medium+. */
export function thinkingOff({ model, effort, settings = config().brain.providers['claude-code'] || {} }) {
  if (effort !== 'low') return false;
  return !model || model === settings.model || /haiku/i.test(model);
}

/**
 * Lean mode: a short Handry system prompt instead of Claude Code's long coding
 * one, and none of its built-in coding tools (shell, file edits…). The Handry
 * tools come in through MCP either way. Measured on a form task: same result,
 * about 2–6× cheaper and faster, and no shell access for the brain.
 */
/**
 * Input while it works (S15, 2026-12-17; the user in a chess game: what was said during the job ran after it as a
 * new job): the message goes in through stream-json input (as core/pilot.js), with --replay-user-messages each
 * written message comes back (isReplay) when it enters the conversation. Right after the process starts
 * onEvent gets { type: 'input', add }: add(text) → { ok, taken } (taken: a promise, true once the message was
 * replayed, false when the process ended without it). A message written mid-turn joins at the next tool boundary;
 * one written during the closing round trip runs as a turn of its own (its result follows); stdin is closed once
 * every written message was replayed and answered, which ends the process as -p did; run() resolves at that result
 * (the process closes in the background).
 * mcpConfig / bin: another MCP config and `claude` (the probes and tests: the experiment's mock server).
 */
const AFTER_RESULT_MS = 8000; // a written message not replayed by then is given up on (it runs after the job)
// The job ends at its result, not when the process closes: result → close took ~0.7 s (measured, -p and stream-json
// alike), so every job answered that much later. The process exits on its own once stdin is closed; one still there
// this long after is killed.
const LINGER_MS = 5000;

/** The context of one API call: what it read (fresh, from the cache, written to the cache). */
const contextOf = u => (u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0);

export function run({ text, sessionId, onEvent, signal, model, effort, mcpConfig, bin: binOverride }) {
  const bin = binOverride || findBinary('claude');
  const settings = config().brain.providers['claude-code'] || {};
  const args = [
    '-p', '--input-format', 'stream-json',
    '--output-format', 'stream-json', '--verbose', '--replay-user-messages',
    '--mcp-config', mcpConfig || mcpConfigFile(), '--strict-mcp-config',
    '--allowedTools', `mcp__${MCP_NAME}`
  ];
  const prompt = brainPrompt();
  if (settings.lean === false) args.push('--append-system-prompt', prompt);
  else args.push('--tools', '', '--system-prompt', prompt);
  const chosenModel = model || settings.model;
  const chosenEffort = effort || settings.effort;
  if (chosenModel) args.push('--model', chosenModel);
  if (chosenEffort) args.push('--effort', chosenEffort);
  // Ordinary jobs (effort "low" on the "Hızlı" model or the small one) run without thinking: in real use a turn
  // with a thinking block took 2.4–2.9 s, one without 1.4–1.9 s (2026-12-16). "medium" and up, and the "Güçlü"
  // model, keep thinking. A --resume'd session takes either setting.
  if (thinkingOff({ model: chosenModel, effort: chosenEffort, settings })) args.push('--settings', JSON.stringify({ alwaysThinkingEnabled: false }));
  if (sessionId) args.push('--resume', sessionId);

  return new Promise((resolve, reject) => {
    // CLAUDE_CODE_SILENT_TURN_REMINDER=0: no "the user hasn't heard from you in a while" reminders mid-run (they made
    // the model write filler between tool calls; Handry shows the steps itself).
    const env = { ...process.env, CLAUDE_CODE_SILENT_TURN_REMINDER: '0' };
    const child = spawn(bin, args, { cwd: homeDir('brain'), stdio: ['pipe', 'pipe', 'pipe'], env });
    const names = new Map();
    let buffer = '';
    const texts = [];
    let session = sessionId || null;
    let errText = '';
    let sent = 0;          // user messages written (the task is the first)
    let replayed = 0;      // … and seen back: they entered the conversation
    let closed = false;    // stdin ended: nothing more can be written
    let results = 0;
    let prevUsage = {};
    let lastContext = 0;   // the last API call's context (input + cache read + cache write)
    let waitTimer = null;
    const adds = [];       // { n, settle }: messages written after the task, in order
    let settled = false;   // run() resolved or rejected (at the result, or when the process closed)
    const done = (ok, value) => { if (settled) return; settled = true; (ok ? resolve : reject)(value); };
    const unbilled = new Map(); // assistant messages since the last result: message id → { model, usage } (a stopped run's usage)

    const endInput = () => {
      clearTimeout(waitTimer);
      if (closed) return;
      closed = true;
      try { child.stdin.end(); } catch {}
      // (a process that doesn't go after its input ended is not left behind)
      const linger = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { try { child.kill('SIGTERM'); } catch {} } }, LINGER_MS);
      linger.unref?.();
      child.once('close', () => clearTimeout(linger));
    };
    const write = msg => { sent++; try { child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: msg } })}\n`); } catch {} };
    child.stdin.on('error', () => { closed = true; });

    signal?.addEventListener('abort', () => { endInput(); child.kill('SIGTERM'); }, { once: true });

    write(text);
    onEvent({
      type: 'input',
      add(msg) {
        if (closed || settled || signal?.aborted || child.exitCode !== null) return { ok: false, taken: Promise.resolve(false) };
        let settle;
        const taken = new Promise(r => { settle = r; });
        write(String(msg));
        adds.push({ n: sent, settle });
        clearTimeout(waitTimer);
        return { ok: true, taken };
      }
    });

    const handle = ev => {
      if (ev.type === 'system' && ev.subtype === 'init') {
        // (an added message that became a turn of its own starts with another init: said once)
        if (!results) onEvent({ type: 'status', text: T('Claude başladı', 'Claude started') });
        session = ev.session_id;
      } else if (ev.type === 'user' && ev.isReplay) {
        replayed++;
        const a = adds.find(x => x.n === replayed);
        if (a) { a.settle(true); a.settle = () => {}; }
      } else if (ev.type === 'assistant') {
        const m = ev.message || {};
        if (m.usage) {
          lastContext = contextOf(m.usage) || lastContext;
          unbilled.set(m.id || `m${unbilled.size}`, { model: m.model || chosenModel, usage: m.usage });
        }
        for (const block of m.content || []) {
          if (block.type === 'text' && block.text.trim()) onEvent({ type: 'text', text: block.text });
          if (block.type === 'tool_use') {
            names.set(block.id, shortName(block.name));
            if (block.name.startsWith(`mcp__${MCP_NAME}__`)) onEvent({ type: 'tool', name: shortName(block.name), args: block.input });
          }
        }
      } else if (ev.type === 'user') {
        for (const block of Array.isArray(ev.message?.content) ? ev.message.content : []) {
          if (block.type !== 'tool_result') continue;
          const name = names.get(block.tool_use_id);
          if (!name || name === 'ToolSearch') continue;
          const { text: out, image } = resultText(block.content);
          onEvent({ type: 'tool_result', name, text: out, isError: Boolean(block.is_error), image });
        }
      } else if (ev.type === 'result') {
        if (ev.result && !texts.includes(ev.result)) texts.push(ev.result);
        session = ev.session_id || session;
        // tokens of this result (core/usage.js); after --resume modelUsage carries earlier runs
        // (model_usage_since_last_result, newer CLIs: exactly this turn's)
        const { entries, snapshot } = fromClaudeResult(ev, { prev: prevUsage, resumed: Boolean(sessionId) && results === 0, model: chosenModel });
        prevUsage = snapshot;
        results++;
        unbilled.clear();
        recordEntries('worker', entries, { ms: ev.duration_ms });
        if (!lastContext && ev.usage) lastContext = Math.round(contextOf(ev.usage) / Math.max(1, Number(ev.num_turns) || 1));
        // the task itself is in once there is a result; an added message not in yet still gets its turn
        replayed = Math.max(replayed, 1);
        if (replayed >= sent) {
          endInput();
          // nothing pending: the job's answer is ready now (an error result, e.g. a session --resume doesn't know,
          // still waits for the close and its exit code)
          if (!ev.is_error && !signal?.aborted) {
            if (session && lastContext) noteSession(session, { context: lastContext });
            done(true, { text: texts.join('\n\n'), sessionId: session, context: lastContext });
          }
        } else { clearTimeout(waitTimer); waitTimer = setTimeout(endInput, AFTER_RESULT_MS); }
      }
    };

    child.stdout.on('data', chunk => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        handle(ev);
      }
    });
    child.stderr.on('data', chunk => { errText += chunk; });
    child.on('error', err => { endInput(); adds.forEach(a => a.settle(false)); done(false, err); });
    child.on('close', code => {
      endInput();
      // what was written but never entered the conversation: the caller runs it after the job
      for (const a of adds) a.settle(false);
      // a stopped (or broken) run: no result came for its last calls; their usage is written here, once
      if (unbilled.size) {
        const byModel = new Map();
        for (const { model: m, usage: u } of unbilled.values()) {
          const e = byModel.get(m) || { model: m || 'claude', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
          e.input += u.input_tokens || 0; e.output += u.output_tokens || 0; e.cacheRead += u.cache_read_input_tokens || 0; e.cacheWrite += u.cache_creation_input_tokens || 0;
          byModel.set(m, e);
        }
        recordEntries('worker', [...byModel.values()].filter(e => e.input || e.output || e.cacheRead || e.cacheWrite), {});
        unbilled.clear();
      }
      if (session && lastContext) noteSession(session, { context: lastContext });
      const finalText = texts.join('\n\n');
      // (resolved at the result already: nothing more to say)
      if (settled) return;
      if (signal?.aborted) return done(true, { text: T('Durduruldu.', 'Stopped.'), sessionId: session, stopped: true, context: lastContext });
      if (code !== 0 && !finalText) return done(false, new Error(T(`Claude Code hata verdi (${code}): ${errText.slice(-400)}`, `Claude Code failed (${code}): ${errText.slice(-400)}`)));
      done(true, { text: finalText, sessionId: session, context: lastContext });
    });
  });
}
