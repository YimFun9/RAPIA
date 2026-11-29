import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isMainModule } from './is-main.mjs';
import { t, tl, lang, langSet, setLang } from './i18n/index.mjs';
import { dataPath } from './paths.mjs';
import { getSetting, setSetting } from './store.mjs';
import {
  listSystems, findSystem, upsertSystem, removeSystem, validateSystem, maskUser,
  exportSystems, importSystems, previewImport, rejectedExtraArgs, extraArgsMessage,
  canonicalExtraArgs, findSimilarSystem, nameProblems, renameSystem, envShown, restoreSystem, removeSystemById,
  nameInCommand, nameNote, nameCharProblems, normalizeEnv, defaultCookieFile, isConfirmed, confirmedInvalid,
} from './systems.mjs';
import { setSecretAsync, deleteSecret, secretBackend, hasSecret } from './secrets.mjs';
import { clearAuthFailures, isAuthBlocked } from './authguard.mjs';
import { createLogger, readEvents, formatEvent } from './log.mjs';
import { BLOCKED_TOOLS } from './guards.mjs';
import { resolveVsp, checkUpdate, installVsp, updateVsp, rollbackVsp, keptVspVersion } from './vsp-manager.mjs';
import { migratePermissions, detectIndent } from './permissions.mjs';
import { doctorReport } from './doctor.mjs';
import { ask, askHidden, isAbort, markBusy } from './prompt.mjs';
import { withProgress, width } from './progress.mjs';
import { selectCookies, writeCookieFile, hostOf, realClipboard, sessionIdentity } from './cookie-paste.mjs';
import { browserLogin, hasLoggedIn, pruneProfiles } from './browser-login.mjs';
import {
  ensureShim, shimDir, pathHasDir, withDirAdded, withDirRemoved, realPathSetup, registryHasShimDir,
} from './shim.mjs';

export const USAGE = [
  '사용법: rapia <명령> [인자]',
  '',
  '시스템',
  '  rapia system list                              등록된 시스템 목록',
  '  rapia system add                               시스템 등록 또는 갱신(같은 이름이면 갱신)',
  '  rapia system edit [번호|이름]                   항목을 골라 하나씩 고치기(이름 바꾸기 포함)',
  '  rapia system set-password <번호|이름>           비밀번호 등록(가려진 입력)',
  '  rapia system cookie <번호|이름>                 브라우저에서 Copy한 쿠키를 클립보드에서 읽어 저장',
  '  rapia system login <번호|이름>                  브라우저 창을 열어 로그인하고 그 세션을 쿠키로 저장',
  '  rapia system set-url <번호|이름> <https://...>  주소 변경(같은 실행에서 비번 다시 입력)',
  '  rapia system readonly <번호|이름> on|off        읽기 전용 켜기/끄기',
  '  rapia system options <번호|이름> [-- <옵션...>]  vsp 추가 옵션 보기/저장(-- 뒤가 비면 비움)',
  '      쓸 수 있는 옵션: --allowed-packages <패키지>, --block-free-sql, --disallowed-ops <글자>',
  '  rapia system unblock <번호|이름>                로그인 막힘 해제',
  '  rapia system remove <번호|이름>                 시스템과 비밀번호 삭제',
  '  rapia system export <파일>                      시스템 목록 내보내기(비번 제외)',
  '  rapia system import <파일>                      내보낸 파일 가져오기',
  '  rapia system import-mcp <.mcp.json 경로>        기존 .mcp.json에서 시스템 후보 가져오기',
  '',
  '권한',
  '  rapia permissions migrate <settings.json 경로> [--apply]   기존 abap-adt 권한을 플러그인 이름으로 복사',
  '  rapia tools list                                쓰기 도구 차단 상태',
  '  rapia tools unblock <도구 이름>                 차단된 도구 풀기',
  '  rapia tools block <도구 이름>                   도구 다시 막기',
  '  rapia tools show-before-connect on|off          연결 전에도 vsp 도구 목록 보이기(Cursor 등)',
  '',
  '보호를 풀거나 비번과 설정을 바꾸는 명령은 사용자가 터미널에서 직접 실행해야 합니다.',
  '',
  'vsp',
  '  rapia vsp status                                vsp 위치, 버전, 최신 버전',
  '  rapia vsp install                               vsp 내려받아 설치',
  '  rapia vsp update                                vsp 업데이트(이전 버전 보관)',
  '  rapia vsp rollback                              보관된 이전 버전으로 되돌리기',
  '',
  '기록과 점검',
  '  rapia log [--today] [--all] [--errors] [--writes] [--system <이름>] [--limit <수>]',
  '  rapia log verbose on|off                        자세한 로그 켜기/끄기',
  '  rapia doctor                                    환경 점검',
  '',
  '설정',
  '  rapia setup path [--remove]                     rapia 명령 폴더를 사용자 PATH에 등록(또는 빼기)',
  '  rapia setup language [kor|en]   화면 언어 보기 또는 정하기',
].join('\n');

const WARN_URL = '주소를 바꾸면 비번을 다시 입력해 새 주소로 보내게 됩니다. 새 주소가 맞습니까? (yes 입력)';
const WARN_UNBLOCK_TOOL = '이 도구는 CTS를 지정할 수 없는 쓰기 도구입니다. 정말 풉니까? (yes 입력)';
const WARN_UNBLOCK_PACKAGE = '패키지 생성은 vsp가 전송 계층을 보내지 못해 막아 둔 도구입니다. vsp가 고쳐진 것을 확인했습니까? (yes 입력)';
const COOKIES_CLEARED = '주소가 바뀌어 저장된 쿠키를 지웠습니다. rapia system cookie 또는 rapia system login으로 다시 받으세요.';
const COOKIE_HEADER = '# Netscape HTTP Cookie File\n';
/** A suggested command with the system's name in it (a placeholder for an older name with command characters). */
const quoted = (name) => `"${nameInCommand(name)}"`;
const WARN_VSP_DOWNLOAD = 'vsp를 GitHub(oisee/vibing-steampunk)에서 내려받습니다. 계속합니까? (yes 입력)';
const RECONNECT_NOTE = '이미 연결된 세션에는 다시 연결한 뒤에 적용됩니다.';
const TTY_ONLY = '이 명령은 사용자가 터미널에서 직접 실행해야 합니다.';

/**
 * Commands that lift a protection or change secrets. They run only when the input is a real terminal (io.isTTY),
 * so an agent's shell, which is not one, cannot run them even by piping answers in.
 */
function needsTerminal(argv) {
  const [cmd, sub, ...rest] = argv;
  switch (cmd) {
    case 'system':
      return ['add', 'edit', 'set-password', 'cookie', 'login', 'set-url', 'readonly', 'unblock', 'remove', 'import', 'import-mcp'].includes(sub)
        || (sub === 'options' && rest.includes('--'));
    case 'tools': return sub === 'unblock';
    case 'vsp': return ['install', 'update', 'rollback'].includes(sub);
    case 'permissions': return sub === 'migrate' && rest.includes('--apply');
    case 'log': return sub === 'verbose' && String(rest[0] ?? '').toLowerCase() === 'on';
    case 'setup': return sub === 'path';
    default: return false;
  }
}

class Usage extends Error {}
const usage = () => new Usage('usage');

function makeCtx(io, deps) {
  const secrets = [];
  const vspDeps = { ...(io.env ? { env: io.env } : {}), ...(deps.vsp ?? {}) };
  let logger = null;
  return {
    io,
    deps,
    vspDeps,
    secrets,
    out: (text = '') => io.output.write(text + '\n'),
    log: (type, fields) => {
      if (!logger) logger = createLogger({ secrets: () => secrets });
      logger.event(type, { by: 'cli', ...fields });
    },
    async yes(question) {
      return (await ask(question + ' ', io)).trim().toLowerCase() === 'yes';
    },
    /** Store a password (PowerShell on Windows: slow) with the progress indicator. deps.setSecret replaces it in tests. */
    saveSecret(id, value, binding) {
      return withProgress(io, '비밀번호를 저장하는 중', () => (deps.setSecret ?? setSecretAsync)(id, value, binding));
    },
  };
}

function needSystem(ctx, ref) {
  if (!ref) throw usage();
  const s = findSystem(ref);
  if (!s) ctx.out(`시스템을 찾을 수 없습니다: ${ref}`);
  return s;
}

function secretNotice(ctx) {
  if (secretBackend() === 'file') {
    ctx.out(`이 환경에서는 비번이 사용자 전용 권한의 파일에 보관됩니다: ${dataPath('secrets')}`);
  }
}

async function askPasswordTwice(ctx) {
  const a = await askHidden('비밀번호: ', ctx.io);
  const b = await askHidden('비밀번호 다시 입력: ', ctx.io);
  if (a !== b) return { mismatch: true };
  if (a) ctx.secrets.push(a);
  return { value: a };
}

// ---------- system ----------

/** The numbered one-line descriptions of the registered systems (login ids masked), as system list prints them. */
const LIST_HEAD = ['번호', '이름', '고객사', '환경', '시스템', '인증', '사용자', '쓰기', '상태'];

/** One table row per system, as cell texts. The number is the one rapia_systems and /rapia:connect use. */
function listRows(systems) {
  return systems.map((s, i) => {
    let blocked = false;
    try { blocked = isAuthBlocked(s.id); } catch { /* ignore */ }
    const sid = String(s.sid || '').toUpperCase();
    return [
      String(i + 1),
      s.name,
      s.customer || '-',
      envShown(s.env) || '-',
      sid ? `${sid}/${s.client}` : String(s.client || '-'),
      s.auth || '-',
      // The mask ends in an ellipsis whose width differs between terminals: three dots keep the columns straight.
      s.auth === 'cookie' ? '-' : ((maskUser(s.user) || '-').replace(/…/g, '...')),
      s.readOnly === false ? '쓰기 가능' : '읽기 전용',
      [blocked ? '로그인 막힘' : '', isConfirmed(s) ? '' : '확인 전'].filter(Boolean).join(', '),
    ];
  });
}

/**
 * The registered systems as a table: a header, a rule and one line per system, columns padded to the widest cell
 * (Hangul counts two columns). Line ends carry no padding.
 */
function listLines(systems) {
  const rows = [LIST_HEAD, ...listRows(systems)];
  const widths = LIST_HEAD.map((_, c) => Math.max(...rows.map((r) => width(r[c]))));
  const line = (cells) => cells.map((cell, c) => cell + ' '.repeat(widths[c] - width(cell))).join('  ').replace(/\s+$/, '');
  const rule = widths.map((w) => '-'.repeat(w)).join('  ');
  return [line(rows[0]), rule, ...rows.slice(1).map(line)];
}

