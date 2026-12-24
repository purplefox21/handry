// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// First launch for someone without Claude: simple commands aren't blocked, a bigger task says what to do, the
// card's steps work with a fake `claude` (nothing is downloaded, signed in or opened), and the guide page renders
// in both languages, and the worker's `claude` arguments (thinking off for ordinary jobs, no mid-run reminders). Everything runs in a child with a throwaway home folder and Handry folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-setup-'));
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` (${extra})` : ''}`); };

function inChild(code, { lang = 'tr', env = {} } = {}) {
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT, encoding: 'utf-8', timeout: 60000,
    env: { PATH: '/usr/bin:/bin', HOME: home, JEVIS_HOME: path.join(home, '.jevis'), JEVIS_LANG: lang, JEVIS_JEV: 'off', JEVIS_SETUP_DRY: '1', JEVIS_CODEX_BIN: '', JEVIS_AGY_BIN: '', ...env }
  });
  try { return JSON.parse(out.stdout.trim().split('\n').pop()); } catch { return { failed: (out.stderr || out.stdout).slice(-400) }; }
}
const STATE = `const { setupState } = await import('./core/setup.js'); console.log(JSON.stringify(await setupState()));`;

let s = inChild(STATE);
const ai = (state, id) => state.ais?.find(a => a.id === id) || {};
check('nothing connected: three AIs offered, none ready', s.ais?.map(a => a.name).join() === 'Claude,ChatGPT,Gemini' && s.ais.every(a => !a.installed && !a.ready) && s.ready === false, s.failed || '');
check('Chrome is checked', typeof s.chrome === 'boolean');

const run = inChild(`const { runCommand } = await import('./core/runner.js');
const out = await runCommand({ text: 'şu formu baştan sona doldur ve kaydet', source: 'test', fast: false, onEvent: () => {} });
console.log(JSON.stringify({ text: out.text, noBrain: out.noBrain }));`);
check('a bigger task without Claude says what to do', run.noBrain === true && /Claude, ChatGPT ya da Gemini.*Kurulum/.test(run.text || ''), run.failed || '');
const runEn = inChild(`const { runCommand } = await import('./core/runner.js');
const out = await runCommand({ text: 'fill in this whole form and save it', source: 'test', fast: false, onEvent: () => {} });
console.log(JSON.stringify({ text: out.text }));`, { lang: 'en' });
check('in English too', /Claude, ChatGPT or Gemini.*Setup/.test(runEn.text || ''), runEn.failed || '');

// A fake claude in ~/.local/bin, where the installer puts the real one
const bin = path.join(home, '.local', 'bin');
fs.mkdirSync(bin, { recursive: true });
const flag = path.join(home, 'signed-in');
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nif [ -f ${JSON.stringify(flag)} ]; then echo '{"loggedIn":true}'; else echo '{"loggedIn":false}'; fi\n`, { mode: 0o755 });

s = inChild(STATE);
check('Claude found where its installer puts it', ai(s, 'claude-code').installed === true, s.failed || '');
check('not signed in yet', ai(s, 'claude-code').ready === false && s.ready === false);
const out1 = inChild(`const { available, signedOut } = await import('./brain/claude-code.js'); const before = signedOut(); const a = await available();
const talker = (await import('./core/talker.js')).createTalker(); const pilot = (await import('./core/pilot.js')).createPilot();
console.log(JSON.stringify({ before, a, after: signedOut(), talker: talker.available(), pilot: pilot.available() }));`, { env: { JEVIS_PILOT: 'on', JEVIS_TALKER: 'on' } });
check('installed but signed out: no job, talker or pilot turn is sent to it', out1.before === false && out1.a?.ok === false && out1.after === true && out1.talker?.ok === false && out1.pilot?.ok === false, out1.failed || JSON.stringify(out1));

