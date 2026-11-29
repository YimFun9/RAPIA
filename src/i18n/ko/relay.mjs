// Texts of the relay's own tool answers (src/relay.mjs), its connections (src/primary.mjs, src/secondary.mjs,
// src/connection.mjs, src/vsp-launch.mjs, src/vsp-child.mjs, src/authguard.mjs), the rapia_vsp tool (src/vsp-tool.mjs)
// and the hint lines (src/hints.mjs).
export default {
  // The instructions of the initialize answer.
  instructions: 'RAPIA는 등록해 둔 SAP 시스템 가운데 하나에 연결해 vsp의 ABAP 도구를 중계하는 서버입니다. '
    + '등록된 시스템이 없으면(rapia_systems가 그렇게 답하면) 사용자에게 /rapia:onboarding 실행을 권하세요. '
    + '다른 시스템에 연결하거나(rapia_connect) 다른 시스템을 보조 조회하는 것(rapia_read_other)은 사용자가 그 시스템을 직접 지시했을 때만 하세요. 필요하다고 판단되면 먼저 사용자에게 물으세요. '
    + '요청이 특정 SAP 프로그램이나 앱에 관한 것이면 먼저 workspace 스킬로 작업 폴더의 Dev/ 아래에 있는 그 앱 폴더를 읽으세요. '
    + '프로그램에 관한 질문(구조, 로직, 관계, 위치)은 앱 폴더 다음으로 rapia_wiki_find로 그 고객사의 OpenWiki 문서를 찾아 읽고 답하세요. 위키에 없거나 부족하거나 사용자가 지금 SAP 상태를 원할 때만 SAP에서 조회하세요. 데이터 확인은 위키가 아니라 SAP에서 하세요. SAP에 쓰기 전에는 위키가 아니라 SAP에서 소스를 다시 읽으세요. '
    + 'SAP에 쓰기 전에는 change 스킬대로 변경 계획과 새 오브젝트 이름을 사용자에게 보여주고 승인을 받으세요. CTS를 받은 것은 수정 승인이 아닙니다. '
    + '사용자가 준 검증 데이터 파일(엑셀 등)을 앱 폴더의 data로 옮길 때는 원래 이름 그대로 옮기지 말고, workspace 스킬대로 어느 환경의 어떤 데이터인지 물어 [고객사]-환경-내용-날짜 이름을 확인받은 뒤에 옮기세요. '
    + 'SAP에 쓰기 전에는 앱 폴더(rapia_work_app), CTS(rapia_work_cts), 사용자가 확인한 새 오브젝트 이름(rapia_work_names)을 정하고, 검증 데이터 파일은 rapia_app_file로 옮기세요.',
  notConnected: '연결된 시스템이 없습니다. 먼저 rapia_systems로 목록을 보고 rapia_connect로 연결하세요.',
  protectedNote: '주소, SID, 클라이언트, 환경, 인증 방식, 쿠키 파일, 읽기 전용, 추가 옵션은 기존 시스템에서는 터미널에서만 바꿀 수 있습니다.',
  authNote: '대화로는 새 시스템을 saml이나 cookie 방식으로만 등록할 수 있습니다. 그 밖의 인증 방식은 받지 않아 saml로 처리했습니다. basic 시스템은 터미널에서 rapia system add로 등록하세요.',
  unknownReason: '원인 불명',
  errorWord: '오류',
  unset: '정하지 않음',
  none: '없음',
  noConnection: '연결 없음',

  // rapia_systems, rapia_status
  systemsCurrent: (name) => `현재: ${name}`,
  vspUnverified: '확인 전(rapia_vsp status로 확인)',
  vspNotInstalled: '설치 안 됨',
  statusSystem: (name) => `현재 시스템: ${name}`,
  statusCustomer: (customer) => `고객사: ${customer}`,
  statusEnv: (env) => `환경: ${env}`,
  statusSidClient: (value) => `SID/클라이언트: ${value}`,
  readOnly: '읽기 전용',
  writable: '쓰기 가능',
  statusUnconfirmed: '터미널 확인: 확인 전 (대화에서 등록한 시스템이라 읽기 전용)',
  statusAuth: (auth) => `인증 방식: ${auth}`,
  statusSapUser: (id) => `SAP 사용자 ID: ${id}`,
  statusTransportTarget: (target) => `CTS 대상: ${target}`,
  statusSoftwareComponent: (value) => `소프트웨어 컴포넌트: ${value}`,
  statusNoSystem: '현재 시스템: 연결 없음',
  statusApp: (value) => `작업 앱 폴더: ${value}`,
  statusAppNone: '폴더 없이',
  statusCts: (value) => `작업 CTS: ${value}`,
  statusNames: (value) => `등록한 새 오브젝트 이름: ${value}`,
  statusPending: (n) => `기록하지 않은 쓰기: ${n}건`,
  statusVsp: (version) => `vsp 버전: ${version}`,
  statusCommand: (command) => `터미널 명령: ${command}`,
  pathYes: 'PATH 등록: 됨',
  pathYesRestart: 'PATH 등록: 됨 (이 프로그램을 다시 시작하면 적용)',
  pathNo: (paste) => `PATH 등록: 안 됨 (터미널에서 ${paste})`,

  // rapia_system_save
  similarName: (name) => `비슷한 이름의 시스템이 이미 있습니다: ${name}. 다른 이름을 쓰세요.`,
  saved: (name) => `${name} 시스템을 등록했습니다.`,
  edited: (name, changed) => `${name} 시스템을 고쳤습니다: ${changed}`,
  unchanged: (name) => `${name} 시스템에서 바뀐 항목이 없습니다.`,
  passwordNotTaken: '비번은 대화로 받지 않습니다. 입력한 비번은 저장하지 않았습니다.',
  cookieHow: (n, note) => `쿠키는 터미널에서 rapia system cookie "${n}" 또는 rapia system login "${n}" 명령으로 받으세요.${note}`,
  passwordHow: (n, note) => `비번은 터미널에서 rapia system set-password "${n}" 명령으로 등록하세요.${note}`,
  cookieFileRemoved: '시스템을 등록하지 않았습니다.',
  cookieFileKept: '등록 정보를 되돌리지 못했습니다. 터미널에서 rapia system list로 확인하세요.',
  cookieFileFailed: (code, tail) => `쿠키 파일을 준비하지 못했습니다(${code}). ${tail}`,

  // rapia_setup_status
  cookiePresent: '쿠키 있음',
  cookieAbsent: '쿠키 없음',
  passwordPresent: '비밀번호 등록됨',
  passwordAbsent: '비밀번호 없음',
  setupVspInstalled: (version) => `vsp: 설치됨 (v${version})`,
  setupVspMissing: 'vsp: 설치 안 됨',
  setupCommandOk: 'rapia 명령: 터미널에서 바로 쓸 수 있음',
  setupCommandNotOnPath: (full) => `rapia 명령: PATH에 없음 (전체 경로: ${full})`,
  setupPathCommand: (paste) => `PATH 등록 명령: ${paste}`,
  setupNoSystems: '등록된 시스템: 없음',
  setupSystemCount: (n) => `등록된 시스템: ${n}개`,
  setupUnconfirmed: ' · 확인 전',
  setupCurrent: (name) => `현재 연결: ${name}`,

  // rapia_log, tool answers, errors
  logScopeBad: 'scope는 session, today, all 중 하나여야 합니다.',
  logNone: '해당하는 로그가 없습니다.',
  wikiOtherCustomer: (connected, given) => `주의: 연결된 시스템의 고객사(${connected})와 다른 고객사(${given})의 위키입니다. 사용자가 이 고객사를 말한 경우에만 쓰세요.`,
  methodUnsupported: (method) => `지원하지 않는 메서드입니다: ${method}`,
  internalError: '중계 서버 내부 오류가 발생했습니다.',
  badJson: 'JSON 형식이 올바르지 않습니다.',

  // connections
  connected: (name, sidClient, mode) => `${name} 연결됨 · ${sidClient} · ${mode}`,
  verboseOn: '자세한 로그가 켜져 있습니다.',
  disconnected: '연결을 끊었습니다',
  secondaryStatus: (name, sidClient) => `보조 연결: ${name} (${sidClient})`,
  vspExited: 'vsp가 종료되었습니다.',
  vspExitedWithCode: (code) => `vsp가 종료되었습니다(code ${code}).`,
  vspNoAnswer: (sec) => `vsp가 ${sec}초 안에 응답하지 않았습니다.`,
  vspStartTimeout: 'vsp가 30초 안에 시작되지 않았습니다.',
  vspStartExit: 'vsp가 시작 중에 종료되었습니다.',
  vspInitFailed: (why) => `vsp 초기화에 실패했습니다: ${why}`,
  vspError: 'vsp 오류',

  // src/connection.mjs, src/vsp-launch.mjs, src/authguard.mjs
  badRecord: (list, n, edit, note) => `등록 정보가 올바르지 않아 연결하지 않았습니다: ${list}. 터미널에서 rapia system readonly "${n}" on|off, rapia system options "${n}" --${edit} 또는 rapia system add로 고치세요.${note}`,
  vspNotFound: 'vsp를 찾을 수 없습니다.',
  addressChanged: (n, note) => `등록 뒤에 주소나 아이디가 바뀌었습니다. 터미널에서 rapia system set-password "${n}"으로 비번을 다시 등록하세요.${note}`,
  noPassword: (n, note) => `비번이 등록되지 않았습니다. 터미널에서 rapia system set-password "${n}" 명령으로 등록하세요.${note}`,
  probeFailed: (text) => `연결 확인 조회가 실패했습니다: ${text}`,
  launchReadOnlyCts: '읽기 전용 시스템에서는 CTS를 만들 수 없습니다',
  launchAuthBad: '인증 방식이 올바르지 않습니다',
  launchExtraFormat: '추가 옵션 형식이 올바르지 않습니다',
  launchNoPassword: '비번이 등록되지 않았습니다',
  launchCookieMissing: (file) => `쿠키 파일을 찾을 수 없습니다: ${file}`,
  authIdBad: '시스템 ID 형식이 올바르지 않습니다.',
  authLockFailed: '로그인 실패 기록(state/auth-fail.json)을 잠그지 못했습니다.',
  authFormatBad: '로그인 실패 기록(state/auth-fail.json)의 형식이 올바르지 않습니다.',

  // rapia_vsp
  vspBadAction: 'action은 status, install, update, rollback 중 하나여야 합니다.',
  vspUserSpecified: '사용자가 지정한 vsp는 RAPIA가 바꾸지 않습니다.',
  vspUserSpecifiedInstall: 'RAPIA_VSP_PATH로 vsp를 직접 지정한 상태입니다. 지정을 없앤 뒤 설치하세요.',
  vspReconnect: '연결을 끊었습니다. 다시 연결하세요.',
  vspEnded: '세션이 끝나 vsp를 바꾸지 않았습니다.',
  vspAborted: '세션이 끝나 내려받기를 멈췄습니다.',
  vspNotice: (latest, current) => `vsp 새 버전 v${latest}이 있습니다(현재 v${current}). 올리려면 "vsp 업데이트해"라고 하세요.`,
  vspVersionUnknown: '알 수 없는 버전',
  vspStatusUnknown: 'vsp: 확인하지 못했습니다',
  vspLocation: (file) => `vsp 위치: ${file}`,
  vspVersionLine: (version) => `vsp 버전: v${version}`,
  vspKind: (userSpecified) => `종류: ${userSpecified ? '사용자 지정 파일(RAPIA_VSP_PATH)' : 'RAPIA가 관리하는 사본'}`,
  vspLatest: (latest, updateAvailable) => `최신 버전: v${latest} (${updateAvailable ? '업데이트 가능' : '최신 상태'})`,
  vspLatestUnknown: '최신 버전: 확인하지 못했습니다',
  vspKeptFailed: '보관 중인 이전 버전: 확인하지 못했습니다',
  vspKept: (kept) => `보관 중인 이전 버전: ${kept === 'unknown' ? '버전 미확인' : 'v' + kept}`,
  vspKeptNone: '보관 중인 이전 버전: 없음',
  vspDidInstall: (version) => `vsp ${version}을 설치했습니다.`,
  vspDidUpdate: (from, to) => `vsp를 ${from}에서 ${to}로 올렸습니다.`,
  vspDidRollback: (from, to) => `vsp를 ${from}에서 ${to}로 되돌렸습니다.`,

  // src/hints.mjs
  hintEnableTransports: 'CTS 생성이 이 vsp 버전에서 지원되지 않습니다. ADT에서 직접 만든 뒤 번호를 알려 달라고 사용자에게 요청하세요.',
  hintCorrNr: 'CTS 번호가 필요합니다. 임의로 고르지 말고 사용자에게 어느 CTS에 작업할지 물으세요. 요청 번호가 아니라 하위 태스크 번호가 필요할 수 있습니다.',
  hintCloudImport: 'Cloud에서는 ImportFromFile 대신 WriteSource(mode: create)로 생성하세요.',
  hintLocked: '다른 사용자나 다른 세션이 이 오브젝트를 잠그고 있습니다. 잠금이 풀린 뒤 다시 시도하세요.',
  hintWriteSourceMissing: '실제로 있는 오브젝트라면 WriteSource(mode: update) 대신 EditSource를 쓰세요.',
  hintRunQuery: 'SQL을 컬럼과 조건마다 줄바꿈하고, 긴 IN 목록은 범위 조건으로 바꾸세요.',
  hintNoAuth: '접속 계정에 권한이 없습니다. 다른 방법을 지어내지 말고 사용자에게 알리세요.',
  hintReadOnly: '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.',
};