function systemList(ctx) {
  const systems = listSystems();
  if (systems.length === 0) {
    ctx.out('등록된 시스템이 없습니다. rapia system add 로 등록하세요.');
    return 0;
  }
  for (const line of listLines(systems)) ctx.out(line);
  return 0;
}

const KEEP_OR_CLEAR = '(비우면 유지, - 입력 시 지움)';

// A record that passes validateSystem: one field at a time is put into it to check an answer right when it is typed.
const VALID_SAMPLE = Object.freeze({ name: 'x', url: 'https://x', client: '000', env: 'dev', auth: 'cookie', cookieFile: 'x', user: 'x', readOnly: true });
const fieldProblems = (key, value) => validateSystem({ ...VALID_SAMPLE, [key]: value });
// A wrong answer is asked again this many times at most; after that the final check refuses the whole record.
const FIELD_TRIES = 3;

/** Empty a cookie file to its header line: the address changed, so its cookies belong to the old address (M-8). */
function clearCookieFile(ctx, system) {
  const file = system.cookieFile;
  try {
    writeCookieFile(file, COOKIE_HEADER);
    ctx.out(COOKIES_CLEARED);
    const others = cookieFileSharers(system);
    if (others.length) ctx.out(`같은 쿠키 파일을 쓰는 다른 시스템(${others.map((o) => o.name).join(', ')})의 쿠키도 지워졌습니다.`);
  } catch (err) {
    ctx.out(`쿠키 파일을 비우지 못했습니다: ${file} (${err?.code ?? '오류'}). 직접 비우고 rapia system cookie 또는 rapia system login으로 다시 받으세요.`);
  }
}

/** The line for a rollback that itself failed: nothing may be claimed as unchanged (review 3, I-2). */
const rollbackFailed = (name) => `되돌리지 못했습니다. 저장된 값이 일부 바뀌었을 수 있으니 rapia system edit ${quoted(name)}으로 확인하세요.${nameNote(name)}`;

/** Remove the browser profiles no registered system maps to (after a remove or a customer change). Never throws. */
function prune() {
  try { pruneProfiles(listSystems()); } catch { /* the folder stays; README says where it is */ }
}

const pathKey = (p) => {
  const r = path.resolve(String(p));
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/**
 * Before cookies are written to s.cookieFile: when other registered cookie systems use the same file, they are named
 * and a typed yes is needed. Returns true when writing may go on.
 */
/** The other registered cookie systems that use the same cookie file as s ([] when the registry cannot be read). */
function cookieFileSharers(s) {
  try {
    return listSystems().filter((o) => o.id !== s.id && o.auth === 'cookie' && o.cookieFile && pathKey(o.cookieFile) === pathKey(s.cookieFile));
  } catch {
    return [];
  }
}

async function confirmSharedCookieFile(ctx, s) {
  const others = cookieFileSharers(s);
  if (others.length === 0) return true;
  ctx.out(`이 쿠키 파일은 다른 시스템도 씁니다: ${others.map((o) => o.name).join(', ')}`);
  if (await ctx.yes('덮어쓰면 그 시스템의 쿠키도 바뀝니다. 덮어쓸까요? (yes 입력)')) return true;
  ctx.out('저장하지 않았습니다.');
  return false;
}

async function systemAdd(ctx) {
  const io = ctx.io;
  const field = async (label, current, fallback = '', shownAs) => {
    const shown = current || fallback;
    const label2 = shown ? ` [${shownAs ?? shown}]` : '';
    const answer = (await ask(`${label}${label2}: `, io)).trim();
    return answer || shown;
  };
  // Like field, but a value that fails the check for its key is reported and asked again at once.
  // normalize: how the answer is stored. shownAs: how the current value appears in the prompt.
  const checked = async (key, label, current, fallback = '', normalize = (v) => v, shownAs = (v) => v) => {
    let value = '';
    for (let i = 0; i < FIELD_TRIES; i += 1) {
      value = normalize(await field(label, current, fallback, shownAs(current || fallback)));
      const problems = fieldProblems(key, value);
      if (problems.length === 0) break;
      ctx.out(problems.join('\n'));
    }
    return value;
  };
  // The user sees what is registered before choosing a name.
  const registered = listSystems();
  if (registered.length === 0) ctx.out('등록된 시스템이 없습니다.');
  else {
    ctx.out('등록된 시스템:');
    for (const line of listLines(registered)) ctx.out(line);
  }
  // The name is checked when typed: an existing name (even an older one with command characters) updates that
  // system; a new one must not be digits only or contain command characters, and is asked again otherwise.
  let name = '';
  let existing = null;
  for (let i = 0; ; i += 1) {
    name = (await ask('이름: ', io)).trim();
    if (!name) { ctx.out('이름이 비어 있습니다.'); return 1; }
    existing = registered.find((s) => s.name === name) ?? null;
    if (existing) break;
    // An existing name typed with another case or spacing (an older name included) goes to the question below.
    if (findSimilarSystem(name)) break;
    const problems = nameProblems(name).filter((p) => !p.startsWith('같은 이름의 시스템'));
    if (problems.length === 0) break;
    ctx.out(problems.join('\n'));
    if (i + 1 >= FIELD_TRIES) { ctx.out('아무것도 저장하지 않았습니다.'); return 1; }
  }
  if (!existing) {
    // A name that differs only by letter case or whitespace is most likely a typo for an existing system.
    const similar = findSimilarSystem(name);
    if (similar) {
      const answer = (await ask(`비슷한 이름의 시스템 "${similar.name}"이(가) 있습니다. 새로 등록할까요? (yes 입력, 아니면 기존 시스템을 갱신하려면 그 이름을 그대로 입력) `, io)).trim();
      if (answer === similar.name) {
        existing = similar;
        name = similar.name;
      } else if (answer.toLowerCase() === 'yes') {
        const problems = nameProblems(name);
        if (problems.length > 0) { ctx.out(problems.join('\n')); ctx.out('아무것도 저장하지 않았습니다.'); return 1; }
      } else {
        ctx.out('취소했습니다.');
        return 1;
      }
    }
  }
  if (existing) ctx.out(`기존 시스템 "${existing.name}"을(를) 갱신합니다. 항목을 비워 두면 현재 값을 유지합니다.`);
  // Updating does not confirm a system registered from the conversation (the credential commands do).
  if (existing && !isConfirmed(existing)) ctx.out('이 시스템은 아직 확인 전입니다. 비밀번호나 쿠키를 등록할 때 확인합니다.');
  // The optional fields: empty keeps the current value, a single - clears it (and is never stored).
  const optional = async (labelNew, labelExisting, current) => {
    const label = existing ? `${labelExisting} ${KEEP_OR_CLEAR}` : labelNew;
    const answer = (await ask(`${label}${current ? ` [${current}]` : ''}: `, io)).trim();
    if (answer === '-') return '';
    return answer || current || '';
  };
  const e = existing ?? {};
  const customer = await optional('고객사', '고객사', e.customer);
  const env = await checked('env', '환경 (개발 DEV / 품질 QA / 운영 PRD)', e.env, 'dev', normalizeEnv, envShown);
  const url = await checked('url', '주소 (https://...)', e.url);
  const client = await checked('client', '클라이언트 (숫자 3자리, 예: 100)', e.client);
  const sid = await checked('sid', '시스템 ID (영문과 숫자 3자, 예: ABC, 비워도 됨)', e.sid);
  const language = (await checked('language', '언어', e.language, 'KO')).toUpperCase();
  // Accepted in any case, stored lower case, checked when typed.
  const auth = await checked('auth', '인증 방식 (saml/basic/cookie)', e.auth, 'saml', (v) => v.toLowerCase());

  let user = existing?.user ?? '';
  let cookieFile = existing?.auth === 'cookie' ? existing.cookieFile : '';
  const passwordNeeded = auth === 'saml' || auth === 'basic';
  if (passwordNeeded) {
    user = await field('아이디', user, '', maskUser(user));
  } else if (auth === 'cookie') {
    cookieFile = await field('쿠키 파일 위치 (비우면 기본 위치)', cookieFile);
  }
  // The SAP user id that owns the tasks of transports RAPIA creates (not the login id).
  const sapUser = (await optional('SAP 사용자 ID (CTS 소유자, 모르면 비워 둠)', 'SAP 사용자 ID (CTS 소유자)', existing?.sapUser)).toUpperCase();
  // The transport target new transports are created for (stored as given).
  const transportTarget = await optional('CTS 대상 (예: /XXX_ATO/, 모르면 비워 둠)', 'CTS 대상 (예: /XXX_ATO/)', existing?.transportTarget);
  // Not asked: package creation is blocked by default, so the software component is only kept when it is already
  // there (system edit and rapia_system_save can still set it).
  const softwareComponent = existing?.softwareComponent ?? '';

  // A writable system whose environment becomes QA or PRD turns read-only (R2).
  const envLocked = Boolean(existing) && env !== existing.env && (env === 'qa' || env === 'prd') && existing.readOnly === false;
  // Validate before asking for the password, so a typo does not cost two password entries.
  const cand = {
    name, customer, env, url, client, sid, language, auth, user, cookieFile: cookieFile || 'pending', sapUser, transportTarget,
    softwareComponent,
    readOnly: existing ? existing.readOnly || envLocked : env !== 'dev',
    extraArgs: existing ? existing.extraArgs : [],
  };
  const problems = validateSystem(cand);
  if (problems.length > 0) {
    ctx.out(problems.join('\n'));
    ctx.out('아무것도 저장하지 않았습니다.');
    return 1;
  }
  const urlChanged = Boolean(existing) && cand.url.replace(/\/+$/, '') !== existing.url;
  if (urlChanged) {
    ctx.out(`주소 변경: ${existing.url} -> ${cand.url.replace(/\/+$/, '')}`);
    if (!(await ctx.yes(WARN_URL))) { ctx.out('취소했습니다. 아무것도 저장하지 않았습니다.'); return 1; }
  }

  // The stored password is bound to the address and user: when either changes it must be entered again.
  const rebind = Boolean(existing) && passwordNeeded
    && (cand.url.replace(/\/+$/, '') !== existing.url || user !== existing.user);
  let password = '';
  if (passwordNeeded) {
    if (rebind) ctx.out('주소나 아이디가 바뀌어 비번을 다시 입력해야 합니다.');
    else if (existing) ctx.out('비밀번호를 바꾸지 않으려면 빈 값을 두 번 입력하세요.');
    const pw = await askPasswordTwice(ctx);
    if (pw.mismatch) { ctx.out('비밀번호가 서로 다릅니다. 아무것도 저장하지 않았습니다.'); return 1; }
    password = pw.value;
    if (!password && (!existing || rebind)) { ctx.out('비밀번호가 비어 있습니다. 아무것도 저장하지 않았습니다.'); return 1; }
  }

  const input = { name, customer, env, url, client, sid, language, auth };
  if (passwordNeeded) input.user = user;
  if (auth === 'cookie') input.cookieFile = cookieFile || dataPath('cookies', 'pending.txt');
  // Leaving cookie auth: the record no longer names the cookie file (the file itself stays and is named below).
  else if (existing?.auth === 'cookie') input.cookieFile = '';
  // An existing value cleared with - is saved as empty.
  if (sapUser || existing?.sapUser) input.sapUser = sapUser;
  if (transportTarget || existing?.transportTarget) input.transportTarget = transportTarget;
  if (softwareComponent || existing?.softwareComponent) input.softwareComponent = softwareComponent;
  if (envLocked) input.readOnly = true;
  const r = upsertSystem(input, { allowProtected: true });
  let system = r.system;
  const changed = [...r.changed];
  let createdCookieFile = null;

  // All-or-nothing from here on: any failure puts the registry back exactly as it was (R8). Returns false when the
  // registry could not be put back.
  const rollback = () => {
    let ok = true;
    try {
      if (r.created) removeSystemById(system.id);
      else restoreSystem(existing);
    } catch { ok = false; }
    if (createdCookieFile) { try { fs.rmSync(createdCookieFile, { force: true }); } catch { /* an empty file stays */ } }
    return ok;
  };
  try {
    if (auth === 'cookie' && !cookieFile) {
      const file = defaultCookieFile(system.id);
      fs.mkdirSync(dataPath('cookies'), { recursive: true });
      if (!fs.existsSync(file)) { fs.writeFileSync(file, '', { mode: 0o600 }); createdCookieFile = file; }
      system = upsertSystem({ name: system.name, cookieFile: file }, { allowProtected: true }).system;
      if (!changed.includes('cookieFile')) changed.push('cookieFile');
    }
  } catch (err) {
    const restored = rollback();
    ctx.out(`쿠키 파일을 준비하지 못했습니다: ${err.message}`);
    ctx.out(restored ? '아무것도 저장하지 않았습니다.' : rollbackFailed(name));
    return 1;
  }

  if (password) {
    try {
      await ctx.saveSecret(system.id, password, { url: system.url, user: system.user });
      changed.push('password');
    } catch (err) {
      const restored = rollback();
      ctx.out(`비밀번호를 저장하지 못했습니다: ${err.message}`);
      ctx.out(restored ? '아무것도 저장하지 않았습니다.' : rollbackFailed(name));
      return 1;
    }
  }
  if (r.created || changed.length > 0) {
    ctx.log('system_saved', { system: system.name, created: r.created, changed });
  }
  ctx.out(`${r.created ? '등록했습니다' : '갱신했습니다'}: ${system.name}${system.readOnly ? ' (읽기 전용)' : ''}`);
  if (envLocked) ctx.out(`환경이 ${envShown(env)}로 바뀌어 읽기 전용으로 설정했습니다. 쓰기를 허용하려면 rapia system readonly ${quoted(system.name)} off를 실행하세요.${nameNote(system.name)}`);
  // The auth method changed: what belonged to the old one is not left as if it were still used.
  if (existing && existing.auth !== auth) {
    if ((existing.auth === 'saml' || existing.auth === 'basic') && auth === 'cookie') {
      try { deleteSecret(system.id); ctx.out('인증 방식이 바뀌어 저장된 비밀번호를 지웠습니다.'); } catch { ctx.out('저장된 비밀번호를 지우지 못했습니다. rapia doctor로 확인하세요.'); }
    }
    if (existing.auth === 'cookie' && existing.cookieFile) ctx.out(`쿠키 파일은 지우지 않았습니다: ${existing.cookieFile}`);
  }
  if (urlChanged && existing.auth === 'cookie' && auth === 'cookie') clearCookieFile(ctx, system);
  if (existing && (existing.customer || '') !== (system.customer || '')) prune();
  if (auth === 'cookie') ctx.out(`쿠키 파일 위치: ${system.cookieFile}`);
  if (auth === 'cookie') ctx.out(`브라우저에서 이 시스템에 로그인하고 쿠키 확장 프로그램의 Copy를 누른 뒤 rapia system cookie ${quoted(system.name)}을 실행하면 이 파일에 저장됩니다.${nameNote(system.name)}`);
  if (password) secretNotice(ctx);
  return 0;
}

const CONFIRM_QUESTION = '이 시스템은 대화에서 등록됐습니다. 주소와 환경이 맞습니까? (yes 입력)';
const IMPORTED_NEW_NOTE = '가져온 새 시스템은 터미널에서 비밀번호나 쿠키를 등록할 때 주소와 환경을 확인한 뒤 쓰기 가능이 됩니다.';

/**
 * What a credential command (set-password, cookie, login) shows before it takes anything: the system may have been
 * made by the agent. The writable state is the one the system has once it is confirmed.
 */
function showTarget(ctx, s, cookieSid = '') {
  ctx.out(`시스템: ${s.name}`);
  ctx.out(`주소: ${s.url}`);
  ctx.out(`클라이언트: ${s.client || '없음'}`);
  // A SID read from the cookies (no SID registered) is shown as such, so the user sees whose session it is.
  if (cookieSid) ctx.out(`시스템 ID: ${cookieSid} (쿠키에서 확인)`);
  else ctx.out(`시스템 ID: ${s.sid ? String(s.sid).toUpperCase() : '없음'}`);
  ctx.out(`환경: ${envShown(s.env)}`);
  ctx.out(`인증 방식: ${s.auth}`);
  ctx.out(s.readOnly === false ? '쓰기 가능' : '읽기 전용');
}

/** True when s is confirmed, or the user typed yes to the confirmation question (s itself is not changed here). */
async function confirmedByUser(ctx, s) {
  if (isConfirmed(s)) return true;
  return ctx.yes(CONFIRM_QUESTION);
}

/**
 * Save what a credential command learned besides the credential: confirmed (when the user just confirmed) and, for
 * cookies, the SID a session cookie carries when none is registered (O2). Never throws; a failure is said.
 * @param {{ sid?: string }} [extra]
 */
function saveConfirmation(ctx, s, extra = {}) {
  const input = { name: s.name };
  if (!isConfirmed(s)) input.confirmed = true;
  if (extra.sid) input.sid = extra.sid;
  if (Object.keys(input).length === 1) return;
  try {
    upsertSystem(input, { allowProtected: true });
  } catch (err) {
    ctx.out(`등록 정보를 갱신하지 못했습니다: ${err.message}`);
    return;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: Object.keys(input).filter((k) => k !== 'name') });
  if (extra.sid) ctx.out(`시스템 ID를 쿠키에서 확인해 저장했습니다: ${extra.sid}`);
  if (input.confirmed) ctx.out(`시스템을 확인했습니다. 이제 등록된 대로(${s.readOnly === false ? '쓰기 가능' : '읽기 전용'}) 연결됩니다.`);
}

