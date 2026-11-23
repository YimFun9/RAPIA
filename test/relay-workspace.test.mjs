// The app folder tools through the relay: no SAP connection needed, nothing spawned, one event per call without
// file content, and the initialize instructions point to the workspace skill.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';

afterEach(cleanupHarnesses);

const call = (h, name, args) => h.call('tools/call', { name, arguments: args });
const NOW = () => new Date(2026, 10, 23, 9, 0, 0).getTime();

test('workspace tools: listed with Korean descriptions and root required', async () => {
  const h = await harness(); await h.init();
  const tools = (await h.call('tools/list', {})).result.tools;
  for (const [name, required] of [['rapia_app_find', ['root']], ['rapia_app_create', ['root', 'customer', 'name', 'programIds']],
    ['rapia_app_history', ['root', 'folder', 'title', 'what', 'why']]]) {
    const t = tools.find((x) => x.name === name);
    assert.ok(t, name); assert.match(t.description, /[가-힣]/); assert.deepEqual(t.inputSchema.required, required);
    assert.equal(t.inputSchema.properties.root.type, 'string');
  }
});

test('workspace tools: create, find and history work without a connection and log the folder, never the content', async () => {
  const h = await harness({}, { now: NOW }); await h.init();
  const root = tempDir('rapia-wsroot-');
  const missing = await call(h, 'rapia_app_find', { root, query: '' });
  assert.equal(text(missing), '앱 폴더가 아직 없습니다.');
  const c = await call(h, 'rapia_app_create', { root, customer: 'ACME', name: '매출정산', programIds: ['ZSD0100'] });
  assert.equal(c.result.isError, undefined, text(c)); assert.match(text(c), /Dev\/ACME-매출정산/);
  const f = await call(h, 'rapia_app_find', { root, query: 'ZSD0100' });
  assert.match(text(f), /Dev\/ACME-매출정산/); assert.match(text(f), /프로그램 ID: ZSD0100/);
  const r = await call(h, 'rapia_app_history', { root, folder: 'Dev/ACME-매출정산', title: '보류 해제 수정', what: 'Secret-What-123', why: '요청' });
  assert.equal(r.result.isError, undefined, text(r));
  const hist = fs.readFileSync(path.join(root, 'Dev', 'ACME-매출정산', 'HISTORY.md'), 'utf8');
  assert.ok(hist.includes('## 2026-11-23 보류 해제 수정'));
  assert.equal(h.spawnCount, 0);
  const ev = h.events().filter((e) => e.type === 'app_folder');
  assert.deepEqual(ev.map((e) => e.tool), ['rapia_app_find', 'rapia_app_create', 'rapia_app_find', 'rapia_app_history']);
  assert.equal(ev[1].folder, 'Dev/ACME-매출정산'); assert.equal(ev[3].folder, 'Dev/ACME-매출정산');
  assert.ok(ev.every((e) => typeof e.ok === 'boolean'));
  assert.equal(h.rawLog().includes('Secret-What-123'), false);
  assert.equal(h.rawLog().includes('보류 해제 수정'), false);
});

test('workspace tools: a refusal is an error answer and is logged as not ok', async () => {
  const h = await harness(); await h.init();
  const r = await call(h, 'rapia_app_create', { root: 'relative', customer: 'ACME', name: '매출정산', programIds: ['ZSD0100'] });
  assert.equal(r.result.isError, true);
  assert.equal(text(r), 'root는 작업 폴더의 절대 경로여야 하고, 그 폴더가 있어야 합니다.');
  const ev = h.events().filter((e) => e.type === 'app_folder');
  assert.equal(ev.length, 1); assert.equal(ev[0].ok, false);
});

test('initialize instructions: a request about a specific SAP program uses the workspace skill first', async () => {
  const h = await harness(); const i = await h.init();
  assert.ok(i.result.instructions.includes('workspace 스킬'));
  assert.ok(i.result.instructions.includes('change 스킬대로 변경 계획'));
  assert.ok(i.result.instructions.includes('[고객사]-환경-내용-날짜 이름을 확인받은 뒤에 옮기세요'));
  assert.ok(i.result.instructions.includes('Dev/'));
  for (const t of ['rapia_work_app', 'rapia_work_cts', 'rapia_work_names', 'rapia_app_file']) assert.ok(i.result.instructions.includes(t), t);
  assert.ok(i.result.instructions.includes('/rapia:onboarding'));
});
