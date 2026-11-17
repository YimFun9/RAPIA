// Stand-in for the real vsp MCP server, used by relay tests. Behaviour is switched by FAKE_VSP_* env vars.
import fs from 'node:fs';
import { createLineReader, writeMessage } from '../../src/jsonrpc.mjs';

const mode = process.env.FAKE_VSP_MODE || '';
const HTML_TEXT = 'search failed: expected element type <objectReferences> but have <html>';

if (process.env.FAKE_VSP_LOG) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (/^(SAP_|VSP_)/i.test(k)) env[k] = v;
  fs.appendFileSync(process.env.FAKE_VSP_LOG, JSON.stringify({ argv: process.argv.slice(2), env }) + '\n');
}

if (mode === 'exit-at-start') {
  process.stderr.write(process.env.FAKE_VSP_STDERR || '');
  process.exit(1);
}

const tools = (process.env.FAKE_VSP_TOOLS ? process.env.FAKE_VSP_TOOLS.split(',') : ['SearchObject', 'GetSource', 'EditSource']);
let callCount = 0;

const htmlResult = () => ({ content: [{ type: 'text', text: HTML_TEXT }], isError: true });

function handleCall(msg) {
  callCount++;
  const { name, arguments: args } = msg.params || {};
  const ok = () => ({ content: [{ type: 'text', text: `${name} ok ${JSON.stringify(args)}` }] });
  const reply = (result) => writeMessage(process.stdout, { jsonrpc: '2.0', id: msg.id, result });

  if (mode === 'probe-fail') return reply(htmlResult());
  if (callCount === 1) return reply(ok()); // the relay's connect probe is always normal
  switch (mode) {
    case 'expired-once': {
      const state = process.env.FAKE_VSP_STATE;
      if (callCount === 2 && state && !fs.existsSync(state)) {
        fs.writeFileSync(state, 'done');
        return reply(htmlResult());
      }
      return reply(ok());
    }
    case 'expired-after-probe': return reply(htmlResult());
    case 'crash-on-call': return process.exit(1);
    case 'hang': return undefined;
    case 'big': return reply({ content: [{ type: 'text', text: 'x'.repeat(3 * 1024 * 1024) }] });
    case 'error': return reply({ content: [{ type: 'text', text: process.env.FAKE_VSP_ERROR_TEXT || '' }], isError: true });
    default: return reply(ok());
  }
}

function onMessage(msg) {
  if (msg.id === undefined || msg.id === null) return; // notification
  const reply = (result) => writeMessage(process.stdout, { jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize':
      return reply({ protocolVersion: msg.params && msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-vsp', version: '0' } });
    case 'tools/list':
      return reply({ tools: tools.map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })) });
    case 'tools/call':
      return handleCall(msg);
    default:
      return writeMessage(process.stdout, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
  }
}

const reader = createLineReader(onMessage);
process.stdin.on('data', (chunk) => reader.push(chunk));
process.stdin.on('end', () => process.exit(0));
