// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Silent mode (core/silent.js): the speaker Handry talks through, wrapped. While silent mode is on, what would be
// said aloud is written in a note on the screen instead (hands/overlay.js, shape "note", no target: under the
// notch) and nothing is heard. The sentences of one answer (one tag: say() and stream() come sentence by
// sentence) go into the same note, one after another; a new answer takes the old note's place. hush() takes the
// note away. Nothing was spoken, so speaking() stays false and recent() / lastSpokeAt() (Handry hearing itself)
// have nothing new to match. With silent mode off, everything goes to the real speaker as before; the switch is
// read each time, so the menu and "sessiz mod aç" work at once.
import * as overlay from '../hands/overlay.js';
import { silentOn } from '../core/silent.js';
import { plain, cut } from './speaker.js';

/** real: voice/speaker.js createSpeaker(). on / draw / clear / now: for tests. */
export function createSilentSpeaker(real, { on = silentOn, draw = overlay.draw, clear = overlay.clear, now = Date.now } = {}) {
  const listeners = new Set();
  let note = null;            // the note on screen: { id, tag, text, until }
  let pending = Promise.resolve();
  let seq = 0;
  let writing = 0;            // notes asked for and not written yet
  const emit = ev => { for (const fn of listeners) try { fn(ev); } catch {} };

  // one write after another, so two sentences in a row don't race for the same note
  const queue = job => { pending = pending.then(job).catch(() => {}); return pending; };

  function show(text, tag) {
    const piece = plain(text);
    if (!piece) return;
    const id = `q${++seq}`;
    emit({ type: 'audio', id, tag, at: now() }); // the answer can be seen from now (latency, as for the voice)
    writing++;
    queue(async () => {
      writing--;
      const same = note && tag != null && note.tag === tag && now() < note.until;
      const words = same ? `${note.text} ${piece}` : piece;
      const old = note?.id;
      const newId = await draw({ shape: 'note', text: words, ...(old ? { replace: old } : {}) });
      note = { id: newId, tag, text: words, until: now() + overlay.secondsOf('note', undefined, words) * 1000 };
    });
  }

  // the note goes (after any write still on its way)
  const takeAway = () => queue(() => { if (note) { const id = note.id; note = null; clear(id); } });

  return {
    engineName: () => (on() ? 'silent' : real.engineName()),
    warm() { if (!on()) real.warm(); },
    say(text, opts = {}) {
      if (!on()) return real.say(text, opts);
      show(text, opts.tag);
    },
    stream(opts = {}) {
      if (!on()) return real.stream(opts);
      let buffer = '';
      let open = true;
      return {
        push(delta) {
          if (!open) return;
          buffer += delta;
          const { pieces, rest } = cut(buffer);
          buffer = rest;
          for (const p of pieces) show(p, opts.tag);
        },
        end() {
          if (!open) return;
          open = false;
          for (const p of cut(buffer, { final: true }).pieces) show(p, opts.tag);
          buffer = '';
        },
        cancel() { open = false; buffer = ''; }
      };
    },
    /** Stops: the note goes (and the voice, if it was still finishing a sentence from before silent mode). */
    hush() {
      const was = Boolean(note && now() < note.until) || writing > 0;
      if (note || writing) takeAway();
      return real.hush() || was;
    },
    speaking: () => real.speaking(),
    recent: ms => real.recent(ms),
    lastSpokeAt: () => real.lastSpokeAt(),
    on(fn) { listeners.add(fn); const off = real.on?.(fn); return () => { listeners.delete(fn); off?.(); }; },
    close() { if (note || writing) takeAway(); real.close?.(); },
    /** Tests: resolves when the notes asked for so far are written. */
    settled: () => pending
  };
}
