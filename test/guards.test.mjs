import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCKED_TOOLS, refusalFor, applyTransportRule, validateCallParams, unblockedFrom,
  visibleChildTools, targetLine, decorateResult, redactDeep,
} from '../src/guards.mjs';

const schema = (name, transport) => ({ name, inputSchema: { type: 'object', properties: transport ? { transport: { type: 'string' } } : {} } });
const TOOLS = [schema('EditSource', true), schema('GetTransport', true), schema('GetSource'), schema('WriteSource', true)];
const NO_CTS = 'CTS 번호가 없습니다. 임의로 고르지 말고 사용자에게 "사용할 CTS가 있습니까?"라고 물으세요. 있으면 번호를 받아 transport 인자로 넘기고, 없으면 새 CTS의 설명을 받아 rapia_cts_create로 만든 뒤 그 번호를 넘기세요. 로컬($TMP) 오브젝트라면 transport에 "$TMP"를 넘기세요.';

test('BLOCKED_TOOLS lists the write tools without a transport parameter', () => {
  assert.deepEqual(BLOCKED_TOOLS, ['SetTextElements', 'CloneObject', 'MoveObject', 'DeployZip', 'InstallZADTVSP']);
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
  assert.deepEqual(applyTransportRule('EditSource', { name: 'Z', transport: ' $tmp ' }, { readOnly: false, tools: TOOLS }), { args: { name: 'Z' } });
  assert.deepEqual(applyTransportRule('GetTransport', {}, { readOnly: false, tools: TOOLS }), { args: {} });
  assert.deepEqual(applyTransportRule('GetSource', {}, { readOnly: false, tools: TOOLS }), { args: {} });
  assert.deepEqual(applyTransportRule('EditSource', {}, { readOnly: true, tools: TOOLS }), { args: {} });
  // A write-named tool missing from the list fails closed on a writable connection only.
  assert.deepEqual(applyTransportRule('CreateTable', {}, { readOnly: false, tools: TOOLS }), { text: '알 수 없는 쓰기 도구입니다: CreateTable. 도구 목록을 다시 확인하세요.', blocked: 'unknown_tool' });
  assert.deepEqual(applyTransportRule('CreateTable', {}, { readOnly: true, tools: TOOLS }), { args: {} });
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
