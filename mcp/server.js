#!/usr/bin/env node
// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry MCP server (stdio). Any MCP client — Claude Code, Codex, Gemini CLI —
// gets the same hands. stdout belongs to the protocol: never print to it.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { TOOLS, INSTRUCTIONS, backgroundNote, MORE_TOOLS, callTool, moreTools } from '../core/tools.js';
import { lookAfterActions } from '../hands/desktop.js';
import { jevOff } from '../core/jev.js';
import * as brake from '../core/brake.js';
import { servesModel } from '../guard/direct.js';
import { eyeOff } from '../core/eye.js';
import { MCP_NAME, HANDLE } from '../core/brand.js';

// One Claude session = one run in the action log (the teach tool learns from it),
// unless Handry started this server for one of its own runs.
process.env.JEVIS_RUN_ID ||= `mcp-${Date.now().toString(36)}`;

// Desktop actions answer with what changed in the window (hands/desktop.js › after): no look after each step.
lookAfterActions(true);

// The brake (core/brake.js): this process is a model's hands, so a model that repeats an action that changes nothing is
// told, refused and in the end stopped. Not in the app's own process (its fast path, loops and triggers are the user's
// own commands). Config `brake`; JEVIS_BRAKE=off.
brake.enable();

// What is asked for here comes from a model: a sentence it gives handry_do ("enter'a bas") is not the user's own (guard/direct.js).
servesModel();

// Handry's own worker (brain/common.js › mcpServer) sets JEVIS_TOOLSET: "basic" lists the everyday tools and
// more_tools, which switches the other groups on for this session. The worker's brain prompt already carries the
// instructions (brain/common.js › brainPrompt), so they aren't sent a second time. Sessions that use Handry from
// outside (no JEVIS_TOOLSET) get every tool and the instructions.
// "pilot" (core/pilot.js, the single mind that talks and acts): the basic list plus a few tools it reaches for
// often (PILOT_TOOLS), and more_tools the same way.
const TOOLSET = process.env.JEVIS_TOOLSET || '';
const pilot = TOOLSET === 'pilot';
const basic = TOOLSET === 'basic' || pilot;
// (S16-C: the watcher's three tools, so "izle, olunca yap" is one call away)
const PILOT_TOOLS = new Set(['memory_save', `${MCP_NAME}_do`, 'spotify_play', 'schedule_task', 'open_in_browser', 'settings_open', 'desktop_apps', 'watch_start', 'watch_stop', 'watch_list']);
const opened = new Set(); // groups more_tools switched on

// Texts may be functions, so they come in the language Handry speaks when they are asked for.
const now = text => (typeof text === 'function' ? text() : text);
const listed = ({ name, description, inputSchema }) => ({ name, description: now(description), inputSchema });

const server = new Server(
  { name: MCP_NAME, version: '0.3.0', title: `${MCP_NAME} · by ${HANDLE}` },
  { capabilities: { tools: basic ? { listChanged: true } : {} }, ...(TOOLSET ? {} : { instructions: now(INSTRUCTIONS) + backgroundNote() }) }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  // jev_ask asks Jev directly: without Jev it is not offered. desktop_look (S18, in the basic set, so in the pilot's
  // too) is not offered with the eye turned off (JEVIS_EYE=off, eye.enabled false).
  tools: [
    ...TOOLS.filter(t => !(t.name === 'jev_ask' && jevOff()) && !(t.name === 'desktop_look' && eyeOff()) && (!basic || t.group === 'basic' || (pilot && PILOT_TOOLS.has(t.name)) || opened.has(t.group))).map(listed),
    ...(basic ? [listed(MORE_TOOLS)] : [])
  ]
}));

server.setRequestHandler(CallToolRequestSchema, async request => {
  const { name, arguments: args = {} } = request.params;
  // every tool stays callable by name, listed or not
  if (name !== MORE_TOOLS.name) return callTool(name, args);
  const before = opened.size;
  const { meta, ...result } = await moreTools(args, opened);
  if (opened.size !== before) await server.sendToolListChanged().catch(() => {});
  return result;
});

await server.connect(new StdioServerTransport());