for (const [id, command, args] of [['claude-code', 'claude', 'auth login'], ['codex', 'codex', 'login'], ['google', 'agy', 'login']]) {
  if (id !== 'claude-code') fs.writeFileSync(path.join(bin, command), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const login = inChild(`const { loginAI } = await import('./core/setup.js'); console.log(JSON.stringify(loginAI('${id}')));`);
  const script = login.file ? fs.readFileSync(login.file, 'utf-8') : '';
  check(`${id}: signing in is a window that runs its own login, tells how it went and brings Handry back`, login.opened === true && script.includes(`${command}' ${args}; then`) && /else/.test(script) && script.includes('open -b studio.purpfox.foxie')
    && spawnSync('/bin/zsh', ['-n', login.file]).status === 0 && (fs.statSync(login.file).mode & 0o111) !== 0, login.failed || '');
}
for (const f of ['codex', 'agy']) fs.rmSync(path.join(bin, f));

fs.writeFileSync(flag, '');
s = inChild(STATE);
check('signed in: the card sees it', ai(s, 'claude-code').ready === true && s.ready === true);

// ChatGPT: `codex login status` ends with 0 / 1 (codex-cli 0.178)
const codexFlag = path.join(home, 'codex-in'), codexBin = path.join(home, 'codex'), codexSeen = path.join(home, 'codex-args.json');
fs.writeFileSync(codexBin, `#!${process.execPath}
const fs = require('node:fs'), a = process.argv.slice(2);
if (a[0] === 'login') { const ok = fs.existsSync(${JSON.stringify(codexFlag)}); console.log(ok ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(ok ? 0 : 1); }
fs.writeFileSync(${JSON.stringify(codexSeen)}, JSON.stringify(a));
const say = o => console.log(JSON.stringify(o));
say({ type: 'thread.started', thread_id: 't1' });
if (process.env.FAKE_CODEX === 'limit') { say({ type: 'turn.failed', error: { message: "You've hit your usage limit" } }); process.exit(1); }
say({ type: 'item.started', item: { id: '1', type: 'mcp_tool_call', server: 'handry', tool: 'desktop_apps', arguments: {} } });
say({ type: 'item.completed', item: { id: '1', type: 'mcp_tool_call', server: 'handry', tool: 'desktop_apps', result: 'Finder', status: 'completed' } });
say({ type: 'item.completed', item: { id: '2', type: 'agent_message', text: 'Finder açık.' } });
say({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3 } });
`, { mode: 0o755 });
const withCodex = { env: { JEVIS_CODEX_BIN: codexBin } };
s = inChild(STATE, withCodex);
check('ChatGPT installed, not signed in', ai(s, 'codex').installed === true && ai(s, 'codex').ready === false, s.failed || '');
fs.writeFileSync(codexFlag, '');
s = inChild(STATE, withCodex);
check('ChatGPT signed in', ai(s, 'codex').ready === true);

const CODEX_RUN = opts => `const { run } = await import('./brain/codex.js'); const ev = []; let out, error = '';
try { out = await run({ text: '-x hangi uygulamalar açık', onEvent: e => ev.push(e), ...${JSON.stringify(opts)} }); } catch (err) { error = err.message; } console.log(JSON.stringify({ out, ev, error }));`;
let cx = inChild(CODEX_RUN({}), withCodex);
let args = JSON.parse(fs.readFileSync(codexSeen, 'utf-8'));
const over = args.filter((_, i) => args[i - 1] === '-c');
check('ChatGPT does a task: tool call, answer, session', cx.out?.text === 'Finder açık.' && cx.out?.sessionId === 't1' && cx.ev?.some(e => e.type === 'tool' && e.name === 'desktop_apps') && cx.ev?.some(e => e.type === 'tool_result' && e.text === 'Finder'), cx.failed || cx.error);
check('only Handry\'s tools: no shell, no web search, read-only, not the user\'s own Codex settings', args.includes('--ignore-user-config') && args[args.indexOf('--disable') + 1] === 'shell_tool' && over.includes('web_search="disabled"') && over.includes('sandbox_mode="read-only"')
  && over.some(o => o.startsWith('mcp_servers.handry.command=')) && over.some(o => /^mcp_servers\.handry\.env=\{.*JEVIS_TOOLSET=/.test(o)) && over.some(o => o.startsWith('developer_instructions=')));
check('the task is an argument, never an option', args.at(-2) === '--' && args.at(-1).startsWith('-x'));
cx = inChild(CODEX_RUN({ sessionId: 't1' }), withCodex);
args = JSON.parse(fs.readFileSync(codexSeen, 'utf-8'));
check('the next task goes on in the same session', args[1] === 'resume' && args.slice(-3)[0] === '--' && args.at(-2) === 't1', cx.failed || cx.error);
cx = inChild(CODEX_RUN({}), { env: { JEVIS_CODEX_BIN: codexBin, FAKE_CODEX: 'limit' } });
check('the plan\'s limit is said in plain words', /limiti doldu/.test(cx.error || ''), cx.failed || cx.error);

// Claude signed out, ChatGPT signed in: ChatGPT does it, and says so
fs.rmSync(flag);
const other = inChild(`const { runCommand } = await import('./core/runner.js'); const ev = [];
const out = await runCommand({ text: 'şu formu baştan sona doldur ve kaydet', source: 'test', fast: false, learn: async () => ({}), sense: null, onEvent: e => ev.push(e) });
console.log(JSON.stringify({ text: out.text, brain: out.brain, said: ev.filter(e => e.type === 'status').map(e => e.text) }));`, withCodex);
check('the chosen AI isn\'t connected: the connected one takes the job', other.brain === 'codex' && other.text === 'Finder açık.' && other.said?.some(t => /bağlı değil.*ChatGPT/.test(t)), other.failed || JSON.stringify(other).slice(0, 300));
fs.writeFileSync(flag, '');

const USE = id => `const { setupRequest } = await import('./core/setup.js'); const r = setupRequest('use', { id: ${JSON.stringify(id)} }); const { config } = await import('./core/config.js'); console.log(JSON.stringify({ r, now: config().brain.default, tools: config().brain.toolset }));`;
fs.writeFileSync(path.join(home, '.jevis', 'config.json'), JSON.stringify({ language: 'tr', brain: { toolset: 'all' } }));
let used = inChild(USE('codex'));
const kept = JSON.parse(fs.readFileSync(path.join(home, '.jevis', 'config.json'), 'utf-8'));
check('"Use this one" is kept, the other settings stay', used.now === 'codex' && kept.language === 'tr' && kept.brain.toolset === 'all', used.failed || JSON.stringify(used));
used = inChild(USE('nope'));
check('an unknown AI is refused', used.r?.status === 400 && used.now === 'codex');
fs.writeFileSync(path.join(home, '.jevis', 'config.json'), '{ broken');
used = inChild(USE('google'));
check('a settings file that can\'t be read is left alone', used.r?.status === 500 && fs.readFileSync(path.join(home, '.jevis', 'config.json'), 'utf-8') === '{ broken');
fs.rmSync(path.join(home, '.jevis', 'config.json'));

for (const [id, url] of [['claude-code', 'https://claude.ai/install.sh'], ['codex', 'https://chatgpt.com/codex/install.sh'], ['google', 'https://antigravity.google/cli/install.sh']]) {
  const inst = inChild(`const { installAI } = await import('./core/setup.js'); console.log(JSON.stringify(installAI('${id}')));`, { env: { HOME: path.join(home, 'nobody'), PATH: '/usr/bin:/bin' } });
  // (a Mac where it is already installed outside the home folder installs nothing)
  check(`${id}: the installer is the company's own, over https`, inst.script ? inst.script.includes(`curl -fsSL ${url} |`) : inst.installing === false, inst.failed || (inst.script ? '' : 'already on this Mac'));
}

inChild(`const { dismissSetup } = await import('./core/setup.js'); console.log(JSON.stringify(dismissSetup()));`);
s = inChild(STATE);
check('"Skip for now" is remembered', s.dismissed === true);

for (const [lang, title, must] of [['tr', 'Rehber', ['Kurulum', 'Sorun giderme', 'Kaydı Sıfırla', 'Acil durdurma']], ['en', 'Guide', ['Install', 'Troubleshooting', 'Reset Entry', 'Emergency stop']]]) {
  const page = inChild(`const { guidePage } = await import('./core/guide.js'); console.log(JSON.stringify({ html: guidePage() }));`, { lang });
  const html = page.html || '';
  check(`the ${lang} guide renders`, html.includes(`· ${title}</title>`) && must.every(w => html.includes(w)) && !/\*\*|^#{1,3} /m.test(html.replace(/<style>[\s\S]*<\/style>/, '')), page.failed || '');
  check(`the ${lang} guide has tables, code and a contents list`, /<table>/.test(html) && /<pre>/.test(html) && /<nav><a href="#/.test(html));
}
// Connecting to Claude: what people paste has to be valid (package-e2e checks that these paths exist in the app).
const MCP_NODE = '/Applications/Handry.app/Contents/Helpers/node';
const MCP_SERVER = '/Applications/Handry.app/Contents/Resources/handry/mcp/server.js';
for (const [file, anchor] of [['REHBER.md', '#claude-ile-kullanma-mcp'], ['GUIDE.md', '#use-it-from-claude-mcp']]) {
  const md = fs.readFileSync(path.join(ROOT, 'docs', file), 'utf-8');
  const heading = md.split('\n').find(l => /^## .*\(MCP\)$/.test(l)) || '';
  const pasted = (() => { try { return JSON.parse(md.match(/```json\n([\s\S]*?)```/)?.[1]); } catch { return null; } })();
  check(`${file}: the text to paste for the Claude app is valid`, pasted?.mcpServers?.handry?.command === MCP_NODE && pasted.mcpServers.handry.args?.[0] === MCP_SERVER);
  check(`${file}: the Claude Code command uses the same paths`, md.includes(`claude mcp add --scope user handry -- ${MCP_NODE} ${MCP_SERVER}`));
  const section = inChild(`const { markdownToHtml } = await import('./core/guide.js'); console.log(JSON.stringify(markdownToHtml(${JSON.stringify(heading)})));`);
  check(`${file}: the link to the section works in the app`, md.includes(`(${anchor})`) && section.html?.includes(`id="${anchor.slice(1)}"`), heading);
}

const guide = inChild(`const { markdownToHtml } = await import('./core/guide.js'); console.log(JSON.stringify(markdownToHtml('a <b> \`x\`\\n\\n[y](javascript:alert(1))')));`);
check('the guide page shows text as text', guide.html?.includes('&lt;b&gt;') && !guide.html?.includes('href="javascript'));

// The worker's own `claude` run (brain/claude-code.js): thinking off for effort "low" on the "Hızlı" model, on for
// "high" and for the "Güçlü" model; never the "user hasn't heard from you" reminders. A fake claude writes down
// its arguments and answers with a result line (no model).
const seen = path.join(home, 'claude-args.json');
fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), reminder: process.env.CLAUDE_CODE_SILENT_TURN_REMINDER ?? null }));
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }));
console.log(JSON.stringify({ type: 'result', result: 'tamam', session_id: 's1', usage: { input_tokens: 1, output_tokens: 1 } }));
`, { mode: 0o755 });
const workerRun = opts => {
  fs.rmSync(seen, { force: true });
  const out = inChild(`const { run } = await import('./brain/claude-code.js'); const r = await run({ text: 'x', onEvent: () => {}, ...${JSON.stringify(opts)} }); console.log(JSON.stringify(r));`);
  let got = {}; try { got = JSON.parse(fs.readFileSync(seen, 'utf-8')); } catch {}
  const at = (got.args || []).indexOf('--settings');
  return { ...got, text: out.text, failed: out.failed, thinkingOff: at >= 0 && JSON.parse(got.args[at + 1]).alwaysThinkingEnabled === false, effort: got.args?.[got.args.indexOf('--effort') + 1] };
};
const low = workerRun({});
check('worker, effort low (default), Hızlı model: thinking off', low.text === 'tamam' && low.effort === 'low' && low.thinkingOff, low.failed || (low.thinkingOff ? '' : JSON.stringify(low.args?.slice(-6))));
check('worker: no "user hasn\'t heard from you" reminders', low.reminder === '0');
const high = workerRun({ effort: 'high' });
check('worker, effort high: thinking stays on', high.effort === 'high' && !high.thinkingOff && high.reminder === '0', high.failed || '');
const strong = workerRun({ model: 'claude-opus-5-5', effort: 'low' });
check('worker, Güçlü model: thinking stays on', strong.args?.includes('claude-opus-5-5') && !strong.thinkingOff, strong.failed || '');
const resumed = workerRun({ sessionId: 's0' });
check('worker, resumed session: thinking off and --resume both passed', resumed.thinkingOff && resumed.args?.includes('--resume'), resumed.failed || '');

fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
