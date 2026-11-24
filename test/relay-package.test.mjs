// CreatePackage on the main connection: the software component the system remembers is filled in for transportable
// packages; without one the call is refused instead of letting SAP answer with its error.
// CreatePackage is blocked by default (vsp sends no transport layer); these tests run with the block lifted.
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setSetting } from '../src/store.mjs';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';

let callsFile;
beforeEach(() => { callsFile = path.join(tempDir('rapia-pkg-'), 'calls.log'); });
afterEach(cleanupHarnesses);

const SC = 'ZCUSTOM_DEVELOPMENT';
const FILLED = `[RAPIA] 소프트웨어 컴포넌트 ${SC}을(를) 채워서 보냈습니다.`;
const UNKNOWN = '소프트웨어 컴포넌트를 모릅니다. 사용자에게 한 번만 물어(ADT에서 같은 상위 패키지 아래의 패키지를 열면 Transport Properties에 보입니다) rapia_system_save의 softwareComponent로 저장한 뒤 다시 시도하세요. 값을 지어내지 마세요.';
const NO_TRANSPORT = 'CTS 번호가 없습니다. 임의로 고르지 말고 사용자에게 "사용할 CTS가 있습니까?"라고 물으세요. 있으면 번호를 받아 transport 인자로 넘기고, 없으면 새 CTS의 설명을 받아 rapia_cts_create로 만든 뒤 그 번호를 넘기세요. 로컬($TMP) 오브젝트라면 transport에 "$TMP"를 넘기세요.';
const SAP_TEXT = '소프트웨어 컴포넌트를 입력하십시오(입력 도움말 사용).';
const TR = 'TSTK900001'; // a made-up transport request
// The new package names the tests create, registered like names the user confirmed (the work gate needs them).
const NEW_NAMES = ['ZPKG_NEW', 'ZPKG_TWO', '$ZLOCAL'].map((name) => ({ name, type: 'DEVC' }));

const env = (extra = {}) => ({
  FAKE_VSP_TOOLS: 'SearchObject,GetSource,CreatePackage', FAKE_VSP_TRANSPORT_TOOLS: 'CreatePackage', FAKE_VSP_CALLS: callsFile, ...extra,
});
const UNSUPPORTED = '패키지 생성은 RAPIA에서 지원하지 않습니다. vsp가 전송 계층을 보내지 못해 SAP가 거절합니다. 사용자에게 ADT에서 직접 만들어 달라고 요청하세요. 다른 방법으로 만들지 마세요.';
/** A harness with the default CreatePackage block lifted, like rapia tools unblock CreatePackage. */
const open = async (extra) => { const h = await harness(env(extra)); setSetting('unblockedTools', ['CreatePackage']); return h; };
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const pkgCalls = () => lines(callsFile).filter((c) => typeof c.name === 'string' && c.name.toLowerCase() === 'createpackage');
const connect = (h, system) => h.call('tools/call', { name: 'rapia_connect', arguments: { system } });
const pkgArgs = (extra = {}) => ({ name: 'ZPKG_NEW', description: 'made-up package', parent: 'ZPARENT', transport: TR, ...extra });
const createPackage = (h, args, name = 'CreatePackage') => h.call('tools/call', { name, arguments: args });
const savedEvents = (h) => h.events().filter((e) => e.type === 'software_component_saved');
const pkgEvents = (h) => h.events().filter((e) => e.type === 'tool_call' && String(e.tool).toLowerCase() === 'createpackage');
const lastText = (r) => r.result.content.at(-1).text;

test('CreatePackage is blocked by default: listed with the refusal text, refused without forwarding, for local packages too, until unblocked', async () => {
  const h = await harness(env()); await h.init(); h.addSystem({ name: 's', softwareComponent: SC }, 'pw');
  await connect(h, 's'); await h.declareWork(TR, NEW_NAMES);
  const listed = () => h.call('tools/list', {}).then((r) => r.result.tools.find((t) => t.name === 'CreatePackage'));
  assert.equal((await listed()).description.startsWith(`[RAPIA] ${UNSUPPORTED}`), true);
  for (const [name, args] of [['CreatePackage', pkgArgs()], ['createpackage', pkgArgs()], ['CreatePackage', { name: '$ZLOCAL', description: 'local', transport: '$TMP' }]]) {
    const r = await createPackage(h, args, name);
    assert.equal(r.result.isError, true); assert.equal(text(r), UNSUPPORTED);
  }
  assert.deepEqual(pkgCalls(), []);
  const ev = pkgEvents(h);
  assert.equal(ev.length, 3); assert.ok(ev.every((e) => e.ok === false && e.blocked === 'unsupported'));
  setSetting('unblockedTools', ['createpackage']);
  assert.equal((await listed()).description.includes('[RAPIA]'), false);
  const ok = await createPackage(h, pkgArgs());
  assert.equal(ok.result.isError, undefined, text(ok)); assert.equal(lastText(ok), FILLED);
});

