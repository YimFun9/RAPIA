import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCKED_TOOLS, refusalFor, applyTransportRule, validateCallParams, unblockedFrom,
  visibleChildTools, targetLine, decorateResult, redactDeep, isWriteTool, isDeleteTool, DELETE_EXCEPTIONS,
  classIncludeGrepRefusal,
} from '../src/guards.mjs';

const schema = (name, transport) => ({ name, inputSchema: { type: 'object', properties: transport ? { transport: { type: 'string' } } : {} } });
const TOOLS = [schema('EditSource', true), schema('GetTransport', true), schema('GetSource'), schema('WriteSource', true)];
const NO_CTS = 'CTS 번호가 없습니다. 임의로 고르지 말고 사용자에게 "사용할 CTS가 있습니까?"라고 물으세요. 있으면 번호를 받아 transport 인자로 넘기고, 없으면 새 CTS의 설명을 받아 rapia_cts_create로 만든 뒤 그 번호를 넘기세요. 로컬($TMP) 오브젝트라면 transport에 "$TMP"를 넘기세요.';

test('BLOCKED_TOOLS lists the default-blocked tools: write tools without a transport parameter, and CreatePackage', () => {
  assert.deepEqual(BLOCKED_TOOLS, ['SetTextElements', 'CloneObject', 'MoveObject', 'DeployZip', 'InstallZADTVSP', 'InstallAbapGit', 'InstallDummyTest', 'CreatePackage']);
});

test('CreatePackage is default-blocked with its own text in any case, stays listed with that text, and can be unblocked', () => {
  const text = '패키지 생성은 RAPIA에서 지원하지 않습니다. vsp가 전송 계층을 보내지 못해 SAP가 거절합니다. 사용자에게 ADT에서 직접 만들어 달라고 요청하세요. 다른 방법으로 만들지 마세요.';
  for (const n of ['CreatePackage', 'createpackage', 'CREATEPACKAGE']) {
    assert.deepEqual(refusalFor(n, []), { text, blocked: 'unsupported' }, n);
    assert.equal(refusalFor(n, ['createPackage']), null, n);
  }
  const original = { ...schema('CreatePackage'), description: 'Create a package' };
  const shown = visibleChildTools([original, schema('GetSource')], []);
  assert.deepEqual(shown.map((t) => t.name), ['CreatePackage', 'GetSource']);
  assert.equal(shown[0].description, `[RAPIA] ${text}
Create a package`);
  assert.deepEqual(shown[0].inputSchema, original.inputSchema); assert.equal(original.description, 'Create a package');
  assert.equal(visibleChildTools([schema('CreatePackage')], [])[0].description.startsWith(`[RAPIA] ${text}`), true);
  assert.deepEqual(visibleChildTools([original], ['createpackage']), [original]);
});

test('H: InstallAbapGit, InstallDummyTest and InstallZADTVSP are default-blocked in any case and can be unblocked', () => {
  for (const n of ['InstallAbapGit', 'installabapgit', 'InstallDummyTest', 'INSTALLDUMMYTEST', 'InstallZADTVSP', 'installzadtvsp']) {
    assert.deepEqual(refusalFor(n, []), { text: `${n}는 CTS를 지정할 수 없는 쓰기 도구라 RAPIA에서 막아 두었습니다. 필요하면 사용자에게 알리세요.`, blocked: 'no_transport_param' }, n);
    assert.equal(refusalFor(n, [n.toLowerCase()]), null, n);
  }
  const names = visibleChildTools([schema('InstallAbapGit'), schema('InstallDummyTest'), schema('GetSource')], []).map((t) => t.name);
  assert.deepEqual(names, ['GetSource']);
  assert.deepEqual(visibleChildTools([schema('InstallAbapGit')], ['installabapgit']).map((t) => t.name), ['InstallAbapGit']);
});

