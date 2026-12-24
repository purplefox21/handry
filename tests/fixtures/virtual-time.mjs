// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Virtual time for the watcher's tests and simulations: Date.now, setTimeout and setInterval are replaced while run()
// lasts, so ten minutes of watching take a second and every run is the same. The code under test is the real one.
const real = { now: Date.now, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, setImmediate: globalThis.setImmediate };

export function virtualTime(start = 1_800_000_000_000) {
  let clock = start;
  let seq = 0;
  const timers = new Map();
  const add = (fn, ms, every, args) => {
    const id = ++seq;
    timers.set(id, { id, at: clock + Math.max(0, Number(ms) || 0), fn, every, args });
    return { id, ref() { return this; }, unref() { return this; }, hasRef: () => true, [Symbol.toPrimitive]: () => id };
  };
  const drop = t => { if (t) timers.delete(typeof t === 'object' ? t.id : t); };
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(r => real.setImmediate(r)); };
  return {
    now: () => clock,
    start,
    /** Runs fn() in virtual time until its promise settles (or `limitMs` of virtual time passed). */
    async run(fn, { limitMs = 3600_000 } = {}) {
      Date.now = () => clock;
      globalThis.setTimeout = (f, ms, ...a) => add(f, ms, 0, a);
      globalThis.setInterval = (f, ms, ...a) => add(f, ms, Math.max(1, Number(ms) || 1), a);
      globalThis.clearTimeout = drop;
      globalThis.clearInterval = drop;
      try {
        let done = false, value, error;
        Promise.resolve().then(fn).then(v => { done = true; value = v; }, e => { done = true; error = e; });
        await settle();
        while (!done) {
          const next = [...timers.values()].sort((a, b) => a.at - b.at || a.id - b.id)[0];
          if (!next) { await settle(); if (!done && !timers.size) throw new Error('virtual time: nothing left to wait for'); continue; }
          if (next.at - start > limitMs) throw new Error('virtual time: over the limit');
          clock = Math.max(clock, next.at);
          if (next.every) next.at = clock + next.every; else timers.delete(next.id);
          next.fn(...next.args);
          await settle();
        }
        if (error) throw error;
        return value;
      } finally {
        Date.now = real.now;
        for (const k of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']) globalThis[k] = real[k];
      }
    }
  };
}