test('software component: a call that gives one is forwarded unchanged and the value is learned on success, once', async () => {
  const h = await open(); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's'); await h.declareWork(TR, NEW_NAMES);
  const r = await createPackage(h, pkgArgs({ software_component: 'zcustom_development' }));
  assert.equal(r.result.isError, undefined, text(r));
  assert.deepEqual(pkgCalls()[0].args, pkgArgs({ software_component: 'zcustom_development' }));
  assert.equal(text(r).includes('[RAPIA] 소프트웨어 컴포넌트'), false);
  assert.equal(h.system('s').softwareComponent, SC);
  assert.deepEqual(savedEvents(h).map(({ system, saved }) => ({ system, saved })), [{ system: 's', saved: true }]);
  // Once known, a given value is still forwarded unchanged but does not replace the remembered one.
  const r2 = await createPackage(h, pkgArgs({ name: 'ZPKG_TWO', software_component: 'HOME' }));
  assert.equal(r2.result.isError, undefined, text(r2));
  assert.equal(pkgCalls()[1].args.software_component, 'HOME');
  assert.equal(h.system('s').softwareComponent, SC); assert.equal(savedEvents(h).length, 1);
});

test('software component: nothing is learned when the creation fails', async () => {
  const h = await open({ FAKE_VSP_PACKAGE_MODE: 'error' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's'); await h.declareWork(TR, NEW_NAMES);
  const r = await createPackage(h, pkgArgs({ software_component: SC }));
  assert.equal(r.result.isError, true);
  assert.equal(pkgCalls().length, 1);
  assert.equal('softwareComponent' in h.system('s'), false); assert.deepEqual(savedEvents(h), []);
});

test('software component: the remembered value is filled in and the answer says so', async () => {
  const h = await open(); await h.init(); h.addSystem({ name: 's', softwareComponent: SC }, 'pw');
  await connect(h, 's'); await h.declareWork(TR, NEW_NAMES);
  for (const given of [undefined, '', '   ']) {
    const args = given === undefined ? pkgArgs() : pkgArgs({ software_component: given });
    const r = await createPackage(h, args);
    assert.equal(r.result.isError, undefined, text(r));
    assert.deepEqual(pkgCalls().at(-1).args, { ...args, software_component: SC });
    assert.equal(lastText(r), FILLED);
    assert.equal(r.result.content.filter((c) => c.text === FILLED).length, 1);
  }
  assert.deepEqual(savedEvents(h), []);
  assert.ok(pkgEvents(h).every((e) => e.ok === true));
});

test('software component: a value saved after the connect is used at once', async () => {
  const h = await open(); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's'); await h.declareWork(TR, NEW_NAMES);
  await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 's', softwareComponent: SC } });
  const r = await createPackage(h, pkgArgs());
  assert.equal(r.result.isError, undefined, text(r));
  assert.equal(pkgCalls()[0].args.software_component, SC); assert.equal(lastText(r), FILLED);
});

test('software component: unknown value refuses without forwarding and logs one blocked tool_call', async () => {
  const h = await open(); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's'); await h.declareWork(TR, NEW_NAMES);
  const r = await createPackage(h, pkgArgs());
  assert.equal(r.result.isError, true); assert.equal(text(r), UNKNOWN);
  assert.equal(text(r).includes(SAP_TEXT), false);
  assert.deepEqual(pkgCalls(), []);
  const ev = pkgEvents(h);
  assert.equal(ev.length, 1); assert.equal(ev[0].ok, false); assert.equal(ev[0].blocked, 'software_component');
  assert.equal(ev[0].system, 's');
});

