// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Brain: any OpenAI-compatible chat API with function calling — OpenAI,
// Ollama (http://127.0.0.1:11434/v1), LM Studio, OpenRouter… Configure base
// URL, key variable and model in handry.config.json › brain.providers.
import { TOOLS, callTool } from '../core/tools.js';
import { config } from '../core/config.js';
import { brainPrompt, resultText } from './common.js';
import { T } from '../core/i18n.js';
import { recordUsage } from '../core/usage.js';

const sessions = new Map();

function settings(providerId) {
  const p = config().brain.providers[providerId] || {};
  return { ...p, apiKey: p.apiKeyEnv ? process.env[p.apiKeyEnv] : '' };
}

/** label: a text, or a function giving it in the current language. */
export function makeBrain(providerId, labelOf) {
  const label = () => (typeof labelOf === 'function' ? labelOf() : labelOf);
  return {
    id: providerId,
    get label() { return label(); },
    async available() {
      const s = settings(providerId);
      if (!s.model) return { ok: false, reason: T(`handry.config.json › brain.providers.${providerId}.model boş`, `handry.config.json › brain.providers.${providerId}.model is empty`) };
      if (s.apiKeyEnv && !s.apiKey) return { ok: false, reason: T(`${s.apiKeyEnv} tanımlı değil`, `${s.apiKeyEnv} is not set`) };
      try {
        const res = await fetch(`${s.baseURL}/models`, { headers: s.apiKey ? { Authorization: `Bearer ${s.apiKey}` } : {}, signal: AbortSignal.timeout(1500) });
        return res.ok ? { ok: true } : { ok: false, reason: T(`${s.baseURL} cevap vermedi (${res.status})`, `${s.baseURL} did not answer (${res.status})`) };
      } catch {
        return { ok: false, reason: T(`${s.baseURL} adresine ulaşılamadı`, `Could not reach ${s.baseURL}`) };
      }
    },
    async run({ text, sessionId, onEvent, signal }) {
      const s = settings(providerId);
      const id = sessionId || `${providerId}-${Date.now()}`;
      const history = sessions.get(id) || [{ role: 'system', content: brainPrompt() }];
      history.push({ role: 'user', content: text });
      const tools = TOOLS.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
      let finalText = '';
      // tokens of this run, one usage line at the end (core/usage.js), when the API reports them
      const used = { who: 'worker', model: s.model, input: 0, output: 0, cacheRead: 0, started: Date.now() };
      const done = r => { if (used.input || used.output) recordUsage({ ...used, ms: Date.now() - used.started }); return r; };

      for (let step = 0; step < config().brain.maxSteps; step++) {
        if (signal?.aborted) return done({ text: T('Durduruldu.', 'Stopped.'), sessionId: id, stopped: true });
        const res = await fetch(`${s.baseURL}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(s.apiKey ? { Authorization: `Bearer ${s.apiKey}` } : {}) },
          body: JSON.stringify({ model: s.model, messages: history, tools, tool_choice: 'auto' }),
          signal
        });
        if (!res.ok) { const body = (await res.text()).slice(0, 300); throw new Error(T(`${label()} hata verdi (${res.status}): ${body}`, `${label()} failed (${res.status}): ${body}`)); }
        const data = await res.json();
        const u = data.usage || {};
        const cached = u.prompt_tokens_details?.cached_tokens || 0;
        used.input += Math.max(0, (u.prompt_tokens || 0) - cached); used.output += u.completion_tokens || 0; used.cacheRead += cached;
        const message = data.choices?.[0]?.message || {};
        history.push({ role: 'assistant', content: message.content ?? '', ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}) });
        if (message.content?.trim()) {
          onEvent({ type: 'text', text: message.content });
          finalText = message.content;
        }
        if (!message.tool_calls?.length) break;

        for (const call of message.tool_calls) {
          let args = {};
          try { args = JSON.parse(call.function.arguments || '{}'); } catch {}
          onEvent({ type: 'tool', name: call.function.name, args });
          const result = await callTool(call.function.name, args);
          const { text: out, image } = resultText(result.content);
          onEvent({ type: 'tool_result', name: call.function.name, text: out, isError: Boolean(result.isError), image });
          history.push({ role: 'tool', tool_call_id: call.id, content: image ? `${out}\n${T('[Ekran görüntüsü alındı; bu bağlantıda görüntü gönderilmiyor.]', '[Screenshot taken; images are not sent over this connection.]')}` : out });
        }
      }
      sessions.set(id, history);
      return done({ text: finalText, sessionId: id });
    }
  };
}