/**
 * The confirmation of an unconfirmed cookie system without a registered SID, asked after its cookies were read: the
 * screen again, now with the SID the session cookies carry. False (and `취소했습니다.`) unless the user typed yes.
 */
async function confirmAfterCookies(ctx, s, picked) {
  showTarget(ctx, s, sidFromCookies(s, picked.sessionNames));
  if (await ctx.yes(CONFIRM_QUESTION)) return true;
  ctx.out('취소했습니다.');
  return false;
}

/** The one SID the stored session cookies carry for this client, when the system has none registered; else ''. */
function sidFromCookies(s, sessionNames) {
  if (s.sid) return '';
  const sids = new Set();
  for (const n of sessionNames || []) {
    const found = sessionIdentity(n);
    if (found && (!s.client || found.client === s.client)) sids.add(found.sid);
  }
  return sids.size === 1 ? [...sids][0] : '';
}

async function systemSetPassword(ctx, args) {
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  // The user sees where the password will be sent before typing it (the system may have been made by the agent).
  showTarget(ctx, s);
  if (!(await confirmedByUser(ctx, s))) { ctx.out('취소했습니다.'); return 1; }
  const pw = await askPasswordTwice(ctx);
  if (pw.mismatch) { ctx.out('비밀번호가 서로 다릅니다. 저장하지 않았습니다.'); return 1; }
  try {
    await ctx.saveSecret(s.id, pw.value, { url: s.url, user: s.user });
  } catch (err) {
    ctx.out(`비밀번호를 저장하지 못했습니다: ${err.message}`);
    return 1;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: ['password'] });
  ctx.out(`비밀번호를 저장했습니다: ${s.name} (로그인 막힘도 풀렸습니다)`);
  saveConfirmation(ctx, s);
  secretNotice(ctx);
  return 0;
}

const COOKIE_HOW = '브라우저에서 이 시스템 화면을 연 채로 쿠키 확장 프로그램의 Copy를 누른 뒤 다시 실행하세요.';

/**
 * Store cookies copied from a logged-in browser for a cookie-auth system: from the clipboard, or from a file the
 * user exported. Only the cookies of this system are kept, a login session cookie must be among them, and session
 * cookies that name another system or client are dropped (the copy is refused when no session of this system is
 * left). Values are never printed or logged. Once cookie lines were read from the clipboard it is emptied, also when
 * nothing is stored. deps.clipboard = { read, clear } replaces the real clipboard (tests).
 */
