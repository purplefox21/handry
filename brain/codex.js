// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Brain: OpenAI Codex CLI (the user's own ChatGPT plan) in exec mode, with Handry as its MCP server.
// The options below were checked against codex-cli 0.178 with --strict-config (2026-12-22); a real turn hasn't
// run yet: that needs someone signed in with ChatGPT.
//   - the user's own ~/.codex/config.toml is left out of the run (--ignore-user-config; the sign-in still counts),
//     so their other MCP servers and hooks don't start with every task;
//   - Codex's own shell and web search are off, the sandbox is read-only: only Handry's tools act, and those ask
//     the user themselves when something is risky (so they are pre-approved for Codex: exec has nobody to ask).
import { spawn, execFile } from 'node:child_process';
import { homeDir } from '../core/config.js';
import { brainPrompt, findBinary, mcpServer, shortName } from './common.js';
import { MCP_NAME } from '../core/brand.js';
import { T } from '../core/i18n.js';
import { recordUsage } from '../core/usage.js';

export const id = 'codex';
export const label = () => T('ChatGPT (Codex)', 'ChatGPT (Codex)');

// JEVIS_CODEX_BIN: a stand-in codex for the tests ('' = not installed).
const binary = () => (process.env.JEVIS_CODEX_BIN !== undefined ? process.env.JEVIS_CODEX_BIN || null : findBinary('codex'));
const LOGIN_TTL = 60_000;
let detected = null; // { at, bin, value }
export function resetDetect() { detected = null; }

/** { installed, loggedIn }: `codex login status` ends with 0 when signed in, 1 when not. Kept for a minute. */
export async function detect({ fresh = false } = {}) {
  const bin = binary();
  if (!bin) return { installed: false, loggedIn: false };
  if (!fresh && detected && detected.bin === bin && Date.now() - detected.at < LOGIN_TTL) return detected.value;
  const loggedIn = await new Promise(resolve => {
    execFile(bin, ['login', 'status'], { timeout: 10_000 }, (err, stdout, stderr) => resolve(!err && !/not logged in/i.test(`${stdout}${stderr}`)));
  });
  const value = { installed: true, loggedIn };
  detected = { at: Date.now(), bin, value };
  return value;
}

export async function available() {
  const d = await detect();
  if (!d.installed) return { ok: false, reason: T('kurulu değil', 'not installed') };
  if (!d.loggedIn) return { ok: false, reason: T('giriş yapılmamış', 'not signed in') };
  return { ok: true };
}

const toml = s => JSON.stringify(s); // a JSON string is a valid TOML basic string

/** The `codex` arguments of one run (exported for the test). */
export function runArgs({ text, sessionId }) {
  const server = mcpServer();
  const own = `mcp_servers.${MCP_NAME}`;
  const env = Object.entries(server.env).map(([k, v]) => `${k}=${toml(String(v))}`).join(', ');
  const overrides = [
    `${own}.command=${toml(server.command)}`,
    `${own}.args=[${server.args.map(toml).join(', ')}]`,
    `${own}.env={${env}}`,
    `${own}.default_tools_approval_mode="approve"`,
    `${own}.startup_timeout_sec=30`,
    `${own}.tool_timeout_sec=900`, // a tool may wait for the user's answer
    'web_search="disabled"',
    'sandbox_mode="read-only"',
    `developer_instructions=${toml(brainPrompt())}`
  ].flatMap(v => ['-c', v]);
  const common = ['--json', '--skip-git-repo-check', '--ignore-user-config', '--disable', 'shell_tool', ...overrides];
  return sessionId ? ['exec', 'resume', ...common, '--', sessionId, text] : ['exec', ...common, '--', text];
}

/** A readable text for the CLI's error (sign-in, the plan's limit). */
export function errorText(message) {
  const m = String(message || '').trim();
  if (/not logged in|log ?in again|sign in|unauthorized|\b401\b|token.*expired/i.test(m)) return T('ChatGPT oturumu yok ya da süresi doldu. Kurulum sayfasından ChatGPT\'ye yeniden giriş yap.', "ChatGPT isn't signed in (or the sign-in expired). Sign in to ChatGPT again on the Setup page.");
  if (/usage limit|rate limit|quota|\b429\b/i.test(m)) return T("ChatGPT planının Codex limiti doldu. Yenilenene kadar Ayarlar'dan başka bir yapay zekâ seç.", "Your ChatGPT plan's Codex limit is used up. Until it resets, pick another AI in Settings.");
  return T(`ChatGPT (Codex) hata verdi: ${m.slice(-400)}`, `ChatGPT (Codex) failed: ${m.slice(-400)}`);
}

export function run({ text, sessionId, onEvent, signal }) {
  const args = runArgs({ text, sessionId });
  return new Promise((resolve, reject) => {
    const child = spawn(binary(), args, { cwd: homeDir('brain'), stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '';
    let finalText = '';
    let thread = sessionId || null;
    let errText = '';
    let failure = '';
    signal?.addEventListener('abort', () => child.kill('SIGTERM'), { once: true });

    child.stdout.on('data', chunk => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'thread.started') thread = ev.thread_id;
        // tokens of this turn (core/usage.js); input_tokens includes the cached ones
        if (ev.type === 'turn.completed' && ev.usage) {
          const cached = ev.usage.cached_input_tokens || 0;
          recordUsage({ who: 'worker', model: 'codex', input: Math.max(0, (ev.usage.input_tokens || 0) - cached), output: ev.usage.output_tokens, cacheRead: cached });
        }
        const item = ev.item || {};
        if (ev.type === 'item.started' && item.type === 'mcp_tool_call') {
          onEvent({ type: 'tool', name: shortName(item.tool || item.name || T('araç', 'tool')), args: item.arguments || {} });
        }
        if (ev.type === 'item.completed') {
          if (item.type === 'agent_message' && item.text) {
            onEvent({ type: 'text', text: item.text });
            finalText = item.text;
          } else if (item.type === 'mcp_tool_call') {
            const out = typeof item.result === 'string' ? item.result : JSON.stringify(item.result ?? item.error ?? '');
            onEvent({ type: 'tool_result', name: shortName(item.tool || item.name || T('araç', 'tool')), text: out.slice(0, 2000), isError: item.status === 'failed' });
          }
        }
        if (ev.type === 'error' || ev.type === 'turn.failed') failure = ev.message || ev.error?.message || failure;
      }
    });
    child.stderr.on('data', chunk => { errText += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      if (signal?.aborted) return resolve({ text: T('Durduruldu.', 'Stopped.'), sessionId: thread, stopped: true });
      if (!finalText && (code !== 0 || failure)) {
        const why = failure || errText.trim().split('\n').filter(Boolean).pop() || `exit ${code}`;
        if (/not logged in|unauthorized|\b401\b/i.test(why)) resetDetect();
        return reject(new Error(errorText(why)));
      }
      resolve({ text: finalText, sessionId: thread });
    });
  });
}
