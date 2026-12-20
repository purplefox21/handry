// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry's voice while it talks with the user: text comes in as the talker
// writes it and is spoken sentence by sentence, the first one as soon as it is
// complete. The voice is a small helper that stays loaded (voice/say-helper →
// bin/handry-say); without it, `say` per sentence (about half a second slower
// to start). hush() stops at once (the user spoke over Handry, "dur", ⌥Esc).
// While it speaks, ~/.jevis/speaking exists (the "Hey Handry" listener ignores
// Handry's own voice), and what was said in the last seconds is kept so that
// Handry hearing itself through the speakers is not taken for the user.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { ROOT, HOME, PACKAGED, homeDir } from '../core/config.js';
import { SPEAKING_FLAG, ttsVoice, stopSpeaking as stopSay } from './tts.js';

const HELPER = path.join(ROOT, 'bin', 'handry-say');
const SOURCE = path.join(ROOT, 'voice', 'say-helper', 'main.swift');

/** Builds bin/handry-say from its source on first use (the app build does it ahead). */
export function ensureSayHelper() {
  if (PACKAGED) return fs.existsSync(HELPER) ? HELPER : null;
  try {
    if (!fs.existsSync(HELPER) || fs.statSync(HELPER).mtimeMs < fs.statSync(SOURCE).mtimeMs) {
      fs.mkdirSync(path.dirname(HELPER), { recursive: true });
      execFileSync('swiftc', ['-O', '-o', HELPER, SOURCE], { stdio: 'pipe', timeout: 180000 });
    }
    return HELPER;
  } catch {
    return null;
  }
}

/** Markdown, code and links out; what is left reads well aloud. */
export function plain(text) {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_#>|~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Cuts streamed text into pieces worth speaking: whole sentences, or a long sentence at a comma so the
 * first words don't wait for its end. Returns { pieces, rest }.
 */
export function cut(buffer, { final = false } = {}) {
  const pieces = [];
  let rest = buffer;
  for (;;) {
    const end = rest.search(/[.!?…](?=\s|$)|\n/);
    if (end >= 0 && (end < rest.length - 1 || final || /\n$/.test(rest) || /[.!?…]$/.test(rest))) {
      // a sentence end at the very end of the buffer may be "3." of "3.5": wait for one more character
      if (end === rest.length - 1 && !final && rest[end] === '.' && /\d$/.test(rest.slice(0, end))) break;
      const piece = rest.slice(0, end + 1).trim();
      rest = rest.slice(end + 1);
      if (piece) pieces.push(piece);
      continue;
    }
    const comma = rest.slice(28).search(/[,;:](?=\s)/);
    if (rest.length >= 60 && comma >= 0) {
      const at = 28 + comma;
      pieces.push(rest.slice(0, at + 1).trim());
      rest = rest.slice(at + 1);
      continue;
    }
    break;
  }
  if (final && rest.trim()) { pieces.push(rest.trim()); rest = ''; }
  return { pieces, rest };
}

/** The warm helper; `say` when it can't be built. fileDir (tests): into files there, nothing is heard. */
export function helperEngine({ onStart, onDone, fileDir = null }) {
  let child = null;
  let failed = false;
  const start = () => {
    if (child || failed) return child;
    const bin = ensureSayHelper();
    if (!bin) { failed = true; return null; }
    child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    child.stdout.on('data', d => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        try {
          const ev = JSON.parse(line);
          if (ev.event === 'start') onStart(ev.id);
          else if (ev.event === 'done' || ev.event === 'stopped') onDone(ev.id);
        } catch {}
      }
    });
    child.stdin.on('error', () => {});
    child.on('exit', () => { child = null; });
    // the first sentences after a start take longer (the voice loads): two into a file, nothing heard
    const warm = path.join(homeDir('tmp'), 'voice-warm.aiff');
    for (const id of ['warm-1', 'warm-2']) child.stdin.write(`${JSON.stringify({ id, text: '.', voice: ttsVoice(), file: warm })}\n`);
    return child;
  };
  let sayChild = null;
  return {
    name: () => (failed ? 'say' : 'handry-say'),
    warm: () => { start(); },
    speak(id, text) {
      const c = start();
      if (c) return c.stdin.write(`${JSON.stringify({ id, text, voice: ttsVoice(), ...(fileDir ? { file: path.join(fileDir, `${id}.aiff`) } : {}) })}\n`);
      if (fileDir) { onStart(id); onDone(id); return; }
      // fallback: one `say` per sentence; "start" when the program starts (the sound comes a little later)
      sayChild = spawn('/usr/bin/say', ['-v', ttsVoice(), text], { stdio: 'ignore' });
      onStart(id);
      const mine = sayChild;
      mine.on('close', () => { if (sayChild === mine) sayChild = null; onDone(id); });
    },
    stop() {
      if (child) child.stdin.write('{"stop":true}\n');
      sayChild?.kill();
      sayChild = null;
    },
    close() { child?.stdin.end(); child = null; }
  };
}