async function systemCookie(ctx, args) {
  if (args.length > 2) throw usage();
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  if (s.auth !== 'cookie') {
    ctx.out(`${s.name}은(는) 쿠키 방식이 아닙니다(인증 방식: ${s.auth}). 쿠키 방식으로 쓰려면 rapia system add로 인증 방식을 cookie로 다시 등록하세요.`);
    return 1;
  }
  showTarget(ctx, s);
  // Unconfirmed and no SID registered: the question waits until the cookies are read, so the screen can show the SID
  // the session really belongs to. Nothing is stored before the yes.
  const askLater = !isConfirmed(s) && !s.sid;
  if (!askLater && !(await confirmedByUser(ctx, s))) { ctx.out('취소했습니다.'); return 1; }
  if (!(await confirmSharedCookieFile(ctx, s))) return 1;
  const file = args[1];
  const clipboard = file ? null : (ctx.deps.clipboard === undefined ? realClipboard() : ctx.deps.clipboard);
  let text;
  if (file) {
    try { text = fs.readFileSync(file, 'utf8'); } catch { ctx.out(`파일을 읽지 못했습니다: ${file}`); return 1; }
  } else {
    if (!clipboard) {
      ctx.out(`이 환경에서는 클립보드를 읽을 수 없습니다. 쿠키를 파일로 내보낸 뒤 rapia system cookie ${quoted(s.name)} <파일>로 실행하세요.${nameNote(s.name)}`);
      return 1;
    }
    try { text = await withProgress(ctx.io, '클립보드를 읽는 중', async () => clipboard.read()); }
    catch (err) { ctx.out(err?.message ?? String(err)); return 1; }
  }
  const emptyClipboard = async () => {
    if (!clipboard) return;
    try {
      await withProgress(ctx.io, '클립보드를 비우는 중', async () => clipboard.clear());
      ctx.out('클립보드를 비웠습니다.');
    } catch {
      ctx.out('클립보드를 비우지 못했습니다. 다른 것을 한 번 복사해 쿠키가 남지 않게 하세요.');
    }
  };
  const picked = selectCookies(text, s);
  if (!picked.ok) {
    const where = file ? '파일' : '클립보드';
    if (picked.reason === 'none') ctx.out(`${where}에 쿠키가 없습니다. ${COOKIE_HOW}`);
    else if (picked.reason === 'other_site') ctx.out(`${where}의 쿠키가 이 시스템(${hostOf(s.url)})의 것이 아닙니다(복사된 사이트: ${picked.domains.join(', ')}). ${COOKIE_HOW}`);
    else if (picked.reason === 'no_session') ctx.out(`로그인 세션 쿠키(SAP_SESSIONID_...)가 없습니다. 브라우저에서 이 시스템에 로그인한 뒤 다시 복사하세요.`);
    else ctx.out(`쿠키가 다른 시스템의 것입니다(쿠키: ${picked.found.sid}/${picked.found.client}, 등록: ${String(s.sid || '-').toUpperCase()}/${s.client}).`);
    ctx.out('저장하지 않았습니다.');
    // Cookie lines were read (only "none" had none): they do not stay in the clipboard.
    if (picked.reason !== 'none') await emptyClipboard();
    return 1;
  }
  // The values must never reach a log line.
  for (const c of picked.cookies) if (c.value) ctx.secrets.push(c.value);
  if (askLater && !(await confirmAfterCookies(ctx, s, picked))) { await emptyClipboard(); return 1; }
  try {
    writeCookieFile(s.cookieFile, picked.text);
  } catch (err) {
    ctx.out(`쿠키 파일에 쓰지 못했습니다: ${s.cookieFile} (${err?.code ?? '오류'})`);
    await emptyClipboard();
    return 1;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: ['cookie'] });
  ctx.out(`쿠키 ${picked.cookies.length}개를 저장했습니다(세션: ${picked.sessionNames.join(', ')}).`);
  if (picked.dropped && picked.dropped.length) ctx.out(`다른 시스템이나 클라이언트의 세션 쿠키는 저장하지 않았습니다: ${picked.dropped.join(', ')}`);
  ctx.out(`쿠키 파일: ${s.cookieFile}`);
  saveConfirmation(ctx, s, { sid: sidFromCookies(s, picked.sessionNames) });
  await emptyClipboard();
  ctx.out(RECONNECT_NOTE);
  return 0;
}

/** The lines naming files a browser login could not remove (the session cache holds a session). */
function leftoverLines(ctx, r) {
  for (const p of Array.isArray(r && r.leftovers) ? r.leftovers : []) ctx.out(`지우지 못한 파일이 있습니다. 직접 지우세요: ${p}`);
}

/**
 * Sign in through a browser window vsp opens (second factor included) and store the captured session as the
 * system's cookie file. Cookie systems only: the system keeps connecting as a cookie system afterwards.
 * deps.browserLogin replaces the real run (tests).
 */
async function systemLogin(ctx, args) {
  if (args.length !== 1) throw usage();
  // Profiles of systems that are gone (or whose customer changed) are removed first.
  prune();
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  if (s.auth !== 'cookie') {
    ctx.out(`${s.name}은(는) 쿠키 방식이 아닙니다(인증 방식: ${s.auth}). 브라우저 로그인은 인증 방식이 cookie인 시스템에서만 씁니다. rapia system add로 다시 등록하세요.`);
    return 1;
  }
  showTarget(ctx, s);
  // Unconfirmed and no SID registered: the question waits until the cookies are read, so the screen can show the SID
  // the session really belongs to. Nothing is stored before the yes.
  const askLater = !isConfirmed(s) && !s.sid;
  if (!askLater && !(await confirmedByUser(ctx, s))) { ctx.out('취소했습니다.'); return 1; }
  if (!(await confirmSharedCookieFile(ctx, s))) return 1;
  const vsp = await withProgress(ctx.io, 'vsp를 확인하는 중', () => resolveVsp(ctx.vspDeps));
  if (vsp.error) { ctx.out(vsp.error); return 1; }
  ctx.out('브라우저 창이 열리면 그 창에서 로그인하세요(2단계 인증 포함). 최대 10분 기다립니다.');
  let usedBefore = false;
  try { usedBefore = hasLoggedIn(s); } catch { /* a fresh login */ }
  if (usedBefore) ctx.out('이전 로그인이 남아 있으면 창 없이 끝납니다. 창이 필요하면 1분쯤 뒤에 열립니다.');
  const run = ctx.deps.browserLogin ?? browserLogin;
  const r = await withProgress(ctx.io, '브라우저 로그인을 기다리는 중', async () => run(s, { vspPath: vsp.path }));
  if (!r.ok) {
    if (r.reason === 'busy') { ctx.out('이 고객사의 브라우저 로그인이 이미 진행 중입니다. 끝난 뒤 다시 실행하세요.'); return 1; }
    if (r.reason === 'host') {
      ctx.out('로그인한 주소가 등록된 주소와 다릅니다. 저장하지 않았습니다.');
      leftoverLines(ctx, r);
      return 1;
    }
    if (r.reason === 'timeout') ctx.out('시간 안에 로그인이 끝나지 않았습니다. 다시 실행하세요.');
    else if (r.reason === 'start') ctx.out(`브라우저 로그인을 시작하지 못했습니다(${r.detail}).`);
    else if (r.reason === 'no_session') ctx.out('로그인된 세션을 받지 못했습니다. 다시 실행하세요.');
    else ctx.out(`브라우저 로그인이 실패했습니다${r.detail ? `: ${r.detail}` : '.'}`);
    ctx.out('저장하지 않았습니다.');
    leftoverLines(ctx, r);
    return 1;
  }
  leftoverLines(ctx, r);
  const picked = selectCookies(r.text, s);
  if (!picked.ok) {
    if (picked.reason === 'other_system') ctx.out(`로그인한 시스템이 등록 정보와 다릅니다(로그인: ${picked.found.sid}/${picked.found.client}, 등록: ${String(s.sid || '-').toUpperCase()}/${s.client}).`);
    else ctx.out('로그인 세션 쿠키(SAP_SESSIONID_...)를 받지 못했습니다. 다시 실행하세요.');
    ctx.out('저장하지 않았습니다.');
    return 1;
  }
  // The values must never reach a log line.
  for (const c of picked.cookies) if (c.value) ctx.secrets.push(c.value);
  if (askLater && !(await confirmAfterCookies(ctx, s, picked))) return 1;
  try {
    writeCookieFile(s.cookieFile, picked.text);
  } catch (err) {
    ctx.out(`쿠키 파일에 쓰지 못했습니다: ${s.cookieFile} (${err?.code ?? '오류'})`);
    return 1;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: ['cookie'], by_login: true });
  ctx.out(`로그인했습니다. 쿠키 ${picked.cookies.length}개를 저장했습니다(세션: ${picked.sessionNames.join(', ')}).`);
  ctx.out(`쿠키 파일: ${s.cookieFile}`);
  saveConfirmation(ctx, s, { sid: sidFromCookies(s, picked.sessionNames) });
  ctx.out(RECONNECT_NOTE);
  return 0;
}

async function systemSetUrl(ctx, args) {
  if (!args[0] || !args[1]) throw usage();
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  const next = args[1].trim().replace(/\/+$/, '');
  if (next === s.url) { ctx.out('주소가 이미 같습니다.'); return 0; }
  const problems = validateSystem({ ...s, url: next });
  if (problems.length > 0) { ctx.out(problems.join('\n')); return 1; }
  ctx.out(`현재 주소: ${s.url}`);
  ctx.out(`새 주소: ${next}`);
  if (!(await ctx.yes(WARN_URL))) { ctx.out('취소했습니다.'); return 1; }
  // The stored password is bound to the old address: it is entered again in the same run.
  let password = '';
  if (s.auth === 'saml' || s.auth === 'basic') {
    ctx.out('주소가 바뀌면 비번을 다시 입력해야 합니다.');
    const pw = await askPasswordTwice(ctx);
    if (pw.mismatch) { ctx.out('비밀번호가 서로 다릅니다. 아무것도 저장하지 않았습니다.'); return 1; }
    if (!pw.value) { ctx.out('비밀번호가 비어 있습니다. 아무것도 저장하지 않았습니다.'); return 1; }
    password = pw.value;
  }
  upsertSystem({ name: s.name, url: next }, { allowProtected: true });
  const changed = ['url'];
  if (password) {
    try {
      await ctx.saveSecret(s.id, password, { url: next, user: s.user });
      changed.push('password');
    } catch (err) {
      // The record goes back exactly as it was before this command (R8).
      let restored = true;
      try { restoreSystem(s); } catch { restored = false; }
      ctx.out(`비밀번호를 저장하지 못했습니다: ${err.message}`);
      ctx.out(restored ? '아무것도 저장하지 않았습니다.' : rollbackFailed(s.name));
      return 1;
    }
  }
  ctx.log('system_saved', { system: s.name, created: false, changed });
  ctx.out('주소를 바꿨습니다.');
  if (s.auth === 'cookie') clearCookieFile(ctx, s);
  if (password) secretNotice(ctx);
  return 0;
}

// ---------- system edit ----------