test('refusalFor: universal SAP tool, unknown rapia_ name, delete and default-blocked tools', () => {
  assert.equal(refusalFor('sap', []).blocked, 'universal');
  assert.deepEqual(refusalFor('RAPIA_nope', []), { text: '알 수 없는 RAPIA 도구입니다: RAPIA_nope', blocked: 'unknown_rapia' });
  assert.equal(refusalFor('DeleteObject', []).blocked, 'delete'); assert.equal(refusalFor('DeleteBreakpoint', []), null);
  assert.deepEqual(refusalFor('clonEobject', []), { text: 'clonEobject는 CTS를 지정할 수 없는 쓰기 도구라 RAPIA에서 막아 두었습니다. 필요하면 사용자에게 알리세요.', blocked: 'no_transport_param' });
  assert.equal(refusalFor('CloneObject', ['cloneobject']), null);
  assert.equal(refusalFor('GetSource', []), null);
});

test('unblockedFrom accepts only an array of strings', () => {
  assert.deepEqual(unblockedFrom(['MoveObject']), ['MoveObject']);
  for (const bad of [undefined, null, 'MoveObject', [1], ['a', 2], {}]) assert.deepEqual(unblockedFrom(bad), []);
});

test('visibleChildTools hides rapia_, SAP, delete and blocked tools unless unblocked', () => {
  const tools = ['GetSource', 'SAP', 'rapia_x', 'DeleteObject', 'DeleteBreakpoint', 'MoveObject', 'DeployZip'].map((n) => schema(n));
  assert.deepEqual(visibleChildTools(tools, []).map((t) => t.name), ['GetSource', 'DeleteBreakpoint']);
  assert.deepEqual(visibleChildTools(tools, ['deployzip']).map((t) => t.name), ['GetSource', 'DeleteBreakpoint', 'DeployZip']);
});

test('transport rule: refuses a write without transport, strips $TMP, leaves read tools and read-only alone', () => {
  for (const args of [{}, { transport: '' }, { transport: '  ' }, { transport: 5 }, { transport: [] }, { transport: {} }, undefined]) {
    assert.deepEqual(applyTransportRule('EditSource', args, { readOnly: false, tools: TOOLS }), { text: NO_CTS, blocked: 'no_transport' });
  }
  assert.deepEqual(applyTransportRule('EditSource', { name: 'Z', transport: 'ABCK900001' }, { readOnly: false, tools: TOOLS }), { args: { name: 'Z', transport: 'ABCK900001' } });
  assert.deepEqual(applyTransportRule('EditSource', { name: 'Z', transport: ' $tmp ' }, { readOnly: false, tools: TOOLS }), { args: { name: 'Z' }, tmp: true }); // I5: tmp marks the stripped call
  assert.deepEqual(applyTransportRule('GetTransport', {}, { readOnly: false, tools: TOOLS }), { args: {} });
  assert.deepEqual(applyTransportRule('GetSource', {}, { readOnly: false, tools: TOOLS }), { args: {} });
  // I11: a read-only connection refuses write tools in the relay itself (it used to forward them).
  assert.deepEqual(applyTransportRule('EditSource', {}, { readOnly: true, tools: TOOLS }), { text: '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.', blocked: 'read_only' });
  // A write-named tool missing from the list fails closed on a writable connection.
  assert.deepEqual(applyTransportRule('CreateTable', {}, { readOnly: false, tools: TOOLS }), { text: '알 수 없는 쓰기 도구입니다: CreateTable. 도구 목록을 다시 확인하세요.', blocked: 'unknown_tool' });
  assert.equal(applyTransportRule('CreateTable', {}, { readOnly: true, tools: TOOLS }).blocked, 'read_only');
  assert.deepEqual(applyTransportRule('GetTable', {}, { readOnly: false, tools: TOOLS }), { args: {} });
});

test('validateCallParams', () => {
  assert.equal(validateCallParams({ name: 'GetSource' }), null); assert.equal(validateCallParams({ name: 'GetSource', arguments: {} }), null);
  for (const p of [undefined, null, {}, { name: '' }, { name: 5 }, { name: ' DeleteObject' }, { name: 'GetSource\t' }]) assert.equal(validateCallParams(p), '도구 이름이 필요합니다');
  for (const a of [null, [], 'x', 3]) assert.equal(validateCallParams({ name: 'GetSource', arguments: a }), 'arguments는 객체여야 합니다');
});

