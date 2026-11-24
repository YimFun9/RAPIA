// The work gate in the relay: app folder, CTS and new object names must be declared before a write reaches vsp,
// after every older guard. Also the declare tools, the history reminder and the state kept per relay process.
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';
import { setSetting } from '../src/store.mjs';
import { createWorkState, ctsValueOf, namesOf, createdObjectOf, searchLists, WORK_MSG } from '../src/work-gate.mjs';

let callsFile;
beforeEach(() => { callsFile = path.join(tempDir('rapia-gate-'), 'calls.log'); });
afterEach(cleanupHarnesses);

const TOOLS = 'SearchObject,GetSource,EditSource,WriteSource,ImportFromFile,Activate,GetTransport,SAP';
const env = (extra = {}) => ({ FAKE_VSP_TOOLS: TOOLS, FAKE_VSP_TRANSPORT_TOOLS: 'EditSource,WriteSource,ImportFromFile', FAKE_VSP_CALLS: callsFile, ...extra });
const call = (h, name, args = {}) => h.call('tools/call', { name, arguments: args });
const calls = (name) => (fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  .filter((c) => !name || c.name === name);
const toolCalls = (h) => h.events().filter((e) => e.type === 'tool_call');
const TR = 'ABCK900001';
const NOW = () => new Date(2026, 10, 23, 9, 0, 0).getTime();

async function connected(extra = {}, opts = {}) {
  const h = await harness(env(extra), opts); await h.init();
  h.addSystem({ name: 'd', sid: 'abc', sapUser: 'CB0000000001', transportTarget: '/XXX_ATO/' }, 'pw');
  h.addSystem({ name: 'e', sid: 'abe' }, 'pw');
  h.addSystem({ name: 'p', env: 'prd' }, 'pw');
  assert.match(text(await call(h, 'rapia_connect', { system: 'd' })), /연결됨/);
  return h;
}

/** A working folder with one app folder; returns { root, folder }. */
async function appFolder(h) {
  const root = tempDir('rapia-gate-root-');
  const r = await call(h, 'rapia_app_create', { root, customer: 'ACME', name: '매출정산', programIds: ['ZSD0100'] });
  assert.equal(r.result.isError, undefined, text(r));
  return { root, folder: 'Dev/ACME-매출정산' };
}

test('gate 1: a write before the app folder is declared is refused, logged and not forwarded', async () => {
  const h = await connected();
  for (const [tool, args] of [['EditSource', { object_url: '/x', transport: TR }], ['Activate', { object_url: '/x' }]]) {
    const r = await call(h, tool, args);
    assert.equal(r.result.isError, true); assert.equal(text(r), WORK_MSG.appUndeclared);
    assert.equal(toolCalls(h).pop().blocked, 'work_app');
  }
  assert.ok(text(await call(h, 'GetSource', { name: 'X' })).startsWith('GetSource ok')); // reads are not gated
  assert.deepEqual(calls('EditSource'), []); assert.deepEqual(calls('Activate'), []);
  assert.ok(WORK_MSG.appUndeclared.includes('rapia_app_find') && WORK_MSG.appUndeclared.includes('rapia_work_app'));
});

test('gate order: read-only and a missing transport keep their refusals before the gate', async () => {
  const h = await connected();
  const missing = await call(h, 'EditSource', { object_url: '/x' });
  assert.match(text(missing), /^CTS 번호가 없습니다/); assert.equal(toolCalls(h).pop().blocked, 'no_transport');
  await call(h, 'rapia_connect', { system: 'p' });
  const ro = await call(h, 'EditSource', { object_url: '/x', transport: TR });
  assert.equal(text(ro), '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.');
  assert.equal(toolCalls(h).pop().blocked, 'read_only');
  assert.equal(text(await call(h, 'SAP', {})), '범용 SAP 도구는 RAPIA에서 사용할 수 없습니다. 개별 도구를 사용하세요.');
});

test('gate 2 and 3: CTS undeclared, then a different CTS, are refused; the declared one passes in any case', async () => {
  const h = await connected();
  await call(h, 'rapia_work_app', { none: true });
  const u = await call(h, 'EditSource', { object_url: '/x', transport: TR });
  assert.equal(text(u), WORK_MSG.ctsUndeclared); assert.equal(toolCalls(h).pop().blocked, 'work_cts');
  assert.ok(WORK_MSG.ctsUndeclared.includes('사용할 CTS가 있습니까?'));
  // A tool without a transport argument needs only the app declaration.
  assert.match(text(await call(h, 'Activate', { object_url: '/x' })), /^Activate ok/);
  assert.match(text(await call(h, 'rapia_work_cts', { transport: ' abck900001 ' })), /ABCK900001/);
  const other = await call(h, 'EditSource', { object_url: '/x', transport: 'ABCK900002' });
  assert.equal(text(other), WORK_MSG.ctsMismatch('ABCK900002', TR)); assert.equal(toolCalls(h).pop().blocked, 'work_cts_mismatch');
  assert.match(text(await call(h, 'EditSource', { object_url: '/x', transport: 'abck900001' })), /^EditSource ok/);
  // $TMP is declared like a number and compared the same way.
  await call(h, 'rapia_work_cts', { transport: '$tmp' });
  assert.match(text(await call(h, 'EditSource', { object_url: '/x', transport: '$TMP' })), /^EditSource ok \{"object_url":"\/x"\}/);
  assert.equal(text(await call(h, 'EditSource', { object_url: '/x', transport: TR })), WORK_MSG.ctsMismatch(TR, '$TMP'));
  assert.equal(calls('EditSource').length, 2);
});

test('rapia_work_cts: needs a connected writable system and a request number or $TMP', async () => {
  const h = await harness(env()); await h.init();
  h.addSystem({ name: 'p', env: 'prd' }, 'pw'); h.addSystem({ name: 'd' }, 'pw');
  assert.equal(text(await call(h, 'rapia_work_cts', { transport: TR })), WORK_MSG.ctsNotConnected);
  await call(h, 'rapia_connect', { system: 'p' });
  assert.equal(text(await call(h, 'rapia_work_cts', { transport: TR })), WORK_MSG.ctsReadOnly);
  await call(h, 'rapia_connect', { system: 'd' });
  for (const bad of ['', 'ABC900001', 'ABCK90000', 'ABCK900001X', 7, '$TMPX']) {
    const r = await call(h, 'rapia_work_cts', { transport: bad });
    assert.equal(r.result.isError, true); assert.equal(text(r), WORK_MSG.ctsBad);
  }
  assert.match(text(await call(h, 'rapia_status')), /작업 CTS: 정하지 않음/);
});

test('rapia_work_app: a checked folder or none; both at once and a bad folder are refused; calling again replaces', async () => {
  const h = await connected();
  const { root, folder } = await appFolder(h);
  assert.equal(text(await call(h, 'rapia_work_app', { root, folder: 'Dev/없음' })), '앱 폴더가 없습니다: Dev/없음');
  assert.equal((await call(h, 'rapia_work_app', { root: 'relative', folder })).result.isError, true);
  assert.equal(text(await call(h, 'rapia_work_app', { root, folder, none: true })), WORK_MSG.appBoth);
  assert.match(text(await call(h, 'rapia_status')), /작업 앱 폴더: 정하지 않음/);
  assert.equal(text(await call(h, 'rapia_work_app', { root, folder })), `이 대화의 앱 폴더를 ${folder}(으)로 정했습니다.`);
  assert.match(text(await call(h, 'rapia_status')), /작업 앱 폴더: Dev\/ACME-매출정산/);
  await call(h, 'rapia_work_app', { none: true });
  assert.match(text(await call(h, 'rapia_status')), /작업 앱 폴더: 폴더 없이/);
  // rapia_app_create never declares by itself.
  const h2 = await connected();
  await appFolder(h2);
  assert.match(text(await call(h2, 'rapia_status')), /작업 앱 폴더: 정하지 않음/);
});

test('gate 4: a new object needs a registered name; an existing one passes once looked up and is cached', async () => {
  const h = await connected({ FAKE_VSP_SEARCH: 'ZCL_OTHER,zcl_exist' });
  await h.declareWork(TR);
  const ws = (name, extra = {}) => call(h, 'WriteSource', { object_type: 'CLAS', name, source: 'x', transport: TR, ...extra });
  const fresh = await ws('zcl_new');
  assert.equal(text(fresh), WORK_MSG.newName('ZCL_NEW', 'CLAS')); assert.equal(toolCalls(h).pop().blocked, 'work_new_name');
  // The lookup is an internal tool_call.
  const internal = toolCalls(h).filter((e) => e.internal === 'work_gate');
  assert.equal(internal.length, 1); assert.equal(internal[0].tool, 'SearchObject'); assert.equal(internal[0].write, false);
  assert.match(text(await ws('ZCL_EXIST')), /^WriteSource ok/);
  assert.match(text(await ws('zcl_exist')), /^WriteSource ok/);
  assert.equal(calls('SearchObject').length - 1, 2); // the probe, then one lookup per unknown name
  // Registered names pass without a lookup, in any case; registering adds.
  assert.equal(text(await call(h, 'rapia_work_names', { names: [{ name: ' zcl_new ', type: 'clas' }] })), '등록한 새 오브젝트 이름: ZCL_NEW (CLAS)');
  assert.equal(text(await call(h, 'rapia_work_names', { names: [{ name: 'ZCL_NEW', type: 'CLAS' }, { name: 'ZI_NEW_VIEW', type: 'DDLS' }] })), '등록한 새 오브젝트 이름: ZCL_NEW (CLAS), ZI_NEW_VIEW (DDLS)');
  assert.match(text(await ws('ZCL_NEW')), /^WriteSource ok/);
  assert.equal(calls('SearchObject').length - 1, 2);
  // EditSource never creates and skips the check; WriteSource is checked whatever mode or method say.
  await call(h, 'rapia_work_cts', { transport: TR });
  assert.match(text(await call(h, 'EditSource', { object_url: '/sap/bc/adt/oo/classes/zcl_unknown', transport: TR })), /^EditSource ok/);
  for (const extra of [{ mode: 'update' }, { mode: 'Update' }, { method: 'RUN' }, { object_type: 'PROG', method: 'x' }]) {
    assert.equal(text(await ws('ZCL_UNKNOWN', extra)), WORK_MSG.newName('ZCL_UNKNOWN', extra.object_type || 'CLAS'), JSON.stringify(extra));
  }
  assert.match(text(await ws('ZCL_EXIST', { mode: 'update', method: 'RUN' })), /^WriteSource ok/);
  // ImportFromFile names the object by the file name.
  assert.equal(text(await call(h, 'ImportFromFile', { file_path: 'C:\\src\\zcl_brand_new.clas.abap', transport: TR })), WORK_MSG.newName('ZCL_BRAND_NEW', 'CLAS'));
  assert.match(text(await call(h, 'ImportFromFile', { file_path: '/src/zcl_exist.clas.testclasses.abap', transport: TR })), /^ImportFromFile ok/);
});

test('gate 4: a failed or unreadable lookup refuses with the reason; a registered name still passes', async () => {
  for (const [mode, reason] of [['error', 'search failed: 500 Internal Server Error'], ['text', WORK_MSG.searchUnreadable]]) {
    const h = await connected({ FAKE_VSP_SEARCH: mode });
    await h.declareWork(TR);
    const args = { object_type: 'PROG', name: 'ZREPORT', source: 'x', transport: TR };
    const r = await call(h, 'WriteSource', args);
    assert.equal(text(r), WORK_MSG.lookupFailed('ZREPORT', reason, 'PROG'), mode);
    assert.equal(toolCalls(h).pop().blocked, 'work_lookup_failed');
    await call(h, 'rapia_work_names', { names: [{ name: 'zreport', type: 'prog' }] });
    assert.match(text(await call(h, 'WriteSource', args)), /^WriteSource ok/);
    await h.close();
  }
  // No SearchObject tool at all.
  const h = await connected({ FAKE_VSP_TOOLS: 'GetSource,WriteSource' });
  await h.declareWork(TR);
  assert.equal(text(await call(h, 'WriteSource', { object_type: 'PROG', name: 'ZR', source: 'x', transport: TR })), WORK_MSG.lookupFailed('ZR', WORK_MSG.searchMissing, 'PROG'));
});

test('rapia_work_names: each entry is { name, type }; a malformed entry refuses the whole call', async () => {
  const h = await harness(); await h.init();
  const ok = { name: 'ZCL_A', type: 'CLAS' };
  const bad = [[], 'ZCL_A', [ok, { name: 'bad name', type: 'CLAS' }], [ok, { name: '', type: 'CLAS' }], [{ name: 'x'.repeat(41), type: 'CLAS' }],
    [{ name: 'ZCL*', type: 'CLAS' }], [7], ['ZCL_A'], [{ name: 'ZCL_A' }], [{ name: 'ZCL_A', type: 'CDS' }], [{ name: 'ZCL_A', type: 'CL AS' }], [{ name: 'ZCL_A', type: 7 }]];
  for (const names of bad) {
    const r = await call(h, 'rapia_work_names', { names });
    assert.equal(r.result.isError, true, JSON.stringify(names));
  }
  // A bare name tells the caller the entry shape; a type that is not an ADT code names the usual codes.
  assert.equal(text(await call(h, 'rapia_work_names', { names: ['ZCL_A'] })), WORK_MSG.entryBad);
  assert.ok(WORK_MSG.entryBad.includes('{ "name": "ZR_ORDER", "type": "DDLS" }'));
  assert.equal(text(await call(h, 'rapia_work_names', { names: [{ name: 'ZCL_A', type: 'CDS' }] })), WORK_MSG.typeBad('CDS'));
  for (const s of ['DDLS', 'BDEF', 'CLAS', 'TABL']) assert.ok(WORK_MSG.typeBad('CDS').includes(s), s);
  assert.match(text(await call(h, 'rapia_status')), /등록한 새 오브젝트 이름: 없음/);
  assert.equal(text(await call(h, 'rapia_work_names', { names: [{ name: '/ACME/CL_A', type: 'clas' }, { name: '$ZPKG', type: 'DEVC' }] })), '등록한 새 오브젝트 이름: /ACME/CL_A (CLAS), $ZPKG (DEVC)');
});

test('state: another system or a disconnect clears CTS and names and keeps the app; the same system keeps them', async () => {
  const h = await connected();
  await h.declareWork(TR, [{ name: 'ZCL_A', type: 'CLAS' }]);
  await call(h, 'rapia_connect', { system: 'd' }); // the same system again
  let s = text(await call(h, 'rapia_status'));
  assert.match(s, /작업 CTS: ABCK900001/); assert.match(s, /등록한 새 오브젝트 이름: ZCL_A \(CLAS\)/);
  await call(h, 'rapia_connect', { system: 'e' });
  s = text(await call(h, 'rapia_status'));
  assert.match(s, /작업 CTS: 정하지 않음/); assert.match(s, /등록한 새 오브젝트 이름: 없음/); assert.match(s, /작업 앱 폴더: 폴더 없이/);
  await call(h, 'rapia_work_cts', { transport: TR }); await call(h, 'rapia_work_names', { names: [{ name: 'ZCL_B', type: 'CLAS' }] });
  await call(h, 'rapia_disconnect');
  s = text(await call(h, 'rapia_status'));
  assert.match(s, /작업 CTS: 정하지 않음/); assert.match(s, /등록한 새 오브젝트 이름: 없음/); assert.match(s, /작업 앱 폴더: 폴더 없이/);
});

test('rapia_cts_create declares the created number, but not when SAP reports another target', async () => {
  const h = await connected({ FAKE_VSP_GET_TARGET: '/XXX_ATO/' });
  await call(h, 'rapia_work_app', { none: true });
  const r = await call(h, 'rapia_cts_create', { description: 'x', package: 'ZPKG' });
  assert.ok(r.result.content.some((c) => c.text.includes('[RAPIA] 이 작업의 CTS를 TSTK900042(으)로 정했습니다.')), text(r));
  assert.match(text(await call(h, 'rapia_status')), /작업 CTS: TSTK900042/);
  assert.match(text(await call(h, 'EditSource', { object_url: '/x', transport: 'TSTK900042' })), /^EditSource ok/);

  const h2 = await connected({ FAKE_VSP_GET_TARGET: '/OTHER_ATO/' });
  const r2 = await call(h2, 'rapia_cts_create', { description: 'x', package: 'ZPKG' });
  assert.match(text(r2), /\[RAPIA 경고\] 요청한 대상/);
  assert.equal(text(r2).includes('이 작업의 CTS를'), false);
  assert.match(text(await call(h2, 'rapia_status')), /작업 CTS: 정하지 않음/);
});

test('pending writes: counted while the app is a folder, reminded, and reset by a history entry for that folder', async () => {
  const h = await connected({}, { now: NOW });
  const { root, folder } = await appFolder(h);
  await call(h, 'rapia_work_app', { root, folder });
  await call(h, 'rapia_work_cts', { transport: TR });
  const w1 = await call(h, 'EditSource', { object_url: '/x', transport: TR });
  assert.equal(w1.result.content.at(-1).text, WORK_MSG.pending(1));
  assert.equal(WORK_MSG.pending(1), '[RAPIA] 작업이 끝나면 rapia_app_history로 이력을 기록하세요 (기록하지 않은 쓰기 1건).');
  // A refused or failed write does not count.
  await call(h, 'EditSource', { object_url: '/x', transport: 'ABCK900009' });
  const w2 = await call(h, 'Activate', { object_url: '/x' });
  assert.equal(w2.result.content.at(-1).text, WORK_MSG.pending(2));
  let s = text(await call(h, 'rapia_status'));
  assert.match(s, /기록하지 않은 쓰기: 2건/); assert.ok(s.includes(WORK_MSG.pending(2)));
  // Replacing the declaration keeps the count.
  await call(h, 'rapia_work_app', { root, folder });
  assert.ok(text(await call(h, 'rapia_connect', { system: 'd' })).includes(WORK_MSG.pending(2)));
  // A history entry for another folder does not reset; for the declared folder it does.
  await call(h, 'rapia_app_create', { root, customer: 'ACME', name: '다른앱', programIds: [] });
  await call(h, 'rapia_app_history', { root, folder: 'Dev/ACME-다른앱', title: 't', what: 'w', why: 'y' });
  assert.match(text(await call(h, 'rapia_status')), /기록하지 않은 쓰기: 2건/);
  await call(h, 'rapia_app_history', { root, folder: 'dev\\acme-매출정산', title: 't', what: 'w', why: 'y' });
  s = text(await call(h, 'rapia_status'));
  assert.match(s, /기록하지 않은 쓰기: 0건/); assert.equal(s.includes('[RAPIA] 작업이 끝나면'), false);
  const w3 = await call(h, 'EditSource', { object_url: '/x', transport: TR });
  assert.equal(w3.result.content.at(-1).text, WORK_MSG.pending(1));
  assert.ok(text(await call(h, 'rapia_disconnect')).includes(WORK_MSG.pending(1)));
});

test('pending writes: not counted when working without a folder', async () => {
  const h = await connected();
  await h.declareWork(TR);
  const w = await call(h, 'EditSource', { object_url: '/x', transport: TR });
  assert.equal(w.result.content.at(-1).text, '[RAPIA] 대상 시스템: d (ABC/100)');
  assert.match(text(await call(h, 'rapia_status')), /기록하지 않은 쓰기: 0건/);
});

test('rapia_app_file through the relay: moves the file and logs only the folder', async () => {
  const h = await harness({}, { now: NOW }); await h.init();
  const { root, folder } = await appFolder(h);
  const src = path.join(root, 'in.xlsx'); fs.writeFileSync(src, 'DATA');
  const r = await call(h, 'rapia_app_file', { root, folder, source: src, env: 'dev', content: '자재 목록' });
  assert.equal(text(r), 'in.xlsx -> Dev/ACME-매출정산/data/[ACME]-DEV-자재 목록-2026-11-23.xlsx');
  const ev = h.events().filter((e) => e.type === 'app_folder').pop();
  assert.equal(ev.tool, 'rapia_app_file'); assert.equal(ev.folder, folder); assert.equal(h.rawLog().includes('자재 목록'), false);
});

test('work-gate helpers', () => {
  const w = createWorkState();
  assert.equal(w.app, null); assert.equal(w.cts, null); assert.equal(w.pending, 0);
  assert.equal(ctsValueOf(' abck900001 '), 'ABCK900001'); assert.equal(ctsValueOf('$tmp'), '$TMP'); assert.equal(ctsValueOf('x'), null);
  assert.deepEqual(namesOf([{ name: ' a_b ', type: 'ddls' }]), { entries: [{ name: 'A_B', type: 'DDLS' }] });
  assert.deepEqual(namesOf([{ name: 'a b', type: 'DDLS' }]), { error: WORK_MSG.nameBad('a b') });
  assert.deepEqual(namesOf(['A_B']), { error: WORK_MSG.entryBad }); assert.deepEqual(namesOf([]), { error: WORK_MSG.namesEmpty });
  assert.deepEqual(createdObjectOf('EditSource', { name: 'X' }), { creates: false, name: null, type: null });
  assert.deepEqual(createdObjectOf('CreateTable', { name: 'ztab' }), { creates: true, name: 'ZTAB', type: 'TABL' });
  assert.deepEqual(createdObjectOf('CreatePackage', { name: '$zpkg' }), { creates: true, name: '$ZPKG', type: 'DEVC' });
  assert.deepEqual(createdObjectOf('WriteSource', {}), { creates: true, name: null, type: null });
  assert.deepEqual(createdObjectOf('WriteSource', { name: 'zr_x', object_type: 'bdef', mode: 'update', method: 'm' }), { creates: true, name: 'ZR_X', type: 'BDEF' });
  // CloneObject's new object is target_name (the real schema: object_type, source_name, target_name, package).
  assert.deepEqual(createdObjectOf('CloneObject', { object_type: 'CLAS', source_name: 'ZCL_OLD', target_name: 'zcl_copy', package: 'ZP' }),
    { creates: true, name: 'ZCL_COPY', type: 'CLAS' });
  assert.deepEqual(createdObjectOf('CloneObject', { name: 'ZCL_A' }), { creates: true, name: null, type: null });
  for (const t of ['DeployZip', 'InstallDummyTest', 'InstallAbapGit']) assert.deepEqual(createdObjectOf(t, { package: '$X' }), { creates: true, name: null, type: null });
  // ImportFromFile: type from the file kind, abapGit # namespaces, function modules named by the module.
  const imp = (f) => createdObjectOf('ImportFromFile', { file_path: f });
  assert.deepEqual(imp('C:\\src\\#acme#cl_x.clas.abap'), { creates: true, name: '/ACME/CL_X', type: 'CLAS' });
  assert.deepEqual(imp('/s/zcl_x.clas.testclasses.abap'), { creates: true, name: 'ZCL_X', type: 'CLAS' });
  assert.deepEqual(imp('/s/zfg_orders.fugr.z_order_read.abap'), { creates: true, name: 'Z_ORDER_READ', type: 'FUNC' });
  assert.deepEqual(imp('/s/z_order_read.func.abap'), { creates: true, name: 'Z_ORDER_READ', type: 'FUNC' });
  assert.deepEqual(imp('/s/zfg_orders.fugr.abap'), { creates: true, name: 'ZFG_ORDERS', type: 'FUGR' });
  assert.deepEqual(imp('/s/zr_order.bdef.asbdef'), { creates: true, name: 'ZR_ORDER', type: 'BDEF' });
  assert.deepEqual(imp('/s/zr_order.ddls.asddls'), { creates: true, name: 'ZR_ORDER', type: 'DDLS' });
  assert.deepEqual(imp('/s/zrep.prog.abap'), { creates: true, name: 'ZREP', type: 'PROG' });
  // Search hits: top-level entries only, type compared when both sides know it.
  assert.equal(searchLists('[{"name":"ZCL_A"}]', 'ZCL_A'), true);
  assert.equal(searchLists('Found: [{"name":"ZCL_AB"}]', 'ZCL_A'), false);
  assert.equal(searchLists('[]', 'ZCL_A'), false);
  assert.equal(searchLists('nothing', 'ZCL_A'), null);
  assert.equal(searchLists('[{"name":"ZR_ORDER","type":"DDLS/DF"}]', 'ZR_ORDER', 'BDEF'), false);
  assert.equal(searchLists('[{"name":"ZR_ORDER","type":"BDEF/BDO"}]', 'ZR_ORDER', 'BDEF'), true);
  assert.equal(searchLists('[{"name":"ZR_ORDER","type":"DDLS/DF"}]', 'ZR_ORDER', null), true);
  assert.equal(searchLists('[{"name":"ZR_ORDER"}]', 'ZR_ORDER', 'BDEF'), true); // no type on the hit: name only
  assert.equal(searchLists('{"results":[{"object":{"name":"ZPKG"}}]}', 'ZPKG'), false); // nested names never count
  assert.equal(searchLists('{"results":[{"name":"ZPKG","type":"DEVC/K"}]}', 'ZPKG', 'DEVC'), true);
  assert.equal(searchLists('[{"name":"Z_FM","type":"FUGR/FF"}]', 'Z_FM', 'FUNC'), true);
  assert.equal(searchLists('[{"name":"Z_FM","type":"FUGR/FF"}]', 'Z_FM', 'FUGR'), false);
  assert.equal(searchLists('[{"name":"ZFG","type":"FUGR/F"}]', 'ZFG', 'FUNC'), false);
  assert.equal(searchLists('"text"', 'ZCL_A'), null);
});

test('fix I-1: CloneObject (when unblocked) is checked by target_name; a creating tool without a name and without a transport is refused', async () => {
  const h = await connected({ FAKE_VSP_TOOLS: 'SearchObject,GetSource,CloneObject,DeployZip', FAKE_VSP_TRANSPORT_TOOLS: '', FAKE_VSP_SEARCH: 'ZCL_SOURCE' });
  setSetting('unblockedTools', ['CloneObject', 'DeployZip']);
  await h.declareWork();
  const clone = (target) => call(h, 'CloneObject', { object_type: 'CLAS', source_name: 'ZCL_SOURCE', target_name: target, package: 'ZPKG' });
  assert.equal(text(await clone('ZCL_COPY')), WORK_MSG.newName('ZCL_COPY', 'CLAS'));
  assert.equal(toolCalls(h).pop().blocked, 'work_new_name');
  await call(h, 'rapia_work_names', { names: [{ name: 'ZCL_COPY', type: 'CLAS' }] });
  assert.match(text(await clone('ZCL_COPY')), /^CloneObject ok/);
  const noName = await call(h, 'CloneObject', { object_type: 'CLAS', source_name: 'ZCL_SOURCE', package: 'ZPKG' });
  assert.equal(text(noName), WORK_MSG.nameUnknown('CloneObject')); assert.equal(toolCalls(h).pop().blocked, 'work_name_unknown');
  assert.equal(text(await call(h, 'DeployZip', { source: 'abapgit-standalone', package: '$ZGIT' })), WORK_MSG.nameUnknown('DeployZip'));
  assert.equal(calls('CloneObject').length, 1); assert.deepEqual(calls('DeployZip'), []);
});

test('fix I-3: a new BDEF named like its existing root DDLS is refused; the cache is kept per type', async () => {
  const h = await connected({ FAKE_VSP_SEARCH: 'ZR_ORDER:DDLS/DF' });
  await h.declareWork(TR);
  const ws = (type) => call(h, 'WriteSource', { object_type: type, name: 'ZR_ORDER', source: 'x', transport: TR });
  assert.match(text(await ws('DDLS')), /^WriteSource ok/);
  assert.equal(text(await ws('BDEF')), WORK_MSG.newName('ZR_ORDER', 'BDEF'));
  assert.match(text(await ws('DDLS')), /^WriteSource ok/);
  assert.equal(calls('SearchObject').length - 1, 2); // DDLS looked up once (then cached), BDEF once
  assert.equal(text(await call(h, 'ImportFromFile', { file_path: 'C:\\s\\zr_order.bdef.asbdef', transport: TR })), WORK_MSG.newName('ZR_ORDER', 'BDEF'));
});

test('names are registered with their type: a name confirmed for a CDS view does not pass a behavior definition of the same name', async () => {
  const h = await connected({ FAKE_VSP_SEARCH: 'ZCL_OTHER' });
  await h.declareWork(TR, [{ name: 'ZR_NEW', type: 'DDLS' }]);
  const ws = (type) => call(h, 'WriteSource', { object_type: type, name: 'ZR_NEW', source: 'x', transport: TR });
  assert.match(text(await ws('DDLS')), /^WriteSource ok/);
  const r = await ws('BDEF');
  assert.equal(text(r), WORK_MSG.newName('ZR_NEW', 'BDEF', ['DDLS'])); assert.equal(toolCalls(h).pop().blocked, 'work_new_name');
  assert.ok(text(r).includes('ZR_NEW (BDEF)') && text(r).includes('DDLS 종류로만 등록'), text(r));
  assert.equal(calls('WriteSource').length, 1);
  await call(h, 'rapia_work_names', { names: [{ name: 'zr_new', type: 'bdef' }] });
  assert.match(text(await ws('BDEF')), /^WriteSource ok/);
  assert.match(text(await call(h, 'rapia_status')), /등록한 새 오브젝트 이름: ZR_NEW \(DDLS\), ZR_NEW \(BDEF\)/);
});

test('a creating tool whose type cannot be told passes when the name is registered under any type', async () => {
  const h = await connected({ FAKE_VSP_TOOLS: 'SearchObject,CreateThing', FAKE_VSP_TRANSPORT_TOOLS: 'CreateThing', FAKE_VSP_SEARCH: 'ZCL_OTHER' });
  await h.declareWork(TR);
  const mk = () => call(h, 'CreateThing', { name: 'ZTHING', transport: TR });
  assert.equal(text(await mk()), WORK_MSG.newName('ZTHING', null));
  await call(h, 'rapia_work_names', { names: [{ name: 'ZTHING', type: 'TABL' }] });
  assert.match(text(await mk()), /^CreateThing ok/);
});

test('fix M-1: rapia_cts_create keeps an already declared, different CTS and says so', async () => {
  const h = await connected({ FAKE_VSP_GET_TARGET: '/XXX_ATO/' });
  await h.declareWork(TR);
  const r = await call(h, 'rapia_cts_create', { description: 'x', package: 'ZPKG' });
  assert.ok(text(r).includes(WORK_MSG.ctsKept(TR, 'TSTK900042')), text(r));
  assert.equal(text(r).includes('이 작업의 CTS를 TSTK900042(으)로 정했습니다'), false);
  assert.match(text(await call(h, 'rapia_status')), /작업 CTS: ABCK900001/);
  // Declared $TMP is also a different CTS.
  await call(h, 'rapia_work_cts', { transport: '$TMP' });
  assert.ok(text(await call(h, 'rapia_cts_create', { description: 'y', package: 'ZPKG' })).includes(WORK_MSG.ctsKept('$TMP', 'TSTK900042')));
});

test('existence check reads the real vsp answer shapes: capitalised keys, and the text null for no hits', () => {
  const hit = JSON.stringify([{ URI: '/sap/bc/adt/oo/classes/zcl_a', Type: 'CLAS/OC', Name: 'ZCL_A', PackageName: 'ZPKG', Description: '', ResponsiblePro: '' }], null, 2);
  assert.equal(searchLists(hit, 'ZCL_A', 'CLAS'), true);
  assert.equal(searchLists(hit, 'ZCL_A', 'DDLS'), false);
  assert.equal(searchLists('null', 'ZCL_A', 'CLAS'), false); // no hits, not an unreadable answer
  assert.equal(searchLists('{"warnings":[],"results":[{"name":"ZCL_A"}]}', 'ZCL_A'), true); // a hit after an empty list
});

test('existence check: answer shapes seen on a real system (same name in several types, truncated answer, include)', () => {
  const three = JSON.stringify([{ Type: 'BDEF/BDO', Name: 'ZR_A' }, { Type: 'DDLS/DF', Name: 'ZR_A' }, { Type: 'STOB/DO', Name: 'ZR_A' }]);
  assert.equal(searchLists(three, 'ZR_A', 'BDEF'), true);
  assert.equal(searchLists(three, 'ZR_A', 'DDLS'), true);
  assert.equal(searchLists(three, 'ZR_A', 'SRVD'), false);
  assert.equal(searchLists(JSON.stringify({ results: [{ Type: 'TABL/DT', Name: 'ZT_A' }], truncated: 'showing 1, and there are more' }), 'ZT_A', 'TABL'), true);
  assert.equal(searchLists(JSON.stringify([{ Type: 'PROG/I', Name: 'ZI_A' }]), 'ZI_A', 'INCL'), true);
  assert.equal(searchLists(JSON.stringify([{ Type: 'PROG/I', Name: 'ZI_A' }]), 'ZI_A', 'PROG'), false);
  assert.equal(searchLists(JSON.stringify([{ Type: 'PROG/P', Name: 'ZP_A' }]), 'ZP_A', 'PROG'), true);
});
