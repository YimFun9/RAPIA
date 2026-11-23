// Stand-in for the real vsp MCP server, used by relay tests. Behaviour is switched by FAKE_VSP_* env vars.
import fs from 'node:fs';
import { createLineReader, writeMessage } from '../src/jsonrpc.mjs';

const mode = process.env.FAKE_VSP_MODE || '';
const HTML_TEXT = 'search failed: expected element type <objectReferences> but have <html>';

// Real vsp v2.62.x ties creating, releasing and deleting transports to this one flag.
const transportsEnabled = process.argv.includes('--enable-transports');
const CREATE_REFUSED_TEXT = "transport write operation 'CreateTransport' requires --enable-transports flag (--allow-transportable-edits only enables read operations)";
// The made-up request number a successful creation returns (tests repeat it; this file is never imported).
const FAKE_TRANSPORT_NO = 'TSTK900042';
// The task owner the real vsp writes into the creation body: config.Username, from --user or (basic) SAP_USER.
// With --saml-auth or cookies and no --user it is empty and SAP refuses the task.
const userFlag = process.argv.indexOf('--user');
const ownerName = (userFlag >= 0 ? process.argv[userFlag + 1] || '' : process.env.SAP_USER || '').toUpperCase();
const TASK_REFUSED_TEXT = 'CreateTransport failed: creating transport: ADT API error: status 400 at /sap/bc/adt/cts/transportrequests: '
  + '<message>조건 점검 실패</message> XML_PATH tm:root(1)tm:request(1)tm:task(1)';

if (process.env.FAKE_VSP_LOG) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (/^(SAP_|VSP_)/i.test(k)) env[k] = v;
  fs.appendFileSync(process.env.FAKE_VSP_LOG, JSON.stringify({ pid: process.pid, argv: process.argv.slice(2), env }) + '\n');
}

// FAKE_VSP_LIFE: one line when the process starts and one when it exits normally (a killed process writes none).
if (process.env.FAKE_VSP_LIFE) {
  const life = (ev) => fs.appendFileSync(process.env.FAKE_VSP_LIFE, JSON.stringify({ pid: process.pid, ev, t: Date.now(), transportsEnabled }) + '\n');
  life('start');
  process.on('exit', () => life('exit'));
}

// FAKE_VSP_CREATE_START=exit: a child started with --enable-transports ends at start with FAKE_VSP_CREATE_STDERR.
if (transportsEnabled && process.env.FAKE_VSP_CREATE_START === 'exit') {
  process.stderr.write(process.env.FAKE_VSP_CREATE_STDERR || '');
  process.exit(1);
}

if (mode === 'exit-at-start') {
  process.stderr.write(process.env.FAKE_VSP_STDERR || '');
  process.exit(1);
}

const tools = (process.env.FAKE_VSP_TOOLS ? process.env.FAKE_VSP_TOOLS.split(',') : ['SearchObject', 'GetSource', 'EditSource']);
const transportTools = new Set(process.env.FAKE_VSP_TRANSPORT_TOOLS ? process.env.FAKE_VSP_TRANSPORT_TOOLS.split(',') : []);
const notify = (method, params) => writeMessage(process.stdout, { jsonrpc: '2.0', method, params });
let callCount = 0;
// Answers after the probe can be held back; the process then waits for them before it exits on stdin end.
const delayMs = Number(process.env.FAKE_VSP_DELAY_MS) || (mode === 'slow' ? 300 : 0);
let held = 0;
let closing = false;

const htmlResult = () => ({ content: [{ type: 'text', text: HTML_TEXT }], isError: true });

const isCreateTransport = (name, args) => typeof name === 'string' && name.toLowerCase() === 'sap'
  && args && args.action === 'system' && args.params && args.params.type === 'create_transport';