// guarded: the identity fields whose change needs a typed yes after old -> new is shown.
// optional: a single - clears the value (it is never stored as -).
const EDIT_FIELDS = [
  { n: 1, key: 'name', label: '이름' },
  { n: 2, key: 'customer', label: '고객사', optional: true },
  { n: 3, key: 'env', label: '환경' },
  { n: 4, key: 'url', label: '주소', guarded: true },
  { n: 5, key: 'client', label: '클라이언트', guarded: true },
  { n: 6, key: 'sid', label: '시스템 ID', guarded: true, optional: true },
  { n: 7, key: 'language', label: '언어' },
  { n: 8, key: 'user', label: '아이디' },
  { n: 9, key: 'password', label: '비밀번호' },
  { n: 10, key: 'sapUser', label: 'SAP 사용자 ID', optional: true },
  { n: 11, key: 'transportTarget', label: 'CTS 대상', optional: true },
  { n: 12, key: 'softwareComponent', label: '소프트웨어 컴포넌트', optional: true },
  { n: 13, key: 'readOnly', label: '읽기 전용', guarded: true },
];

// Stored as system add stores them.
const EDIT_NORMALIZE = {
  url: (v) => v.replace(/\/+$/, ''),
  env: normalizeEnv,
  language: (v) => v.toUpperCase(),
  sapUser: (v) => v.toUpperCase(),
  softwareComponent: (v) => v.toUpperCase(),
};

/** A field's value as the edit menu shows it: login id masked, read-only as on/off (writable only when exactly false). */
function fieldShown(s, key) {
  if (key === 'user') return s.user ? maskUser(s.user) : '(없음)';
  if (key === 'readOnly') return s.readOnly === false ? '끔' : '켬';
  if (key === 'env') return shown(envShown(s.env));
  return shown(s[key]);
}

function printEditMenu(ctx, s) {
  const cookie = s.auth === 'cookie';
  ctx.out(`시스템: ${s.name}`);
  for (const f of EDIT_FIELDS) {
    const n = String(f.n).padStart(2);
    if (cookie && f.key === 'user') { ctx.out(`${n}. 쿠키 파일: ${s.cookieFile || '(없음)'} (여기서 바꿀 수 없음)`); continue; }
    if (cookie && f.key === 'password') continue;
    let value;
    if (f.key === 'password') {
      let has = false;
      try { has = hasSecret(s.id); } catch { /* shown as none */ }
      value = has ? '(저장됨)' : '(없음)';
    } else {
      value = fieldShown(s, f.key);
    }
    ctx.out(`${n}. ${f.label}: ${value}`);
  }
  ctx.out(`    인증 방식: ${s.auth}`);
  ctx.out('    인증 방식을 바꾸려면 rapia system add로 다시 등록하세요.');
}

async function editPassword(ctx, s) {
  const pw = await askPasswordTwice(ctx);
  if (pw.mismatch) { ctx.out('비밀번호가 서로 다릅니다. 바꾸지 않았습니다.'); return false; }
  if (!pw.value) { ctx.out('비밀번호가 비어 있습니다. 바꾸지 않았습니다.'); return false; }
  try {
    await ctx.saveSecret(s.id, pw.value, { url: s.url, user: s.user });
  } catch (err) {
    ctx.out(`비밀번호를 저장하지 못했습니다: ${err.message}`);
    return false;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: ['password'] });
  ctx.out('비밀번호를 바꿨습니다.');
  secretNotice(ctx);
  return true;
}

function editName(ctx, s, next) {
  if (next === s.name) { ctx.out('현재 값과 같습니다.'); return false; }
  // Password, login failures and the default cookie file are keyed by the id: only the name changes.
  try {
    renameSystem(s.id, next);
  } catch (err) {
    ctx.out(err.message);
    return false;
  }
  ctx.log('system_saved', { system: next, created: false, changed: ['name'] });
  ctx.out(`이름: ${s.name} -> ${next}`);
  return true;
}

// What editField returns when a failed step could not be put back: the command ends with code 1.
const ROLLBACK_FAILED = 'rollback_failed';

/** Ask for and save one field of s. Returns true when something was saved, ROLLBACK_FAILED as said above. */
async function editField(ctx, s, f) {
  const passwordAuth = s.auth === 'saml' || s.auth === 'basic';
  if (s.auth === 'cookie' && (f.key === 'user' || f.key === 'password')) {
    ctx.out(`쿠키 파일은 여기서 바꿀 수 없습니다. 파일 위치: ${s.cookieFile}`);
    return false;
  }
  if (f.key === 'password') return editPassword(ctx, s);
  const raw = (await ask('새 값: ', ctx.io)).trim();
  if (!raw) { ctx.out('바꾸지 않았습니다.'); return false; }
  let next;
  if (f.key === 'readOnly') {
    const mode = raw.toLowerCase();
    if (mode !== 'on' && mode !== 'off') { ctx.out('on 또는 off를 입력하세요.'); return false; }
    next = mode === 'on';
  } else if (f.optional && raw === '-') {
    next = '';
  } else if (raw === '-') {
    ctx.out('이 항목은 지울 수 없습니다.');
    return false;
  } else {
    next = EDIT_NORMALIZE[f.key] ? EDIT_NORMALIZE[f.key](raw) : raw;
  }
  if (f.key === 'name') return editName(ctx, s, next);

  const old = s[f.key];
  if (f.key === 'readOnly' ? old === next : String(old ?? '') === next) { ctx.out('현재 값과 같습니다.'); return false; }
  const cand = { ...s, [f.key]: next };
  // A writable system whose environment becomes QA or PRD is never writable by this change (R2).
  const envLocked = f.key === 'env' && (next === 'qa' || next === 'prd') && s.readOnly === false;
  if (envLocked) cand.readOnly = true;
  const problems = validateSystem(cand);
  if (problems.length > 0) { ctx.out(problems.join('\n')); return false; }

  if (f.key === 'readOnly' && next === false) {
    ctx.out(`주소: ${s.url}`);
    ctx.out(`환경: ${envShown(s.env)}`);
  }
  if (f.guarded) {
    ctx.out(`현재 값: ${fieldShown(s, f.key)}`);
    ctx.out(`새 값: ${fieldShown(cand, f.key)}`);
    let question = `${f.label}을(를) 바꿀까요? (yes 입력)`;
    if (f.key === 'url') question = WARN_URL;
    else if (f.key === 'readOnly' && next === false) question = '이 시스템에 쓰기를 허용할까요? (yes 입력)';
    if (!(await ctx.yes(question))) { ctx.out('바꾸지 않았습니다.'); return false; }
  }
  // The stored password is bound to the address and login id: it is entered again in the same step.
  let password = '';
  if ((f.key === 'url' || f.key === 'user') && passwordAuth) {
    ctx.out('주소나 아이디가 바뀌면 비번을 다시 입력해야 합니다.');
    const pw = await askPasswordTwice(ctx);
    if (pw.mismatch) { ctx.out('비밀번호가 서로 다릅니다. 바꾸지 않았습니다.'); return false; }
    if (!pw.value) { ctx.out('비밀번호가 비어 있습니다. 바꾸지 않았습니다.'); return false; }
    password = pw.value;
  }

  const input = { name: s.name, [f.key]: next };
  if (cand.readOnly !== s.readOnly) input.readOnly = cand.readOnly;
  let r;
  try {
    r = upsertSystem(input, { allowProtected: true });
  } catch (err) {
    ctx.out(err.message);
    return false;
  }
  const changed = [...r.changed];
  if (password) {
    try {
      await ctx.saveSecret(s.id, password, { url: r.system.url, user: r.system.user });
      changed.push('password');
    } catch (err) {
      // The record goes back exactly as it was before this step (R8).
      let restored = true;
      try { restoreSystem(s); } catch { restored = false; }
      ctx.out(`비밀번호를 저장하지 못했습니다: ${err.message}`);
      if (restored) { ctx.out('바꾸지 않았습니다.'); return false; }
      ctx.out(rollbackFailed(s.name));
      return ROLLBACK_FAILED;
    }
  }
  ctx.log('system_saved', { system: s.name, created: false, changed });
  ctx.out(`${f.label}: ${fieldShown(s, f.key)} -> ${fieldShown(r.system, f.key)}`);
  if (envLocked) ctx.out(`환경이 ${envShown(next)}로 바뀌어 읽기 전용으로 바꿨습니다.`);
  if (f.key === 'url' && s.auth === 'cookie') clearCookieFile(ctx, s);
  if (f.key === 'customer') prune();
  if (f.key === 'env' && next === 'dev' && r.system.readOnly !== false) ctx.out('쓰기를 허용하려면 13번 읽기 전용에서 off로 바꾸세요.');
  if (password) secretNotice(ctx);
  return true;
}

async function systemEdit(ctx, args) {
  let s;
  if (args[0] !== undefined) {
    s = needSystem(ctx, args[0]);
    if (!s) return 1;
  } else {
    const systems = listSystems();
    if (systems.length === 0) { ctx.out('등록된 시스템이 없습니다. rapia system add 로 등록하세요.'); return 1; }
    for (const line of listLines(systems)) ctx.out(line);
    const ref = (await ask('수정할 시스템 번호 또는 이름: ', ctx.io)).trim();
    if (!ref) { ctx.out('취소했습니다.'); return 1; }
    s = findSystem(ref);
    if (!s) { ctx.out(`시스템을 찾을 수 없습니다: ${ref}`); return 1; }
  }
  // A system registered from the conversation: shown and confirmed here on a typed yes, like the credential commands.
  // A confirmed value that is not a boolean (hand-edited) is repaired the same way: yes sets true, anything else false.
  if (confirmedInvalid(s)) {
    showTarget(ctx, s);
    const yes = await ctx.yes(CONFIRM_QUESTION);
    try {
      upsertSystem({ name: s.name, confirmed: yes }, { allowProtected: true });
      ctx.log('system_saved', { system: s.name, created: false, changed: ['confirmed'] });
      ctx.out(yes ? '시스템을 확인했습니다.' : '확인 전으로 고쳤습니다. 확인하기 전에는 읽기 전용으로 연결됩니다.');
    } catch (err) {
      ctx.out(`등록 정보를 갱신하지 못했습니다: ${err.message}`);
    }
  } else if (!isConfirmed(s)) {
    showTarget(ctx, s);
    if (await ctx.yes(CONFIRM_QUESTION)) saveConfirmation(ctx, s);
    else ctx.out('확인하지 않았습니다. 확인하기 전에는 읽기 전용으로 연결됩니다.');
  }
  const id = s.id;
  let changedAny = false;
  for (;;) {
    s = listSystems().find((x) => x.id === id);
    if (!s) { ctx.out('시스템을 찾을 수 없습니다.'); return 1; }
    ctx.out('');
    printEditMenu(ctx, s);
    const answer = (await ask('바꿀 항목 번호 (끝내려면 Enter): ', ctx.io)).trim();
    if (!answer) break;
    const f = /^\d+$/.test(answer) ? EDIT_FIELDS.find((x) => x.n === Number(answer)) : undefined;
    if (!f) { ctx.out('1부터 13까지의 번호를 입력하세요.'); continue; }
    const done = await editField(ctx, s, f);
    if (done === ROLLBACK_FAILED) return 1;
    if (done) changedAny = true;
  }
  if (changedAny) ctx.out(RECONNECT_NOTE);
  return 0;
}

