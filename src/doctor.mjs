import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { dataPath } from './paths.mjs';
import { readJson, getSetting } from './store.mjs';
import { listSystems } from './systems.mjs';
import { setSecret, getSecret, deleteSecret, secretBackend } from './secrets.mjs';
import { isAuthBlocked } from './authguard.mjs';
import { resolveVsp, checkUpdate } from './vsp-manager.mjs';

const isWin = () => process.platform === 'win32';

/** Version of the previous vsp kept for rollback, or null. */
export function keptVspVersion() {
  try {
    const prev = dataPath('vsp', isWin() ? 'vsp.prev.exe' : 'vsp.prev');
    if (!fs.existsSync(prev)) return null;
    const v = readJson(dataPath('vsp', 'state.json'), {}).prevVersion;
    return typeof v === 'string' && v ? v : 'unknown';
  } catch {
    return null;
  }
}

function shellOut(command, timeout) {
  // Fixed command strings only. On Windows these are .cmd shims, so they need the shell.
  const r = spawnSync(command, { shell: true, encoding: 'utf8', windowsHide: true, timeout, cwd: os.tmpdir() });
  if (r.error || r.status !== 0) return null;
  const m = /\d+\.\d+\.\d+\S*/.exec(String(r.stdout ?? ''));
  return m ? m[0] : null;
}

function defaultRunOpenwiki() {
  return shellOut('openwiki --version', 10_000);
}

function defaultLatestOpenwiki() {
  return shellOut('npm view openwiki version', 15_000);
}

const errText = (e) => String(e?.message ?? e);

export async function doctorReport(deps = {}) {
  const lines = [];
  let ok = true;
  const add = (tag, text) => lines.push(`[${tag}] ${text}`);
  const check = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      add('주의', `${label}: 점검하지 못했습니다(${errText(e)})`);
    }
  };

  await check('Node', () => {
    const version = deps.nodeVersion ?? process.versions.node;
    const major = parseInt(String(version).split('.')[0], 10);
    if (major >= 20) add('OK', `Node v${version}`);
    else { ok = false; add('실패', `Node v${version}: 20 이상이 필요합니다.`); }
  });

  await check('vsp', async () => {
    const r = await (deps.resolveVsp ?? resolveVsp)(deps.vspDeps);
    if (r.error) {
      add('주의', `vsp: ${r.error}`);
      return;
    }
    add('OK', `vsp v${r.version} (${r.managed ? '관리 중인 사본' : '사용자 지정 파일'}) ${r.path}`);
    if (r.managed) {
      const u = await (deps.checkUpdate ?? checkUpdate)(deps.vspDeps);
      if (u?.updateAvailable) add('주의', `vsp 새 버전 v${u.latest}이 있습니다(현재 v${u.current}). 올리려면: rapia vsp update`);
      else if (u) add('OK', `vsp 최신 버전 v${u.latest}`);
    }
    const kept = keptVspVersion();
    if (kept) add('OK', `보관 중인 이전 vsp 버전: ${kept === 'unknown' ? '버전 미확인' : 'v' + kept}`);
  });

  let systems = [];
  await check('등록된 시스템', () => {
    systems = listSystems();
    add('OK', `등록된 시스템 ${systems.length}개`);
  });

  await check('비밀번호 확인', () => {
    const missing = [];
    const unreadable = [];
    for (const s of systems) {
      if (s.auth !== 'saml' && s.auth !== 'basic') continue;
      try {
        if (getSecret(s.id) === null) missing.push(s.name);
      } catch {
        unreadable.push(s.name);
      }
    }
    if (missing.length) add('주의', `비밀번호가 없는 시스템: ${missing.join(', ')} (rapia system set-password)`);
    if (unreadable.length) add('주의', `비밀번호를 읽지 못한 시스템: ${unreadable.join(', ')}`);
  });

  await check('쿠키 파일 확인', () => {
    const missing = systems.filter((s) => s.auth === 'cookie' && !fs.existsSync(s.cookieFile)).map((s) => s.name);
    if (missing.length) add('주의', `쿠키 파일이 없는 시스템: ${missing.join(', ')}`);
  });

  await check('로그인 잠금 확인', () => {
    const blocked = systems.filter((s) => isAuthBlocked(s.id)).map((s) => s.name);
    if (blocked.length) add('주의', `로그인 막힘(잠금 보호 중): ${blocked.join(', ')} (비번 확인 후 rapia system unblock)`);
  });

  await check('비밀번호 저장', () => {
    const backend = secretBackend() === 'dpapi' ? 'Windows 사용자 암호화(DPAPI)' : '사용자 전용 권한 파일';
    const id = crypto.randomBytes(4).toString('hex');
    let good = false;
    let why = '';
    try {
      setSecret(id, 'rapia-doctor-' + id);
      good = getSecret(id) === 'rapia-doctor-' + id;
      if (!good) why = '꺼낸 값이 다릅니다';
    } catch (e) {
      why = errText(e);
    } finally {
      try { deleteSecret(id); } catch { /* ignore */ }
    }
    if (good) add('OK', `비밀번호 저장 방식: ${backend}, 왕복 시험 통과`);
    else { ok = false; add('실패', `비밀번호 저장 방식: ${backend}, 왕복 시험 실패(${why})`); }
  });

  await check('로그', () => {
    let count = 0;
    try { count = fs.readdirSync(dataPath('logs')).filter((f) => /^\d{4}-\d{2}-\d{2}\.log$/.test(f)).length; } catch { /* no folder yet */ }
    let verbose = false;
    try { verbose = Boolean(getSetting('verboseLog')); } catch { /* default off */ }
    add('OK', `로그 폴더 ${dataPath('logs')} (날짜 파일 ${count}개, 자세한 로그 ${verbose ? '켜짐' : '꺼짐'})`);
  });

  await check('풀린 도구', () => {
    const list = getSetting('unblockedTools');
    if (Array.isArray(list) && list.length) add('주의', `풀려 있는 쓰기 도구: ${list.join(', ')} (rapia tools list)`);
  });

  await check('openwiki', async () => {
    let current = null;
    try { current = await (deps.runOpenwiki ?? defaultRunOpenwiki)(); } catch { current = null; }
    if (!current) {
      add('OK', 'openwiki: 설치 안 됨(선택 기능)');
      return;
    }
    add('OK', `openwiki ${current}`);
    let latest = null;
    try { latest = await (deps.latestOpenwiki ?? defaultLatestOpenwiki)(); } catch { latest = null; }
    if (latest && latest !== current) {
      add('주의', `openwiki 새 버전 ${latest}이 있습니다(현재 ${current}). 올리려면: npm install -g openwiki@latest`);
    }
  });

  return { lines, ok };
}
