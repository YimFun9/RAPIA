import test from 'node:test';
import assert from 'node:assert/strict';
import { hintFor } from '../src/hints.mjs';

test('hintFor matches known errors and is tool-specific where stated', () => {
  assert.match(hintFor('EditSource', 'Parameter corrNr could not be found'), /CTS 번호가 필요합니다/);
  assert.match(hintFor('ImportFromFile', 'You are not authorized to make changes (S_ABPLNGVS)'), /WriteSource\(mode: create\)/);
  assert.match(hintFor('WriteSource', 'Object ZX does not exist'), /EditSource/); assert.equal(hintFor('GetSource', 'Object ZX does not exist'), null);
  assert.match(hintFor('RunQuery', 'Only one SELECT statement is allowed'), /줄바꿈/); assert.equal(hintFor('GetSource', 'all good'), null);
});

test('hintFor covers locks, authorization, read-only and disabled transports, first match wins', () => {
  assert.match(hintFor('EditSource', 'EU510 object is locked by user X'), /잠그고 있습니다/);
  assert.match(hintFor('GetSource', 'User is not authorized'), /권한이 없습니다/);
  assert.match(hintFor('EditSource', 'server is in read-only mode'), /읽기 전용으로 등록돼/);
  assert.equal(hintFor('rapia_cts_create', 'transport management requires --enable-transports (read-only)'), 'CTS 생성이 이 vsp 버전에서 지원되지 않습니다. ADT에서 직접 만든 뒤 번호를 알려 달라고 사용자에게 요청하세요.');
  assert.match(hintFor('RunQuery', 'Unknown column name FOO'), /줄바꿈/); assert.equal(hintFor('GetSource', 'Unknown column name FOO'), null);
  assert.equal(hintFor('GetSource', ''), null); assert.equal(hintFor('GetSource', undefined), null);
});
