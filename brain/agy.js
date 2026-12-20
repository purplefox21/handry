// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Brain: Google's Antigravity CLI (`agy`) in print mode, on the user's own Google AI plan (no API key).
// agy runs its own agent loop; Handry's tools come in through MCP. Measured on this Mac (agy 1.5.32,
// 2026-12-16):
//   - `-p … --output-format stream-json` streams NDJSON through a plain pipe: init › step_update… › result.
//   - The MCP server, the instructions and a tool guard live in a private workspace folder per run
//     (~/.jevis/brain-agy/run-…): `.agents/mcp_config.json` (env reaches the server), `AGENTS.md` (read as
//     always-on rules: our system prompt), `.agents/hooks.json` (a PreToolUse hook). No trust prompt.
//     A conversation resumes (`--conversation <id>`) from any folder, so the folder is removed after the run.
//   - agy's own tools (shell, files, web, browser, image, subagents…) can't be removed, only refused:
//     `--settings` (this run only, never saved) allows mcp(handry/…) and denies command / write_file /
//     read_url / execute_url; the hook refuses every tool call except Handry's MCP tools and reading
//     agy's own copy of their schemas (~/.gemini/antigravity-cli/mcp/handry/*.json).
//   - MCP tools are called through agy's `call_mcp_tool` { ServerName, ToolName, Arguments }; an image
//     result comes back as a file path in the text ("[Resource offloaded to file:///….png]").
//   - `result.usage` after a resume counts the whole conversation: this run's tokens are the sum of its
//     agent_response steps. SIGTERM ends a run cleanly (result status ERROR "interrupted", exit 1).
//   - Not signed in: `-p` prints a sign-in URL on stderr and waits 60 s; we stop it at once instead.
// Driving the unmodified CLI with its own loop and MCP tools is what Antigravity's terms allow; never use
// it as a bare model behind another agent loop (so there is no Antigravity "talker").
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME, config } from '../core/config.js';
import { brainPrompt, findBinary, mcpServer } from './common.js';
import { MCP_NAME } from '../core/brand.js';
import { T } from '../core/i18n.js';
import { recordUsage } from '../core/usage.js';

export const id = 'google';
export const label = () => T('Gemini (Antigravity)', 'Gemini (Antigravity)');

/** The fallback models when handry.config.json has none (`agy models` on 2026-12-16). */
export const DEFAULT_MODELS = { fast: 'gemini-4-hydrogen-low', strong: 'gemini-4-hydrogen-high' };
const DENY = ['command(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)'];
const LOGIN_TTL = 60_000;

// JEVIS_AGY_BIN: a stand-in agy for the tests ('' = not installed).
const binary = () => (process.env.JEVIS_AGY_BIN !== undefined ? process.env.JEVIS_AGY_BIN || null : findBinary('agy'));
const schemaDir = () => path.join(os.homedir(), '.gemini', 'antigravity-cli', 'mcp', MCP_NAME);