/** Tests that drive a whole server: JEVIS_TEST_VOICE=<file> writes each piece there instead of speaking it. */
export function recordEngine(file) {
  return ({ onStart, onDone }) => ({
    name: () => 'record',
    speak(id, text) {
      fs.appendFileSync(file, `${JSON.stringify({ id, text, at: Date.now() })}\n`);
      setTimeout(() => onStart(id), 5);
      setTimeout(() => onDone(id), 40);
    },
    stop() {}
  });
}

/**
 * engine: { speak(id, text), stop(), warm?(), prefetch?(text) } that calls onStart(id) / onDone(id) given to
 * the factory (default the Mac voice; app/server.js gives voice/gemini.js › geminiEngine, which is the Mac
 * voice too unless Settings › Voice says Gemini). onEvent gets { type: 'audio', id, at } when a piece really starts sounding.
 */
export function createSpeaker({ engine: makeEngine = helperEngine, now = Date.now, onEvent = () => {} } = {}) {
  const queue = [];           // pieces waiting: { id, text, tag }
  let current = null;         // the piece sounding now
  let seq = 0;
  let endedAt = 0;            // when the last piece stopped sounding
  const said = [];            // { text, at, endedAt } of what was said lately (for hearing itself)
  const listeners = new Set();
  const emit = ev => { onEvent(ev); for (const fn of listeners) try { fn(ev); } catch {} };
  const flag = on => {
    try {
      if (on) { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(SPEAKING_FLAG, String(Date.now())); } else fs.rmSync(SPEAKING_FLAG, { force: true });
    } catch {}
  };

  const engine = makeEngine({
    onStart: id => {
      if (!current || current.id !== id) return;
      current.startedAt = now();
      current.said = { text: current.text, at: now(), endedAt: null };
      said.push(current.said);
      while (said.length > 20) said.shift();
      emit({ type: 'audio', id, tag: current.tag, at: current.startedAt });
    },
    onDone: id => {
      if (!current || current.id !== id) return;
      if (current.said) current.said.endedAt = now();
      current = null;
      endedAt = now();
      next();
    }
  });

  function next() {
    if (current) return;
    const item = queue.shift();
    if (!item) { flag(false); emit({ type: 'quiet' }); return; }
    current = item;
    flag(true);
    engine.speak(item.id, item.text);
    ahead();
  }

  // an engine that fetches its sound (voice/gemini.js) gets the next sentence while this one sounds
  function ahead() {
    if (current && queue[0] && engine.prefetch) engine.prefetch(queue[0].text);
  }

  function add(text, tag) {
    const clean = plain(text);
    if (!clean) return;
    queue.push({ id: `s${++seq}`, text: clean, tag });
    if (current) { if (queue.length === 1) ahead(); } else next();
  }

  return {
    engineName: () => engine.name?.() || 'test',
    warm() { engine.warm?.(); },
    /** Speaks a whole text (already short: a result's first sentences), piece by piece. */
    say(text, { tag } = {}) {
      for (const piece of cut(plain(text), { final: true }).pieces) add(piece, tag);
    },
    /** Text that is still being written: push(delta) as it comes, end() when it is complete. */
    stream({ tag } = {}) {
      let buffer = '';
      let open = true;
      return {
        push(delta) {
          if (!open) return;
          buffer += delta;
          const { pieces, rest } = cut(buffer);
          buffer = rest;
          for (const p of pieces) add(p, tag);
        },
        end() {
          if (!open) return;
          open = false;
          for (const p of cut(buffer, { final: true }).pieces) add(p, tag);
          buffer = '';
        },
        cancel() { open = false; buffer = ''; }
      };
    },
    /** Stops now: the sentence sounding and everything waiting. */
    hush() {
      const was = Boolean(current || queue.length);
      queue.length = 0;
      if (current) { const id = current.id; if (current.said) current.said.endedAt = now(); current = null; engine.stop(id); endedAt = now(); }
      stopSay();
      flag(false);
      if (was) emit({ type: 'hushed', at: now() });
      return was;
    },
    speaking: () => Boolean(current || queue.length),
    /**
     * What Handry said (or is saying, or will say) within the last ms: for telling its own voice from the user's.
     * A piece counts until it stopped sounding, so a long sentence that started a while ago is still Handry's own.
     */
    recent(ms = 8000) {
      const t = now() - ms;
      return [...said.filter(s => (s.endedAt ?? now()) >= t).map(s => s.text), ...(current && !current.startedAt ? [current.text] : []), ...queue.map(q => q.text)].join(' ');
    },
    /** When Handry's voice was last heard: now while it speaks, else when it stopped. */
    lastSpokeAt: () => (current ? now() : endedAt),
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    close() { this.hush(); engine.close?.(); }
  };
}