test('software component: local $ packages are forwarded exactly as before, never filled nor refused', async () => {
  for (const record of [{}, { softwareComponent: SC }]) {
    const h = await open(); await h.init(); h.addSystem({ name: 's', ...record }, 'pw');
    await connect(h, 's'); await h.declareWork('$TMP', NEW_NAMES);
    const r = await createPackage(h, { name: '$ZLOCAL', description: 'local', transport: '$TMP' });
    assert.equal(r.result.isError, undefined, text(r));
    // The CTS rule drops "$TMP" as before; nothing else changes.
    assert.deepEqual(pkgCalls().at(-1).args, { name: '$ZLOCAL', description: 'local' });
    assert.equal(text(r).includes('소프트웨어 컴포넌트'), false);
    assert.deepEqual(savedEvents(h), []);
    await h.close();
  }
});

test('software component: the tool name is compared ignoring case', async () => {
  const h = await open(); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's'); await h.declareWork(TR, NEW_NAMES);
  const refused = await createPackage(h, pkgArgs(), 'createpackage');
  assert.equal(text(refused), UNKNOWN); assert.deepEqual(pkgCalls(), []);
  await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 's', softwareComponent: SC } });
  const r = await createPackage(h, pkgArgs(), 'CREATEPACKAGE');
  assert.equal(r.result.isError, undefined, text(r));
  assert.equal(pkgCalls()[0].args.software_component, SC); assert.equal(lastText(r), FILLED);
});

test('software component: the earlier rules come first (CTS rule, read-only, secondary connection)', async () => {
  const h = await open(); await h.init();
  h.addSystem({ name: 's' }, 'pw'); h.addSystem({ name: 'p', env: 'prd', softwareComponent: SC }, 'pw');
  await connect(h, 's'); await h.declareWork(TR, NEW_NAMES);
  // No transport: the CTS refusal, not the software component one.
  const { transport: _t, ...noTransport } = pkgArgs();
  const r = await createPackage(h, noTransport);
  assert.equal(text(r), NO_TRANSPORT);
  assert.equal(pkgEvents(h).at(-1).blocked, 'no_transport');
  // The secondary connection still refuses it.
  const other = await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'p', tool: 'CreatePackage', arguments: pkgArgs() } });
  assert.equal(other.result.isError, true); assert.equal(text(other), '보조 조회로는 읽기 도구만 부를 수 있습니다.');
  // A read-only connection still refuses it, even with a remembered value.
  await connect(h, 'p');
  const ro = await createPackage(h, pkgArgs());
  assert.equal(text(ro), '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.');
  assert.deepEqual(pkgCalls(), []);
});

test('software component: rapia_system_save sets and clears it and refuses a bad one; rapia_status shows it when set', async () => {
  const h = await open(); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's'); await h.declareWork(TR, NEW_NAMES);
  const status = async () => text(await h.call('tools/call', { name: 'rapia_status', arguments: {} }));
  assert.equal((await status()).includes('소프트웨어 컴포넌트'), false);
  const set = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 's', softwareComponent: ' zcustom_development ' } });
  assert.match(text(set), /s 시스템을 고쳤습니다: softwareComponent/); assert.equal(h.system('s').softwareComponent, SC);
  assert.ok((await status()).split('\n').includes(`소프트웨어 컴포넌트: ${SC}`));
  const bad = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 's', softwareComponent: 'a-b' } });
  assert.equal(bad.result.isError, true); assert.match(text(bad), /소프트웨어 컴포넌트는 비우거나/); assert.equal(h.system('s').softwareComponent, SC);
  const clear = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 's', softwareComponent: '' } });
  assert.match(text(clear), /softwareComponent/); assert.equal(h.system('s').softwareComponent, '');
  assert.equal((await status()).includes('소프트웨어 컴포넌트'), false);
});

test('software component: rapia_system_save describes softwareComponent', async () => {
  const { OWN_TOOLS } = await import('../src/own-tools.mjs');
  const p = OWN_TOOLS.find((x) => x.name === 'rapia_system_save').inputSchema.properties.softwareComponent;
  assert.equal(p.type, 'string'); assert.ok(p.description.includes('빈 값이면 지웁니다'));
});