function execOut(bin, args, timeout = 15_000) {
  return new Promise(resolve => {
    execFile(bin, args, { timeout, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

let detected = null; // { at, bin, value }
export function resetDetect() { detected = null; }

/**
 * { installed, loggedIn, account?, version } for the brain list and a first-run screen. The sign-in state
 * is asked of `agy login --status` and kept for a minute. The account stays in memory (never written).
 */
export async function detect({ fresh = false } = {}) {
  const bin = binary();
  if (!bin) return { installed: false, loggedIn: false, version: '' };
  if (!fresh && detected && detected.bin === bin && Date.now() - detected.at < LOGIN_TTL) return detected.value;
  const [status, ver] = await Promise.all([execOut(bin, ['login', '--status']), execOut(bin, ['--version'])]);
  const said = `${status.stdout}\n${status.stderr}`;
  const loggedIn = status.code === 0 && /signed in as/i.test(said) && !/not signed in/i.test(said);
  const value = { installed: true, loggedIn, version: ver.stdout.trim().split('\n')[0] || '' };
  const account = loggedIn && said.match(/signed in as\s+(\S+)/i)?.[1];
  if (account) value.account = account;
  detected = { at: Date.now(), bin, value };
  return value;
}

export async function available() {
  const d = await detect();
  if (!d.installed) return { ok: false, reason: T('Antigravity kurulu değil: brew install --cask antigravity-cli', 'Antigravity is not installed: brew install --cask antigravity-cli') };
  if (!d.loggedIn) return { ok: false, reason: T("Antigravity'de giriş yapılmamış: Terminal'de agy login", "Antigravity is not signed in: run agy login in Terminal") };
  return { ok: true };
}

const settings = () => config().brain?.providers?.google || {};

/** The UI's Hızlı / Güçlü (Claude ids) → this provider's models; an agy model named in the config passes; anything else is fast. */
export function pickModel(model) {
  const models = { ...DEFAULT_MODELS, ...(settings().models || {}) };
  if (!model || model === 'fast') return models.fast;
  if (model === 'strong' || /opus/i.test(model)) return models.strong;
  if (Object.values(models).includes(model)) return model;
  return models.fast;
}

/** A readable text for the CLI's error (sign-in, quota, a lost conversation…). */
export function errorText(message) {
  const m = String(message || '').trim();
  if (/authenticat|not signed in|sign in|unauthenticated|login/i.test(m)) return T("Antigravity'de oturum yok ya da süresi doldu: Terminal'de agy login yazıp Google hesabınla gir.", "Antigravity isn't signed in (or the sign-in expired): run agy login in Terminal and sign in with your Google account.");
  if (/quota|usage limit|limit reached|resource.?exhausted|exhausted|out of credits|\b429\b/i.test(m)) return T('Google planının Antigravity kotası doldu. Ne zaman yenileneceğini Terminal\'de agy usage gösterir; o zamana kadar başka bir beyin seç.', "Your Google plan's Antigravity quota is used up. agy usage in Terminal shows when it resets; until then pick another brain.");
  if (/conversation .*not found/i.test(m)) return T('Önceki Gemini konuşması bulunamadı; yeni sohbet başlat.', 'The earlier Gemini conversation was not found; start a new chat.');
  if (/model/i.test(m) && /unknown|not found|invalid|unavailable|not available/i.test(m)) return T(`Antigravity bu modeli tanımıyor (${m}). Ayarlardaki modeli agy models listesinden seç.`, `Antigravity doesn't know this model (${m}). Pick one from agy models in the settings.`);
  return T(`Antigravity hata verdi: ${m.slice(-400)}`, `Antigravity failed: ${m.slice(-400)}`);
}

// The PreToolUse hook (run by agy with sh -c, input JSON on stdin, decision JSON on stdout). Errors in a
// workspace hook fail open, so the --settings deny rules stay as the second lock.
const GUARD = `// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Written by Handry for one Antigravity run: only Handry's MCP tools (and reading their schemas) may run.
import fs from 'node:fs';
import path from 'node:path';
const cfg = JSON.parse(fs.readFileSync(new URL('./guard.json', import.meta.url), 'utf8'));
let input = '';
process.stdin.on('data', c => { input += c; }).on('end', () => {
  let call = {};
  try { call = JSON.parse(input).toolCall || {}; } catch {}
  const name = String(call.name || ''), a = call.args || {};
  let ok = false;
  if (name === 'call_mcp_tool') ok = a.ServerName === cfg.server && (!cfg.tools || cfg.tools.includes(a.ToolName));
  else if (['read_file', 'view_file', 'list_dir'].includes(name)) {
    const p = path.resolve(String(a.Path || a.AbsolutePath || a.DirectoryPath || '/'));
    ok = p === cfg.schemaDir || p.startsWith(cfg.schemaDir + path.sep);
  }
  process.stdout.write(JSON.stringify(ok ? { decision: 'allow' } : { decision: 'deny', reason: cfg.reason }));
});
`;

const shellQuote = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
let runs = 0;

/** Writes one run's workspace; returns its folder. `tools`: only these Handry tools (default: all). */
export function prepareWorkspace({ tools } = {}) {
  const base = path.join(HOME, 'brain-agy');
  fs.mkdirSync(base, { recursive: true });
  // folders left by a crash
  for (const f of fs.readdirSync(base)) {
    const p = path.join(base, f);
    try { if (f.startsWith('run-') && Date.now() - fs.statSync(p).mtimeMs > 24 * 3600_000) fs.rmSync(p, { recursive: true, force: true }); } catch {}
  }
  const dir = path.join(base, `run-${process.pid}-${++runs}-${Date.now().toString(36)}`);
  const agents = path.join(dir, '.agents');
  fs.mkdirSync(agents, { recursive: true });
  // (an "enabledTools" list was tried and did not limit what agy loads: the guard and the permissions do)
  fs.writeFileSync(path.join(agents, 'mcp_config.json'), JSON.stringify({ mcpServers: { [MCP_NAME]: mcpServer() } }, null, 2));
  fs.writeFileSync(path.join(agents, 'guard.mjs'), GUARD);
  fs.writeFileSync(path.join(agents, 'guard.json'), JSON.stringify({
    server: MCP_NAME, tools: tools?.length ? tools : null, schemaDir: schemaDir(),
    reason: `Only ${MCP_NAME}'s MCP tools are allowed here (call_mcp_tool with ServerName "${MCP_NAME}").`
  }));
  fs.writeFileSync(path.join(agents, 'hooks.json'), JSON.stringify({
    'handry-guard': { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `${shellQuote(process.execPath)} ${shellQuote(path.join(agents, 'guard.mjs'))}`, timeout: 10 }] }] }
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), `${brainPrompt()}\n\nYour tools here: the MCP server "${MCP_NAME}" (call_mcp_tool with ServerName "${MCP_NAME}"). Antigravity's own shell, file, web, browser, image and subagent tools are switched off for you: don't try them, use ${MCP_NAME}'s tools.\n`);
  return dir;
}

/** The --settings JSON for one run (never saved by agy). */
export function runSettings({ tools } = {}) {
  return {
    toolPermission: 'request-review',
    permissions: { allow: tools?.length ? tools.map(t => `mcp(${MCP_NAME}/${t})`) : [`mcp(${MCP_NAME}/*)`], deny: DENY }
  };
}

const OFFLOADED = /\[Resource offloaded to file:\/\/([^\]\s]+)\]/g;
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

/** A tool step's output: the text without agy's "offloaded" notes, and the first image. */
export function toolOutput(info = {}, state = 'DONE') {
  const raw = String(info.output ?? '') || String(info.error?.message ?? '');
  let image = null;
  for (const m of raw.matchAll(OFFLOADED)) {
    if (image) break;
    const file = decodeURIComponent(m[1]);
    const mimeType = MIME[path.extname(file).toLowerCase()];
    try { if (mimeType && fs.statSync(file).size < 8 * 1024 * 1024) image = { data: fs.readFileSync(file).toString('base64'), mimeType }; } catch {}
  }
  const text = raw.replace(OFFLOADED, '').trim();
  return { text, isError: state === 'ERROR' || Boolean(info.error), image };
}

/**
 * One turn. Options as the other brains; `tools` (optional) limits the run to these Handry tools.
 * Resolves { text, sessionId, stopped? }; rejects with a readable message when the CLI fails without text.
 */
export function run({ text, sessionId, onEvent = () => {}, signal, model, effort, tools }) {
  return runOnce({ text, sessionId, onEvent, signal, model, effort, tools }).catch(err => {
    // a conversation agy no longer has: start a new one (the error comes before any model call)
    if (sessionId && err.lostConversation && !signal?.aborted) return runOnce({ text, sessionId: null, onEvent, signal, model, effort, tools });
    throw err;
  });
}

function runOnce({ text, sessionId, onEvent, signal, model, effort, tools }) {
  const bin = binary();
  if (!bin) return Promise.reject(new Error(T('Antigravity kurulu değil: brew install --cask antigravity-cli', 'Antigravity is not installed: brew install --cask antigravity-cli')));
  const chosenModel = pickModel(model);
  const chosenEffort = settings().effort || '';
  const dir = prepareWorkspace({ tools });
  const args = [
    '-p', text,
    '--output-format', 'stream-json',
    '--model', chosenModel,
    '--print-timeout', '0',
    '--disable-slash-commands',
    '--settings', JSON.stringify(runSettings({ tools }))
  ];
  if (chosenEffort) args.push('--effort', chosenEffort);
  if (sessionId) args.push('--conversation', sessionId);
  void effort; // the UI's effort is Claude's; this provider's comes from its config

  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(bin, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let buffer = '', errText = '', session = sessionId || null, result = null, lastText = '', authFail = false;
    const texts = new Map(), toolSteps = new Map();
    const used = { input: 0, output: 0, cacheRead: 0, steps: 0 };

    const kill = () => { try { child.kill('SIGTERM'); } catch {} };
    signal?.addEventListener('abort', kill, { once: true });

    const step = s => {
      if (s.step_type === 'agent_response') {
        const acc = (texts.get(s.step_index) || '') + (s.text_delta || '');
        texts.set(s.step_index, acc);
        if (s.state === 'DONE') {
          if (acc.trim()) { onEvent({ type: 'text', text: acc.trim() }); lastText = acc.trim(); }
          if (s.usage) { used.input += s.usage.input_tokens || 0; used.output += s.usage.output_tokens || 0; used.cacheRead += s.usage.cache_read_tokens || 0; used.steps++; }
        }
        return;
      }
      if (s.step_type !== 'tool') return;
      const info = s.tool_info || {};
      const p = info.parameters || {};
      const handryCall = info.name === 'call_mcp_tool' && p.ServerName === MCP_NAME;
      const seen = toolSteps.get(s.step_index) || {};
      toolSteps.set(s.step_index, seen);
      if (handryCall && !seen.started) {
        seen.started = true;
        onEvent({ type: 'tool', name: String(p.ToolName || ''), args: p.Arguments || {} });
      }
      if ((s.state === 'DONE' || s.state === 'ERROR') && !seen.ended) {
        seen.ended = true;
        if (handryCall) onEvent({ type: 'tool_result', name: String(p.ToolName || ''), ...toolOutput(info, s.state) });
        else if (s.state === 'ERROR' && !String(p.Path || '').startsWith(schemaDir())) {
          onEvent({ type: 'status', text: T(`Antigravity'nin kendi aracı engellendi: ${info.name || s.tool_name}`, `Antigravity's own tool was blocked: ${info.name || s.tool_name}`) });
        }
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
        if (ev.conversation_id) session = ev.conversation_id;
        if (ev.event === 'init') onEvent({ type: 'status', text: T('Gemini başladı', 'Gemini started') });
        else if (ev.event === 'step_update' && ev.step_update) step(ev.step_update);
        else if (ev.event === 'result' && ev.result) { result = ev.result; if (result.conversation_id) session = result.conversation_id; }
      }
    });
    child.stderr.on('data', chunk => {
      errText += chunk;
      // not signed in: agy would wait 60 s for a browser sign-in nobody sees
      if (!authFail && /Authentication required/i.test(errText)) { authFail = true; resetDetect(); kill(); }
    });
    child.on('error', err => { fs.rmSync(dir, { recursive: true, force: true }); reject(err); });
    child.on('close', code => {
      fs.rmSync(dir, { recursive: true, force: true });
      // this run's tokens (after a resume result.usage counts the whole conversation)
      if (!used.steps && result?.usage && !sessionId) {
        used.input = result.usage.input_tokens || 0; used.output = result.usage.output_tokens || 0; used.cacheRead = result.usage.cache_read_tokens || 0;
      }
      if (used.input || used.output || used.cacheRead) recordUsage({ who: 'worker', model: chosenModel, input: used.input, output: used.output, cacheRead: used.cacheRead, ms: Date.now() - started });

      if (signal?.aborted) return resolve({ text: T('Durduruldu.', 'Stopped.'), sessionId: session, stopped: true });
      if (authFail) return reject(new Error(errorText('Authentication required')));
      const finalText = String(result?.response || '').trim() || lastText;
      if (result?.status === 'SUCCESS' || (finalText && code === 0)) {
        if (!finalText && result?.denied_actions?.length) {
          return resolve({ text: T('Antigravity izin verilmeyen bir aracı kullanmak istedi; engellendi ve iş yarım kaldı.', 'Antigravity wanted a tool it is not allowed to use; it was blocked and the task stopped.'), sessionId: session });
        }
        return resolve({ text: finalText, sessionId: session });
      }
      if (finalText) return resolve({ text: finalText, sessionId: session });
      const why = result?.error || errText.trim().split('\n').filter(Boolean).pop() || `exit ${code}`;
      const err = new Error(errorText(why));
      err.lostConversation = /conversation .*not found/i.test(why);
      reject(err);
    });
  });
}