async function systemReadonly(ctx, args) {
  const mode = (args[1] ?? '').toLowerCase();
  if (!args[0] || (mode !== 'on' && mode !== 'off')) throw usage();
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  const readOnly = mode === 'on';
  if (!readOnly && (s.env === 'qa' || s.env === 'prd')) {
    ctx.out(`${s.name}은(는) ${envShown(s.env)} 시스템입니다.`);
    if (!(await ctx.yes('정말 쓰기를 허용합니까? (yes 입력)'))) { ctx.out('취소했습니다.'); return 1; }
  }
  const r = upsertSystem({ name: s.name, readOnly }, { allowProtected: true });
  if (r.changed.length > 0) ctx.log('system_saved', { system: s.name, created: false, changed: r.changed });
  ctx.out(`${s.name}: 읽기 전용 ${readOnly ? '켬' : '끔'}`);
  ctx.out(RECONNECT_NOTE);
  return 0;
}

async function systemOptions(ctx, args) {
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  const current = Array.isArray(s.extraArgs) ? s.extraArgs : [];
  const dash = args.indexOf('--');
  if (dash < 0) {
    ctx.out(current.length ? `추가 옵션: ${current.join(' ')}` : '추가 옵션이 없습니다.');
    return 0;
  }
  const given = args.slice(dash + 1);
  const rejected = rejectedExtraArgs(given);
  if (rejected.length > 0) { ctx.out(extraArgsMessage(rejected)); ctx.out('저장하지 않았습니다.'); return 1; }
  const extraArgs = canonicalExtraArgs(given); // stored as vsp spells them
  ctx.out(`현재: ${current.length ? current.join(' ') : '(없음)'}`);
  ctx.out(`새 값: ${extraArgs.length ? extraArgs.join(' ') : '(없음)'}`);
  if (!(await ctx.yes('추가 옵션을 바꿉니까? (yes 입력)'))) { ctx.out('취소했습니다.'); return 1; }
  const r = upsertSystem({ name: s.name, extraArgs }, { allowProtected: true });
  if (r.changed.length > 0) ctx.log('system_saved', { system: s.name, created: false, changed: r.changed });
  ctx.out(extraArgs.length ? `추가 옵션을 저장했습니다: ${extraArgs.join(' ')}` : '추가 옵션을 비웠습니다.');
  ctx.out(RECONNECT_NOTE);
  return 0;
}

async function systemUnblock(ctx, args) {
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  if (!(await ctx.yes('비번이 맞는지 확인했습니까? (yes 입력)'))) { ctx.out('취소했습니다.'); return 1; }
  clearAuthFailures(s.id);
  ctx.log('system_saved', { system: s.name, created: false, changed: ['authBlock'] });
  ctx.out(`로그인 막힘을 풀었습니다: ${s.name}`);
  return 0;
}

async function systemRemove(ctx, args) {
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  if (!(await ctx.yes(`${s.name} 시스템과 저장된 비번을 삭제합니다(쿠키 파일은 지우지 않습니다). 계속합니까? (yes 입력)`))) {
    ctx.out('취소했습니다.');
    return 1;
  }
  removeSystem(s.name);
  deleteSecret(s.id);
  clearAuthFailures(s.id);
  // The browser profile of a browser login holds a signed-in identity: it goes with the last system that used it.
  prune();
  ctx.log('system_removed', { system: s.name });
  ctx.out(`삭제했습니다: ${s.name}`);
  return 0;
}

function systemExport(ctx, args) {
  if (!args[0]) throw usage();
  fs.writeFileSync(args[0], JSON.stringify(exportSystems(), null, 2) + '\n', 'utf8');
  ctx.out(`내보냈습니다: ${args[0]}`);
  ctx.out('비밀번호와 쿠키 내용은 들어 있지 않습니다.');
  return 0;
}

function readJsonFile(ctx, file, label) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    ctx.out(`${label} 파일을 읽을 수 없습니다: ${file} (${e.code ?? e.message})`);
    return undefined;
  }
  try {
    return { text, data: JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text) };
  } catch {
    ctx.out(`${label} 파일이 올바른 JSON이 아닙니다: ${file}`);
    return undefined;
  }
}

/** A field value as shown in an old -> new line. */
function shown(v) {
  if (Array.isArray(v)) return v.length ? v.join(' ') : '(없음)';
  if (v === undefined || v === null || v === '') return '(없음)';
  return String(v);
}

