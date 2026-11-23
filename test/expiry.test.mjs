import test from 'node:test';
import assert from 'node:assert/strict';
import { isExpired } from '../src/expiry.mjs';

test('detects the html login page signature', () => {
  assert.equal(isExpired({ content: [{ type: 'text', text: 'search failed: expected element type <objectReferences> but have <html>' }], isError: true }), true);
  assert.equal(isExpired({ content: [{ type: 'text', text: 'ok' }, { type: 'text', text: 'Failed to search: expected element type <objectReferences> but have <HTML>' }], isError: true }), true); // M2: isError is now required
});

test('normal results and empty content are not expired', () => {
  assert.equal(isExpired({ content: [{ type: 'text', text: '[]' }] }), false); assert.equal(isExpired({ content: [] }), false); assert.equal(isExpired({}), false);
  assert.equal(isExpired(null), false); assert.equal(isExpired({ content: [null, { type: 'image', data: 'x' }] }), false);
});

test('M2: only error results can be an expired session', () => {
  assert.equal(isExpired({ content: [{ type: 'text', text: 'source mentions but have <html> in a comment' }] }), false);
  assert.equal(isExpired({ content: [{ type: 'text', text: 'x but have <html>' }], isError: false }), false);
});

test('I7: isAuthRejected needs an error result with a login-rejection text', async () => {
  const { isAuthRejected } = await import('../src/expiry.mjs');
  for (const t of ['HTTP 401', 'Unauthorized', 'unauthorised access', 'Logon failed', 'SAML login failed', 'invalid credentials', 'Authentication failed for user'])
    assert.equal(isAuthRejected({ content: [{ type: 'text', text: t }], isError: true }), true, t);
  for (const t of ['4010 rows', 'authorized', 'ok']) assert.equal(isAuthRejected({ content: [{ type: 'text', text: t }], isError: true }), false, t);
  assert.equal(isAuthRejected({ content: [{ type: 'text', text: 'HTTP 401' }] }), false);
  assert.equal(isAuthRejected(null), false);
});
