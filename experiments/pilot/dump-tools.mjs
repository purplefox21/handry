// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (pilot): writes the names, descriptions and input schemas of Handry's "basic" tool set (plus
// more_tools and the other groups' definitions, for more_tools answers) to tools.json, so the mock MCP server
// offers exactly what the worker sees. Only the definitions are read; no handler is ever called.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.JEVIS_SCREEN = 'off';
const here = path.dirname(fileURLToPath(import.meta.url));
const tools = await import('../../core/tools.js');
const now = d => (typeof d === 'function' ? d() : d);
const def = t => ({ name: t.name, group: t.group || null, description: now(t.description), inputSchema: t.inputSchema });
const out = {
  dumpedAt: new Date().toISOString(),
  basic: tools.TOOLS.filter(t => t.group === 'basic').map(def),
  more_tools: def(tools.MORE_TOOLS),
  groups: tools.GROUPS,
  others: tools.TOOLS.filter(t => t.group !== 'basic').map(def)
};
fs.writeFileSync(path.join(here, 'tools.json'), JSON.stringify(out, null, 2));
console.log(`basic: ${out.basic.length} tools: ${out.basic.map(t => t.name).join(', ')}`);
console.log(`others: ${out.others.length}`);
process.exit(0);