async function systemImport(ctx, args) {
  if (!args[0]) throw usage();
  const f = readJsonFile(ctx, args[0], '가져올');
  if (!f) return 1;
  // Validates every item first; an existing system whose protected fields change needs a yes, field by field.
  const plan = previewImport(f.data);
  const skip = [];
  const rebound = [];
  for (const it of plan) {
    if (it.created || it.changes.length === 0) continue;
    ctx.out(`${it.name}: 바뀌는 항목`);
    for (const c of it.changes) ctx.out(`  ${c.field}: ${shown(c.from)} -> ${shown(c.to)}`);
    if (await ctx.yes(`${it.name}의 위 항목을 바꿉니까? (yes 입력)`)) {
      if (it.changes.some((c) => c.field === 'url' || c.field === 'user')) rebound.push(it.name);
    } else {
      ctx.out(`건너뜀: ${it.name}`);
      skip.push(it.name);
    }
  }
  const { added, updated, badNames } = importSystems(f.data, { skip });
  for (const name of badNames) ctx.out(`${name}: 이름에 쓸 수 없는 문자가 있어 건너뜁니다.`);
  for (const name of added) ctx.log('system_saved', { system: name, created: true, changed: [], via: 'import' });
  for (const name of updated) ctx.log('system_saved', { system: name, created: false, changed: [], via: 'import' });
  ctx.out(`추가: ${added.length ? added.join(', ') : '없음'}`);
  if (added.length) ctx.out(IMPORTED_NEW_NOTE);
  ctx.out(`갱신: ${updated.length ? updated.join(', ') : '없음'}`);
  ctx.out('비밀번호는 가져오지 않습니다. rapia system set-password "<이름>" 으로 따로 등록하세요.');
  for (const name of rebound) ctx.out(`${name}: 주소나 아이디가 바뀌어 비번을 다시 등록해야 연결됩니다: rapia system set-password ${quoted(name)}${nameNote(name)}`);
  if (updated.length) prune();
  return 0;
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

/** Turn the servers of an existing .mcp.json into system candidates. Passwords and cookie strings are never read. */
export function importFromMcpJson(mcp) {
  const servers = mcp && typeof mcp === 'object' && mcp.mcpServers && typeof mcp.mcpServers === 'object' ? mcp.mcpServers : {};
  const out = [];
  for (const [key, srv] of Object.entries(servers)) {
    const env = srv && typeof srv === 'object' ? srv.env : null;
    if (!env || typeof env !== 'object' || !str(env.SAP_URL)) continue;
    const url = str(env.SAP_URL);
    const host = url.replace(/^[a-z]+:\/\//i, '').replace(/^[^/?#]*@/, '').split(/[./:?#]/)[0];
    const cand = { name: `${key} (${host})`, url };
    if (str(env.SAP_CLIENT)) cand.client = str(env.SAP_CLIENT);
    if (str(env.SAP_COOKIE_FILE)) {
      cand.auth = 'cookie';
      cand.cookieFile = str(env.SAP_COOKIE_FILE);
    } else if (str(env.SAP_SAML_USER)) {
      cand.auth = 'saml';
      cand.user = str(env.SAP_SAML_USER);
    } else if (str(env.SAP_USER)) {
      cand.auth = 'basic';
      cand.user = str(env.SAP_USER);
    }
    out.push(cand);
  }
  return out;
}

async function systemImportMcp(ctx, args) {
  if (!args[0]) throw usage();
  const f = readJsonFile(ctx, args[0], '.mcp.json');
  if (!f) return 1;
  const candidates = importFromMcpJson(f.data);
  if (candidates.length === 0) { ctx.out('가져올 SAP 서버 항목이 없습니다.'); return 0; }
  let failed = 0;
  let registered = 0;
  let createdNew = 0;
  for (const c of candidates) {
    if (!/^https:\/\//i.test(c.url)) {
      ctx.out(`건너뜀: ${c.name} - 주소가 https가 아닙니다.`);
      continue;
    }
    if (/^https:\/\/[^/?#]*@/i.test(c.url)) {
      ctx.out(`건너뜀: ${c.name} - 주소에 계정 정보가 들어 있습니다.`);
      continue;
    }
    if (!c.auth) {
      ctx.out(`건너뜀: ${c.name} - 쓸 수 있는 인증 정보(쿠키 파일 또는 사용자)가 없습니다.`);
      continue;
    }
    // A new candidate whose name has a character new names may not have is skipped; the others go on.
    if (!findSystem(c.name) && nameCharProblems(c.name).length) {
      ctx.out(`${c.name}: 이름에 쓸 수 없는 문자가 있어 건너뜁니다.`);
      continue;
    }
    const parts = [`주소 ${c.url}`, `클라이언트 ${c.client ?? '없음'}`, `인증 ${c.auth ?? '미정'}`];
    if (c.user) parts.push(`사용자 ${maskUser(c.user)}`);
    if (c.cookieFile) parts.push(`쿠키 파일 ${c.cookieFile}`);
    ctx.out(`- ${c.name}${findSystem(c.name) ? ' (이미 있어 갱신됩니다)' : ''}`);
    ctx.out(`    ${parts.join(', ')}`);
    if (c.cookieFile && !fs.existsSync(c.cookieFile)) ctx.out('    참고: 쿠키 파일이 아직 없습니다. 등록 후 파일을 만들어 두세요.');
    const answer = (await ask('등록할까요? (y/n) ', ctx.io)).trim().toLowerCase();
    if (answer !== 'y' && answer !== 'yes') { ctx.out('건너뛰었습니다.'); continue; }
    try {
      // A NEW system from the file is unconfirmed: the user confirms it when registering its password or cookies.
      const isNew = !findSystem(c.name);
      const r = upsertSystem({ ...c, readOnly: true, ...(isNew ? { confirmed: false } : {}) }, { allowProtected: true });
      registered++;
      if (r.created) createdNew++;
      ctx.log('system_saved', { system: r.system.name, created: r.created, changed: r.changed, via: 'import-mcp' });
      ctx.out(`${r.created ? '등록' : '갱신'}했습니다: ${r.system.name} (환경 ${envShown(r.system.env)})`);
      if (!r.created && r.changed.includes('readOnly')) ctx.out(`${r.system.name}: 기존 시스템을 읽기 전용으로 바꿨습니다.`);
      if (r.system.auth !== 'cookie') ctx.out(`    비밀번호는 rapia system set-password ${quoted(r.system.name)} 으로 등록하세요.${nameNote(r.system.name)}`);
    } catch (e) {
      failed++;
      ctx.out(`등록하지 못했습니다: ${c.name} - ${e.message}`);
    }
  }
  if (registered > 0) ctx.out('가져온 시스템은 읽기 전용으로 등록했습니다. 개발 시스템이면 rapia system readonly "<이름>" off로 푸세요.');
  if (createdNew > 0) ctx.out(IMPORTED_NEW_NOTE);
  return failed > 0 ? 1 : 0;
}

async function systemCommand(ctx, args) {
  const [sub, ...rest] = args;
  switch (sub) {
    case 'list': return systemList(ctx);
    case 'add': return systemAdd(ctx);
    case 'set-password': return systemSetPassword(ctx, rest);
    case 'cookie': return systemCookie(ctx, rest);
    case 'login': return systemLogin(ctx, rest);
    case 'set-url': return systemSetUrl(ctx, rest);
    case 'edit': return systemEdit(ctx, rest);
    case 'readonly': return systemReadonly(ctx, rest);
    case 'options': return systemOptions(ctx, rest);
    case 'unblock': return systemUnblock(ctx, rest);
    case 'remove': return systemRemove(ctx, rest);
    case 'export': return systemExport(ctx, rest);
    case 'import': return systemImport(ctx, rest);
    case 'import-mcp': return systemImportMcp(ctx, rest);
    default: throw usage();
  }
}

// ---------- permissions ----------

function backupName(file) {
  let candidate = `${file}.bak`;
  for (let n = 2; fs.existsSync(candidate); n++) candidate = `${file}.bak${n}`;
  return candidate;
}

function permissionsCommand(ctx, args) {
  if (args[0] !== 'migrate') throw usage();
  const apply = args.includes('--apply');
  const file = args.slice(1).find((a) => a !== '--apply');
  if (!file) throw usage();
  const f = readJsonFile(ctx, file, '설정');
  if (!f) return 1;
  const { settings, added } = migratePermissions(f.data);
  if (added.length === 0) { ctx.out('추가할 항목이 없습니다.'); return 0; }
  ctx.out('추가할 권한 항목:');
  for (const a of added) ctx.out(`  ${a}`);
  if (!apply) {
    ctx.out('미리 보기입니다. 적용하려면 --apply를 붙이세요.');
    return 0;
  }
  const F = ctx.deps.fs ?? fs;
  const backup = backupName(file);
  F.copyFileSync(file, backup);
  const hasBom = f.text.charCodeAt(0) === 0xFEFF;
  const raw = hasBom ? f.text.slice(1) : f.text;
  let text = JSON.stringify(settings, null, detectIndent(raw)) + (raw.endsWith('\n') ? '\n' : '');
  if (raw.includes('\r\n')) text = text.replace(/\n/g, '\r\n');
  if (hasBom) text = '﻿' + text;
  // Write next to the target, then rename over it, so a failure never leaves a truncated settings file.
  const tmpFile = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    F.writeFileSync(tmpFile, text, 'utf8');
    F.renameSync(tmpFile, file);
  } catch (e) {
    try { F.rmSync(tmpFile, { force: true }); } catch { /* ignore */ }
    throw e;
  }
  ctx.out(`적용했습니다. 원본은 ${backup} 에 보관했습니다.`);
  return 0;
}

// ---------- tools ----------

function unblockedList() {
  const v = getSetting('unblockedTools');
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
}

function canonicalTool(name) {
  const n = String(name ?? '').toLowerCase();
  return BLOCKED_TOOLS.find((b) => b.toLowerCase() === n) ?? null;
}

async function toolsCommand(ctx, args) {
  const [sub, name] = args;
  if (sub === 'list') {
    const open = unblockedList().map((x) => x.toLowerCase());
    for (const b of BLOCKED_TOOLS) ctx.out(`${b}  ${open.includes(b.toLowerCase()) ? '풀림' : '막힘'}`);
    return 0;
  }
  if (sub === 'show-before-connect') {
    // Only changes what is listed before a connect; it lifts no protection, so no terminal is needed.
    const mode = String(name ?? '').toLowerCase();
    if (mode !== 'on' && mode !== 'off') throw usage();
    setSetting('showToolsBeforeConnect', mode === 'on');
    ctx.out(mode === 'on'
      ? '연결 전에도 마지막으로 받은 vsp 도구 목록을 보여줍니다. 새 세션부터 적용됩니다.'
      : '연결 전에는 RAPIA 도구만 보여줍니다. 새 세션부터 적용됩니다.');
    return 0;
  }
  if (sub !== 'unblock' && sub !== 'block') throw usage();
  if (!name) throw usage();
  const tool = canonicalTool(name);
  if (!tool) { ctx.out(`막을 수 있는 도구가 아닙니다: ${name}`); return 1; }
  const list = unblockedList();
  const isOpen = list.some((x) => x.toLowerCase() === tool.toLowerCase());
  if (sub === 'unblock') {
    if (isOpen) { ctx.out(`이미 풀려 있습니다: ${tool}`); return 0; }
    if (!(await ctx.yes(tool === 'CreatePackage' ? WARN_UNBLOCK_PACKAGE : WARN_UNBLOCK_TOOL))) { ctx.out('취소했습니다.'); return 1; }
    setSetting('unblockedTools', [...list, tool]);
    ctx.log('tool_block_changed', { tool, blocked: false });
    ctx.out(`풀었습니다: ${tool}`);
    return 0;
  }
  if (!isOpen) { ctx.out(`이미 막혀 있습니다: ${tool}`); return 0; }
  setSetting('unblockedTools', list.filter((x) => x.toLowerCase() !== tool.toLowerCase()));
  ctx.log('tool_block_changed', { tool, blocked: true });
  ctx.out(`막았습니다: ${tool}`);
  return 0;
}

// ---------- vsp ----------

async function vspCommand(ctx, args) {
  const sub = args[0];
  const d = ctx.vspDeps;
  if (sub === 'status') {
    const r = await withProgress(ctx.io, 'vsp를 확인하는 중', () => resolveVsp(d));
    if (r.error) {
      ctx.out(r.error);
    } else {
      ctx.out(`vsp 위치: ${r.path}`);
      ctx.out(`vsp 버전: v${r.version}`);
      ctx.out(`종류: ${r.managed ? 'RAPIA가 관리하는 사본' : '사용자 지정 파일(RAPIA_VSP_PATH)'}`);
      if (r.managed) {
        const u = await withProgress(ctx.io, '최신 버전을 확인하는 중', () => checkUpdate(d));
        ctx.out(u ? `최신 버전: v${u.latest}${u.updateAvailable ? ' (업데이트 가능: rapia vsp update)' : ''}` : '최신 버전: 확인하지 못했습니다');
      }
    }
    const kept = keptVspVersion();
    ctx.out(kept ? `보관 중인 이전 버전: ${kept === 'unknown' ? '버전 미확인' : 'v' + kept}` : '보관 중인 이전 버전: 없음');
    return 0;
  }
  if (sub !== 'install' && sub !== 'update' && sub !== 'rollback') throw usage();
  if (sub !== 'rollback' && !(await ctx.yes(WARN_VSP_DOWNLOAD))) { ctx.out('취소했습니다. 아무것도 내려받지 않았습니다.'); return 1; }
  const type = `vsp_${sub}`;
  const label = sub === 'rollback' ? 'vsp를 되돌리는 중' : 'vsp를 내려받는 중';
  let from = null;
  try { from = (await withProgress(ctx.io, 'vsp를 확인하는 중', () => resolveVsp(d))).version ?? null; } catch { /* unknown */ }
  try {
    if (sub === 'install') {
      const r = await withProgress(ctx.io, label, () => installVsp(d));
      ctx.log(type, { from, to: r.version, ok: true });
      ctx.out(`vsp v${r.version}을(를) 설치했습니다.`);
    } else if (sub === 'update') {
      const r = await withProgress(ctx.io, label, () => updateVsp(d));
      ctx.log(type, { from: r.from, to: r.to, ok: true });
      ctx.out(`vsp를 업데이트했습니다: ${r.from ? 'v' + r.from : '?'} -> v${r.to} (이전 버전은 보관됩니다. 되돌리려면 rapia vsp rollback)`);
    } else {
      const r = await withProgress(ctx.io, label, () => rollbackVsp(d));
      ctx.log(type, { from: r.from, to: r.to, ok: true });
      ctx.out(`이전 버전으로 되돌렸습니다: ${r.from ? 'v' + r.from : '?'} -> ${r.to ? 'v' + r.to : '?'}`);
    }
    return 0;
  } catch (e) {
    ctx.log(type, { from, to: null, ok: false, reason: String(e.message).slice(0, 300) });
    ctx.out(e.message);
    return 1;
  }
}

// ---------- log and doctor ----------

function logCommand(ctx, args) {
  if (args[0] === 'verbose') {
    const mode = (args[1] ?? '').toLowerCase();
    if (mode !== 'on' && mode !== 'off') throw usage();
    setSetting('verboseLog', mode === 'on');
    ctx.out(`자세한 로그를 ${mode === 'on' ? '켰습니다' : '껐습니다'}.`);
    if (mode === 'on') ctx.out('도구 호출의 인자와 응답 앞부분이 로그에 남습니다. 고객사 소스와 데이터가 포함될 수 있습니다.');
    return 0;
  }
  const filter = { limit: 50 };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--today') {
      const d = new Date();
      filter.since = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    } else if (a === '--all') {
      filter.limit = 0;
    } else if (a === '--errors') {
      filter.errorsOnly = true;
    } else if (a === '--writes') {
      filter.writesOnly = true;
    } else if (a === '--system') {
      if (!args[i + 1]) throw usage();
      filter.system = args[++i];
    } else if (a === '--limit') {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1) throw usage();
      filter.limit = n;
    } else {
      throw usage();
    }
  }
  if (filter.system) filter.system = findSystem(filter.system)?.name ?? filter.system;
  const events = readEvents(filter);
  if (events.length === 0) { ctx.out('표시할 기록이 없습니다.'); return 0; }
  for (const e of events) ctx.out(formatEvent(e));
  return 0;
}