test('targetLine and decorateResult: hint first, system line last, only on write tools', () => {
  assert.equal(targetLine({ name: 'acme', sid: 'abc', client: '080' }), '[RAPIA] 대상 시스템: acme (ABC/080)');
  assert.equal(targetLine({ name: 'acme', client: '080' }), '[RAPIA] 대상 시스템: acme (080)');
  const err = { content: [{ type: 'text', text: 'Parameter corrNr could not be found' }], isError: true };
  const d = decorateResult(err, { tool: 'EditSource', system: { name: 's', client: '100' }, write: true });
  assert.deepEqual(d.content.map((c) => c.text), ['Parameter corrNr could not be found', '[RAPIA 안내] CTS 번호가 필요합니다. 임의로 고르지 말고 사용자에게 어느 CTS에 작업할지 물으세요. 요청 번호가 아니라 하위 태스크 번호가 필요할 수 있습니다.', '[RAPIA] 대상 시스템: s (100)']);
  assert.equal(err.content.length, 1);
  const ok = { content: [{ type: 'text', text: 'Parameter corrNr could not be found' }] };
  assert.deepEqual(decorateResult(ok, { tool: 'GetSource', system: { name: 's', client: '100' }, write: false }), ok);
});

test('redactDeep replaces every string in nested values', () => {
  const r = redactDeep({ a: ['pw!', { b: 'x pw! y' }], n: 1, t: true, z: null }, (s) => s.split('pw!').join('***'));
  assert.deepEqual(r, { a: ['***', { b: 'x *** y' }], n: 1, t: true, z: null });
});

// --- Final review: C1, I4, I11 ---

const ARB = (n) => `${n}는 임의의 프로그램이나 함수를 실행하는 도구라 RAPIA에서 막아 두었습니다. 필요하면 사용자에게 알리세요.`;
const TRANSPORT_CHANGE = 'CTS를 바꾸는 도구는 RAPIA에서 막혀 있습니다. CTS 릴리즈와 정리는 사용자가 직접 합니다.';
const DELETE_TEXT = '오브젝트 삭제는 RAPIA에서 막혀 있습니다. 삭제가 필요하면 사용자가 ADT에서 직접 해야 합니다. 다른 방법으로 삭제를 시도하지 마세요.';
const READ_ONLY = '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.';

test('C1: arbitrary-execution tools are always refused, in any case, even when listed in unblockedTools', () => {
  for (const n of ['CallRFC', 'callrfc', 'RunReport', 'RUNREPORTASYNC', 'ExecuteABAP', 'executeSomething']) {
    assert.deepEqual(refusalFor(n, [n, 'CallRFC', 'RunReport', 'RunReportAsync', 'ExecuteABAP']), { text: ARB(n), blocked: 'arbitrary_exec' }, n);
  }
  assert.equal(refusalFor('RunReportX', []), null); // only the exact names and the Execute prefix
  assert.equal(refusalFor('RunUnitTests', []), null);
});

test('I4: release and transport-changing names are always refused; ListTransports and GetTransport are not', () => {
  for (const n of ['ReleaseTransport', 'releaseObject', 'CreateTransport', 'SetTransportOwner', 'transportmerge', 'GetTransportX']) {
    assert.deepEqual(refusalFor(n, [n]), { text: TRANSPORT_CHANGE, blocked: 'transport_change' }, n);
  }
  for (const n of ['ListTransports', 'GetTransport', 'listtransports', 'gettransport']) assert.equal(refusalFor(n, []), null, n);
});

test('I4: Remove, Drop, Undeploy and Purge names are refused like Delete; DeleteBreakpoint stays allowed', () => {
  for (const n of ['RemoveObject', 'dropTable', 'UndeployApp', 'PurgeCache', 'DeleteObject']) {
    assert.deepEqual(refusalFor(n, [n]), { text: DELETE_TEXT, blocked: 'delete' }, n);
    assert.equal(isDeleteTool(n), true, n);
  }
  assert.equal(refusalFor('DeleteBreakpoint', []), null); assert.equal(isDeleteTool('DeleteBreakpoint'), false);
});

test('C1/I4: always-refused tools are hidden from the list even when unblocked', () => {
  const names = ['GetSource', 'CallRFC', 'RunReport', 'RunReportAsync', 'ExecuteABAP', 'ReleaseTransport', 'RemoveObject', 'ListTransports', 'GetTransport', 'DropX', 'PurgeY', 'UndeployZ', 'CreateTransport'];
  assert.deepEqual(visibleChildTools(names.map((n) => schema(n)), names).map((t) => t.name), ['GetSource', 'ListTransports', 'GetTransport']);
});

