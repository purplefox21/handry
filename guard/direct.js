// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "The user asked for this key / this text themselves." Keys and text come from two kinds of callers: the user's own
// words that the fast path's rules read ("enter'a bas", "şunu yaz: …": core/router.js, an app profile's command in
// core/profiles.js, the CLI), and a model (the MCP tools of Claude Code, the worker, the one mind, the talker's
// ACT lines, the eye's KEY). Pressing Return or ⌘Return in a mail or chat app sends a message, so the model's
// keys are asked about first (hands/desktop.js › sendGuard); the user's own are not. The default is the safe
// one: nothing is "direct" unless a caller says so inside direct(fn). The scope follows the call (AsyncLocalStorage),
// so it holds through callTool → the tool → hands/desktop.js without changing the tool's inputs, and a model can't
// set it: only code that runs the user's own rule does.
import { AsyncLocalStorage } from 'node:async_hooks';

const scope = new AsyncLocalStorage();
let modelProcess = false;

/** This process serves a model (mcp/server.js): nothing in it is the user's own request, also not what handry_do's fast path reads. */
export const servesModel = () => { modelProcess = true; };

/** Runs fn as the user's own request (a rule that read their words). */
export const direct = fn => scope.run(true, fn);

/** Is the code running now inside direct()? */
export const isDirect = () => !modelProcess && scope.getStore() === true;