async function doctorCommand(ctx) {
  const ps = ctx.io.pathSetup;
  const fromIo = ps ? { processPath: ps.processPath ?? '', platform: ps.platform, readUserPath: ps.readUserPath, env: ps.env } : {};
  const r = await withProgress(ctx.io, '점검하는 중', () => doctorReport({ vspDeps: ctx.vspDeps, ...fromIo, ...(ctx.deps.doctor ?? {}) }));
  for (const line of r.lines) ctx.out(line);
  return r.ok ? 0 : 1;
}

// ---------- setup path ----------

const PATH_OFFER = 'rapia를 어디서나 쓸 수 있게 PATH에 등록할까요? (yes 입력, 다시 묻지 않으려면 no)';
const NOT_CHANGED = '아무것도 바꾸지 않았습니다.';

/** The user's PATH access from io.pathSetup (the real one only from the direct-run entry), or null. */
function pathAccess(ctx) {
  const ps = ctx.io.pathSetup;
  return ps && typeof ps === 'object' ? ps : null;
}

/**
 * Put the shim folder on the user Path (Windows) or print the line to add (elsewhere).
 * @returns {boolean} true when it is registered, or the line was given
 */
async function registerPath(ctx, remove = false) {
  try {
    return await registerPathSteps(ctx, remove);
  } finally {
    // Keys pressed while the registry step ran must not answer the next question.
    if (ctx.io.input) markBusy(ctx.io);
  }
}

async function registerPathSteps(ctx, remove) {
  const ps = pathAccess(ctx);
  const dir = shimDir();
  if (!ps) { ctx.out(`이 환경에서는 PATH를 확인할 수 없습니다. ${NOT_CHANGED}`); return false; }
  if (ps.platform !== 'win32') {
    // No shell profile is edited: the user adds (or removes) the line.
    if (remove) ctx.out(`셸 설정 파일에 넣은 다음 줄을 지우세요: export PATH="${dir}:$PATH"`);
    else {
      ctx.out('셸 설정 파일은 RAPIA가 고치지 않습니다. 다음 한 줄을 직접 넣으세요(보통 ~/.bashrc 또는 ~/.zshrc 끝, macOS는 ~/.zprofile).');
      ctx.out(`export PATH="${dir}:$PATH"`);
      ctx.out('넣은 뒤 터미널을 새로 열면 rapia만 입력해도 됩니다.');
    }
    return true;
  }
  if (typeof ps.readUserPath !== 'function' || typeof ps.writeUserPath !== 'function') {
    ctx.out(`이 환경에서는 사용자 PATH를 바꿀 수 없습니다. ${NOT_CHANGED}`);
    return false;
  }
  if (!remove && !fs.existsSync(path.join(dir, 'rapia.cmd'))) {
    ctx.out(`rapia 명령 파일을 만들지 못해 PATH에 등록하지 않았습니다: ${dir}`);
    return false;
  }
  const env = ps.env ?? process.env;
  // Read and write in one progress step: each starts PowerShell. The raw (unexpanded) value and its registry kind;
  // anything else means "could not read" and nothing is written.
  const step = await withProgress(ctx.io, remove ? 'PATH에서 빼는 중' : 'PATH에 등록하는 중', async () => {
    let current;
    try { current = await ps.readUserPath(); } catch { current = null; }
    if (!current || typeof current.value !== 'string' || !['String', 'ExpandString'].includes(current.kind)) {
      return { error: `사용자 PATH를 읽지 못해 ${NOT_CHANGED}` };
    }
    const next = remove ? withDirRemoved(current.value, dir, 'win32', env) : withDirAdded(current.value, dir, 'win32', env);
    if (next.changed) {
      try {
        await ps.writeUserPath(next.value, current.kind);
      } catch (e) {
        return { error: `사용자 PATH를 쓰지 못했습니다: ${e?.message ?? e}` };
      }
    }
    return { changed: next.changed };
  });
  if (step.error) { ctx.out(step.error); return false; }
  let announced = !step.changed;
  if (step.changed) {
    // The settings-change broadcast: waited for, because running programs (the shell that starts editors) only
    // hand the new Path on after it arrived. Its failure does not undo the registration.
    if (typeof ps.broadcast === 'function') {
      try {
        await withProgress(ctx.io, '실행 중인 프로그램에 알리는 중 (20초쯤 걸릴 수 있습니다)', async () => ps.broadcast());
        announced = true;
      } catch { /* told below */ }
    }
    ctx.log('path_changed', { added: !remove, removed: remove, broadcast: announced });
  }
  if (remove) {
    ctx.out(step.changed ? '뺐습니다. 이미 열려 있는 터미널에는 남아 있습니다.' : '사용자 PATH에 이 폴더가 없습니다.');
  } else {
    ctx.out('등록했습니다.');
    ctx.out(`- 지금 이 터미널에서 바로 쓰려면: $env:Path += ";${dir}"   (cmd에서는: set "PATH=%PATH%;${dir}")`);
    ctx.out('- 그 밖에는 터미널 프로그램을 새로 열면 됩니다. 에디터(Cursor, VS Code) 안의 터미널은 에디터를 완전히 종료했다가 다시 켜야 적용됩니다.');
  }
  if (!announced) ctx.out('- 실행 중인 프로그램에 변경을 알리지 못했습니다. 새로 연 터미널이나 다시 켠 에디터에도 적용되지 않으면 Windows에서 로그아웃했다가 다시 로그인하세요.');
  return true;
}

async function setupCommand(ctx, args) {
  const [sub, ...rest] = args;
  if (sub === 'language') {
    if (rest.length > 1) throw usage();
    if (rest.length === 0) {
      ctx.out(langSet() ? t('i18n.languageLine', lang()) : t('i18n.languageUnset'));
      return 0;
    }
    const l = setLang(rest[0]);
    ctx.out(tl(l, 'i18n.languageSaved', l));
    return 0;
  }
  if (sub !== 'path' || rest.some((a) => a !== '--remove')) throw usage();
  const remove = rest.includes('--remove');
  ctx.out(`rapia 명령 폴더: ${shimDir()}`);
  const question = remove ? '이 폴더를 사용자 PATH에서 뺄까요? (yes 입력)' : '이 폴더를 사용자 PATH에 등록할까요? (yes 입력)';
  if (!(await ctx.yes(question))) { ctx.out('취소했습니다.'); return 1; }
  if (!(await registerPath(ctx, remove))) return 1;
  try { setSetting('pathOffer', remove ? 'declined' : 'done'); } catch { /* asked again next time */ }
  return 0;
}

/** Once, before a terminal-only command on a real terminal: offer to put the shim folder on PATH. */
async function offerPath(ctx) {
  const ps = pathAccess(ctx);
  if (!ps) return;
  let state;
  try { state = getSetting('pathOffer'); } catch { return; }
  if (state === 'declined' || state === 'done') return;
  if (pathHasDir(ps.processPath ?? '', shimDir(), ps.platform)) return;
  // Registered earlier (this terminal only started before): record done and do not ask.
  if (await withProgress(ctx.io, 'PATH를 확인하는 중', () => registryHasShimDir(ps.readUserPath, ps.platform, ps.env ?? process.env))) {
    try { setSetting('pathOffer', 'done'); } catch { /* asked again next time */ }
    return;
  }
  const answer = (await ask(PATH_OFFER + ' ', ctx.io)).trim().toLowerCase();
  try {
    if (answer === 'yes') {
      if (await registerPath(ctx)) setSetting('pathOffer', 'done');
    } else if (answer === 'no') {
      setSetting('pathOffer', 'declined');
    }
  } catch { /* the command still runs */ }
}

// ---------- entry ----------

/**
 * Run one command. Never throws and never exits the process; returns the exit code.
 * io: { input, output, env?, isTTY?, pathSetup?, timers?, now?, discardPending? } where pathSetup = { platform,
 * processPath, env, readUserPath, writeUserPath, broadcast } is the user's PATH access (the real one only from
 * the direct-run entry; without it nothing touches the PATH). timers drive the progress indicator, now and
 * discardPending the discarding of keys typed while the command was busy (src/progress.mjs, src/prompt.mjs).
 */
export async function runCli(argv, io, deps = {}) {
  const ctx = makeCtx(io, deps);
  // The shim follows this plugin copy; a failure never stops the command.
  try {
    const shim = ensureShim();
    if (shim.error) ctx.log('shim_error', { reason: shim.error.slice(0, 300) });
  } catch { /* ignore */ }
  const terminalOnly = needsTerminal(argv);
  if (terminalOnly && io.isTTY !== true) {
    try { ctx.out(TTY_ONLY); } catch { /* output gone */ }
    return 1;
  }
  try {
    if (terminalOnly && argv[0] !== 'setup') await offerPath(ctx);
    const [cmd, ...rest] = argv;
    switch (cmd) {
      case 'setup': return await setupCommand(ctx, rest);
      case 'system': return await systemCommand(ctx, rest);
      case 'permissions': return await permissionsCommand(ctx, rest);
      case 'tools': return await toolsCommand(ctx, rest);
      case 'vsp': return await vspCommand(ctx, rest);
      case 'log': return await logCommand(ctx, rest);
      case 'doctor': return await doctorCommand(ctx);
      default: throw usage();
    }
  } catch (e) {
    try {
      if (e instanceof Usage) {
        ctx.out(USAGE);
        return 2;
      }
      if (isAbort(e)) {
        ctx.out('취소했습니다.');
        return 130;
      }
      ctx.out(`오류: ${e?.message ?? e}`);
      return 1;
    } catch {
      return 1;
    }
  }
}

if (isMainModule(import.meta.url)) {
  process.exitCode = await runCli(process.argv.slice(2), {
    input: process.stdin, output: process.stdout, env: process.env, isTTY: process.stdin.isTTY === true,
    pathSetup: realPathSetup(),
  });
}