/**
 * The universal tool's create_transport. Refused like the real vsp unless started with --enable-transports, and
 * refused by "SAP" with the task error when the owner is empty.
 * FAKE_VSP_CREATE_MODE: '' (success), 'login-rejected', 'error' (FAKE_VSP_CREATE_TEXT), 'owner-rejected' (the task
 * error although an owner was given), 'hang', 'exit' (with FAKE_VSP_CREATE_STDERR). FAKE_VSP_CREATE_DELAY_MS holds
 * the answer back.
 */
/**
 * The success answer of a creation. FAKE_VSP_CREATE_ANSWER: '' (text, number first, then the echoed parameters),
 * 'echo-first' (text, the echoed parameters first, then the number), 'json' (a JSON object with "transport").
 */
function createdAnswer(params) {
  const shape = process.env.FAKE_VSP_CREATE_ANSWER || '';
  if (shape === 'json') return { content: [{ type: 'text', text: JSON.stringify({ transport: FAKE_TRANSPORT_NO, description: params.description }) }] };
  if (shape === 'echo-first') return { content: [{ type: 'text', text: `Created transport for ${JSON.stringify(params)}: ${FAKE_TRANSPORT_NO}` }] };
  return { content: [{ type: 'text', text: `Transport request ${FAKE_TRANSPORT_NO} created ${JSON.stringify(params)}` }] };
}

function handleCreate(args, send) {
  if (!transportsEnabled) return send({ content: [{ type: 'text', text: CREATE_REFUSED_TEXT }], isError: true });
  const createMode = process.env.FAKE_VSP_CREATE_MODE || '';
  if (!ownerName || createMode === 'owner-rejected') return send({ content: [{ type: 'text', text: TASK_REFUSED_TEXT }], isError: true });
  if (createMode === 'hang') return undefined;
  if (createMode === 'exit') {
    process.stderr.write(process.env.FAKE_VSP_CREATE_STDERR || '');
    return process.exit(1);
  }
  const result = createMode === 'login-rejected'
    ? { content: [{ type: 'text', text: 'create transport failed: 401 Unauthorized' }], isError: true }
    : createMode === 'error'
      ? { content: [{ type: 'text', text: process.env.FAKE_VSP_CREATE_TEXT || 'create transport failed' }], isError: true }
      : createdAnswer(args.params);
  const delay = Number(process.env.FAKE_VSP_CREATE_DELAY_MS) || 0;
  if (!delay) return send(result);
  held++;
  return setTimeout(() => {
    send(result);
    held--;
    if (closing && held === 0) process.exit(0);
  }, delay);
}

// The made-up transport target every listed request carries unless FAKE_VSP_TARGETS says otherwise.
const DEFAULT_TARGET = '/TST_ATO/';

/**
 * ListTransports: one request per owner in FAKE_VSP_OWNERS (comma list, may be empty), as JSON text with a task of
 * the same owner. FAKE_VSP_LIST_MODE=error answers with an error result. With targets: true (target grouping) each
 * request also carries a "target": the value at its position in FAKE_VSP_TARGETS (comma list, '' allowed, missing
 * positions are ''), or DEFAULT_TARGET when FAKE_VSP_TARGETS is not set.
 */
function handleList(args, send) {
  if (process.env.FAKE_VSP_LIST_MODE === 'error') return send({ content: [{ type: 'text', text: 'list failed' }], isError: true });
  if (process.env.FAKE_VSP_LIST_MODE === 'rejected') return send({ content: [{ type: 'text', text: 'list failed: 401 Unauthorized' }], isError: true });
  const owners = (process.env.FAKE_VSP_OWNERS || '').split(',').filter(Boolean);
  const targets = process.env.FAKE_VSP_TARGETS === undefined ? null : process.env.FAKE_VSP_TARGETS.split(',');
  const grouped = Boolean(args && args.targets === true);
  const requests = owners.map((owner, i) => ({
    number: `TSTK9001${String(i).padStart(2, '0')}`, owner, status: 'D', description: 'made-up',
    ...(grouped ? { target: targets ? targets[i] ?? '' : DEFAULT_TARGET } : {}),
    tasks: [{ number: `TSTK9002${String(i).padStart(2, '0')}`, owner }],
  }));
  return send({ content: [{ type: 'text', text: JSON.stringify({ source: 'params', count: requests.length, requests }) }] });
}