test('I4: the transport rule is schema-based for every tool that is not a read tool', () => {
  const tools = [schema('RenameObject', true), schema('PublishServiceBinding', true), schema('GetTransport', true), schema('SearchThing', true), schema('Plain')];
  for (const n of ['RenameObject', 'PublishServiceBinding']) {
    assert.deepEqual(applyTransportRule(n, { name: 'X' }, { readOnly: false, tools }), { text: NO_CTS, blocked: 'no_transport' }, n);
    assert.deepEqual(applyTransportRule(n, { name: 'X', transport: 'ABCK900001' }, { readOnly: false, tools }), { args: { name: 'X', transport: 'ABCK900001' } }, n);
  }
  assert.deepEqual(applyTransportRule('SearchThing', {}, { readOnly: false, tools }), { args: {} });
  assert.deepEqual(applyTransportRule('Plain', {}, { readOnly: false, tools }), { args: {} });
});

test('I11: a read-only main connection refuses write tools and non-read tools with a transport parameter', () => {
  const tools = [...TOOLS, schema('RenameObject', true), schema('Plain')];
  for (const n of ['EditSource', 'CreateTable', 'Activate', 'RenameObject', 'WriteSourceV2']) {
    assert.deepEqual(applyTransportRule(n, { transport: 'ABCK900001' }, { readOnly: true, tools }), { text: READ_ONLY, blocked: 'read_only' }, n);
  }
  for (const n of ['GetSource', 'GetTransport', 'Plain']) assert.deepEqual(applyTransportRule(n, {}, { readOnly: true, tools }), { args: {} }, n);
});

test('the gate predicates live in guards.mjs and log.mjs no longer exports them', async () => {
  const log = await import('../src/log.mjs');
  assert.equal('isWriteTool' in log, false); assert.equal('isDeleteTool' in log, false);
  assert.equal(isWriteTool('EditSource'), true); assert.deepEqual(DELETE_EXCEPTIONS, ['DeleteBreakpoint']);
});

test('classIncludeGrepRefusal: GrepObjects/GrepObject naming a class include is refused, other URLs pass', () => {
  const ccimp = '/sap/bc/adt/oo/classes/ZBP_SD_R_PO_SO/includes/implementations';
  const r = classIncludeGrepRefusal('GrepObjects', { object_urls: ['/sap/bc/adt/oo/classes/zcl_a', ccimp], pattern: 'X' });
  assert.equal(r.blocked, 'class_include_grep');
  assert.match(r.text, /ZBP_SD_R_PO_SO\/includes\/implementations/); assert.match(r.text, /GetSource/);
  assert.doesNotMatch(r.text, /zcl_a/); // only the offending URL is named
  for (const name of ['grepobjects', 'GREPOBJECT', 'GrepObject']) {
    assert.equal(classIncludeGrepRefusal(name, { object_url: `${ccimp.toLowerCase()}/source/main` })?.blocked, 'class_include_grep', name);
  }
  assert.equal(classIncludeGrepRefusal('GrepObjects', { object_urls: ['/sap/bc/adt/oo/classes/ZCL_A/includes'] })?.blocked, 'class_include_grep');
  // Not class includes: the class itself, its /source/main, program includes, a class named like "includes".
  for (const u of ['/sap/bc/adt/oo/classes/ZCL_A', '/sap/bc/adt/oo/classes/zcl_a/source/main',
    '/sap/bc/adt/programs/includes/ZINC_A', '/sap/bc/adt/oo/classes/ZCL_INCLUDES/source/main']) {
    assert.equal(classIncludeGrepRefusal('GrepObjects', { object_urls: [u] }), null, u);
  }
  // Other tools and odd arguments are left alone.
  assert.equal(classIncludeGrepRefusal('GetSource', { object_url: ccimp }), null);
  assert.equal(classIncludeGrepRefusal('GrepPackages', { packages: ['Z'] }), null);
  for (const a of [undefined, null, 'x', [], { object_urls: 'x' }, { object_urls: [1, null] }]) {
    assert.equal(classIncludeGrepRefusal('GrepObjects', a), null);
  }
  assert.equal(classIncludeGrepRefusal(undefined, { object_url: ccimp }), null);
});
