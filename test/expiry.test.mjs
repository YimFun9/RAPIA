import test from 'node:test';
import assert from 'node:assert/strict';
import { isExpired } from '../src/expiry.mjs';

test('detects the html login page signature', () => {
  assert.equal(isExpired({ content: [{ type: 'text', text: 'search failed: expected element type <objectReferences> but have <html>' }], isError: true }), true);
  assert.equal(isExpired({ content: [{ type: 'text', text: 'ok' }, { type: 'text', text: 'Failed to search: expected element type <objectReferences> but have <HTML>' }] }), true);
});

test('normal results and empty content are not expired', () => {
  assert.equal(isExpired({ content: [{ type: 'text', text: '[]' }] }), false); assert.equal(isExpired({ content: [] }), false); assert.equal(isExpired({}), false);
  assert.equal(isExpired(null), false); assert.equal(isExpired({ content: [null, { type: 'image', data: 'x' }] }), false);
});