/**
 * GetTransport, answered only when FAKE_VSP_GET_TARGET or FAKE_VSP_GET_MODE is set (otherwise the generic ok text):
 * JSON with the request number and FAKE_VSP_GET_TARGET as its target. FAKE_VSP_GET_MODE=error answers with an error
 * result, =notarget with JSON that has no target.
 */
function handleGet(args, send) {
  const getMode = process.env.FAKE_VSP_GET_MODE || '';
  const target = process.env.FAKE_VSP_GET_TARGET ?? '';
  const number = args && args.transport;
  if (getMode === 'error') return send({ content: [{ type: 'text', text: 'get transport failed' }], isError: true });
  // expired: the HTML login page signature (the main connection's session ended); rejected: a refused login.
  if (getMode === 'expired') return send(htmlResult());
  if (getMode === 'rejected') return send({ content: [{ type: 'text', text: 'get transport failed: 401 Unauthorized' }], isError: true });
  if (getMode === 'text') return send({ content: [{ type: 'text', text: `Transport ${number} target ${target}` }] });
  const transport = { number, owner: 'MADEUP', description: 'made-up' };
  if (getMode === 'other') transport.number = 'TSTK900999'; // an answer about another request
  if (getMode === 'nested') {
    // The request's own target is empty (local); a task below it carries one.
    transport.target = '';
    transport.tasks = [{ number: 'TSTK900043', target }];
  } else if (getMode !== 'notarget') {
    transport.target = target;
  }
  return send({ content: [{ type: 'text', text: JSON.stringify(transport) }] });
}

// SAP's answer to a transportable package without a software component (it is not taken from the parent package).
const NO_SOFTWARE_COMPONENT_TEXT = 'CreatePackage failed: ADT API error: status 400 at /sap/bc/adt/packages: '
  + '소프트웨어 컴포넌트를 입력하십시오(입력 도움말 사용).';

/**
 * CreatePackage (any case): a package whose name does not start with $ needs a non-empty software_component, like
 * the real system. FAKE_VSP_PACKAGE_MODE=error fails every creation with FAKE_VSP_PACKAGE_TEXT.
 */
function handlePackage(name, args, send) {
  const a = args || {};
  if (process.env.FAKE_VSP_PACKAGE_MODE === 'error') {
    return send({ content: [{ type: 'text', text: process.env.FAKE_VSP_PACKAGE_TEXT || 'CreatePackage failed' }], isError: true });
  }
  const local = typeof a.name === 'string' && a.name.startsWith('$');
  const sc = typeof a.software_component === 'string' ? a.software_component.trim() : '';
  if (!local && !sc) return send({ content: [{ type: 'text', text: NO_SOFTWARE_COMPONENT_TEXT }], isError: true });
  return send({ content: [{ type: 'text', text: `${name} ok ${JSON.stringify(a)}` }] });
}

