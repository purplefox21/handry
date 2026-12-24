// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Brain registry: which LLMs can drive Handry, and whether each is usable now.
import * as claudeCode from './claude-code.js';
import * as anthropic from './anthropic.js';
import * as codex from './codex.js';
import * as agy from './agy.js';
import { makeBrain } from './openai-compatible.js';
import { T } from '../core/i18n.js';

// A module's label is a function (the language can change while the server runs); brain.label reads it.
const named = mod => ({ id: mod.id, get label() { return mod.label(); }, available: mod.available, run: mod.run });

const BRAINS = [
  named(claudeCode),
  named(codex),
  named(agy),
  named(anthropic),
  makeBrain('openai', () => T('OpenAI uyumlu API', 'OpenAI-compatible API')),
  makeBrain('ollama', () => T('Ollama (yerel model)', 'Ollama (local model)'))
];

// Tests that drive a whole server: JEVIS_TEST_BRAIN={"ms":…,"steps":["browser_read"],"answer":"…"} stands in for every brain
// (the steps are only reported, no tool runs).
function testBrain() {
  const plan = JSON.parse(process.env.JEVIS_TEST_BRAIN);
  return {
    id: 'claude-code', label: 'Test',
    available: async () => ({ ok: true }),
    run: ({ onEvent, signal }) => new Promise(resolve => {
      const timers = (plan.steps || []).map((name, i) => setTimeout(() => { onEvent({ type: 'tool', name, args: {} }); onEvent({ type: 'tool_result', name, text: 'ok' }); }, (i + 1) * 100));
      const end = setTimeout(() => resolve({ text: plan.answer || 'Tamam.', sessionId: 'test-session' }), plan.ms || 300);
      signal?.addEventListener('abort', () => { timers.forEach(clearTimeout); clearTimeout(end); resolve({ text: T('Durduruldu.', 'Stopped.'), stopped: true }); }, { once: true });
    })
  };
}

export function getBrain(id) {
  if (process.env.JEVIS_TEST_BRAIN) return testBrain();
  const brain = BRAINS.find(b => b.id === id);
  if (!brain) throw new Error(T(`Bilinmeyen beyin: ${id}`, `Unknown brain: ${id}`));
  return brain;
}

/** The AIs a person signs in to with their own plan, in the order Handry tries them (the setup page's three cards). */
export const PLAN_BRAINS = ['claude-code', 'codex', 'google'];

/** Another AI that is installed and signed in, when the chosen one isn't; null when there is none. */
export async function otherUsableBrain(id) {
  if (process.env.JEVIS_TEST_BRAIN) return null;
  for (const other of PLAN_BRAINS.filter(x => x !== id)) {
    const brain = BRAINS.find(b => b.id === other);
    const state = await brain.available().catch(() => ({ ok: false }));
    if (state.ok) return brain;
  }
  return null;
}

export async function listBrains() {
  return Promise.all(BRAINS.map(async b => {
    const state = await b.available().catch(err => ({ ok: false, reason: err.message }));
    return { id: b.id, label: b.label, available: state.ok, reason: state.reason || '' };
  }));
}