function handleCall(msg) {
  callCount++;
  const { name, arguments: args } = msg.params || {};
  const ok = () => ({ content: [{ type: 'text', text: `${name} ok ${JSON.stringify(args)}` }] });
  if (process.env.FAKE_VSP_CALLS) fs.appendFileSync(process.env.FAKE_VSP_CALLS, JSON.stringify({ name, args, pid: process.pid }) + '\n');
  const send = (result) => writeMessage(process.stdout, { jsonrpc: '2.0', id: msg.id, result });

  if (isCreateTransport(name, args)) return handleCreate(args, send);
  if (name === 'ListTransports') return handleList(args, send);
  if (name === 'GetTransport' && (process.env.FAKE_VSP_GET_TARGET !== undefined || process.env.FAKE_VSP_GET_MODE)) return handleGet(args, send);
  if (typeof name === 'string' && name.toLowerCase() === 'createpackage' && callCount > 1) return handlePackage(name, args, send);
  if (mode === 'probe-fail' || callCount === 1) {
    // The relay's connect probe is always normal except in probe-fail mode; its answer can be held back.
    // FAKE_VSP_PROBE_TEXT replaces the HTML text of probe-fail (for example a 401 answer).
    const failText = process.env.FAKE_VSP_PROBE_TEXT;
    const result = mode !== 'probe-fail' ? ok() : failText ? { content: [{ type: 'text', text: failText }], isError: true } : htmlResult();
    const probeDelay = Number(process.env.FAKE_VSP_PROBE_DELAY_MS) || 0;
    if (!probeDelay) return send(result);
    held++;
    return setTimeout(() => {
      send(result);
      held--;
      if (closing && held === 0) process.exit(0);
    }, probeDelay);
  }
  // FAKE_VSP_SEARCH (after the probe): 'error' answers with an error result, 'text' with plain text, otherwise a comma
  // list of NAME or NAME:TYPE (default type CLAS/OC) answered as a JSON list the way vsp lists search hits.
  // Unset: the generic ok text.
  if (name === 'SearchObject' && process.env.FAKE_VSP_SEARCH !== undefined) {
    const s = process.env.FAKE_VSP_SEARCH;
    if (s === 'error') return send({ content: [{ type: 'text', text: 'search failed: 500 Internal Server Error' }], isError: true });
    if (s === 'text') return send({ content: [{ type: 'text', text: 'no idea' }] });
    const hits = s.split(',').filter(Boolean).map((entry) => {
      const [n, type = 'CLAS/OC'] = entry.split(':');
      return { uri: `/sap/bc/adt/x/${n.toLowerCase()}`, type, name: n, packageName: '$TMP', description: 'made-up' };
    });
    return send({ content: [{ type: 'text', text: JSON.stringify(hits) }] });
  }
  const reply = !delayMs ? send : (result) => {
    held++;
    setTimeout(() => {
      send(result);
      held--;
      if (closing && held === 0) process.exit(0);
    }, delayMs);
  };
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
    case 'crash-on-call':
      if (process.env.FAKE_VSP_STDERR) process.stderr.write(process.env.FAKE_VSP_STDERR);
      return process.exit(1);
    case 'hang': return undefined;
    case 'big': return reply({ content: [{ type: 'text', text: 'x'.repeat(3 * 1024 * 1024) }] });
    case 'error': return reply({ content: [{ type: 'text', text: process.env.FAKE_VSP_ERROR_TEXT || '' }], isError: true });
    case 'text': return reply({ content: [{ type: 'text', text: process.env.FAKE_VSP_TEXT || '' }] });
    case 'slow': return reply(ok());
    case 'leak': {
      // Echoes the password the relay passed in the environment, in every place a result or notification can carry text.
      const pw = process.env.SAP_SAML_PASSWORD || process.env.SAP_PASSWORD || '';
      notify('notifications/message', { level: 'info', data: { note: `notice ${pw}`, list: [pw] } });
      return reply({
        content: [{ type: 'text', text: `text ${pw}` }, { type: 'resource', resource: { uri: 'x:/r', text: `resource ${pw}` } }],
        structuredContent: { a: { b: [`deep ${pw}`, 1] } },
      });
    }
    case 'list-change':
      tools.push(process.env.FAKE_VSP_NEW_TOOL || 'NewTool');
      notify('notifications/tools/list_changed');
      return reply(ok());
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
      return reply({ tools: tools.map((name) => ({
        name,
        description: name,
        inputSchema: { type: 'object', properties: transportTools.has(name) ? { transport: { type: 'string' } } : {} },
      })) });
    case 'tools/call':
      return handleCall(msg);
    default:
      return writeMessage(process.stdout, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
  }
}

const reader = createLineReader(onMessage);
process.stdin.on('data', (chunk) => reader.push(chunk));
process.stdin.on('end', () => {
  closing = true;
  if (held === 0) process.exit(0);
});
