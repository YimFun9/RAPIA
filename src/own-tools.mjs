// Definitions of the relay's own rapia_* tools (names, Korean descriptions, input schemas).

export const LOG_LIMIT_MAX = 200;

const noInput = { type: 'object', properties: {}, additionalProperties: false };

export const OWN_TOOLS = [
  {
    name: 'rapia_systems',
    description: '등록된 SAP 시스템 목록과 현재 연결된 시스템을 보여줍니다.',
    inputSchema: noInput,
  },
  {
    name: 'rapia_connect',
    description: 'SAP 시스템에 연결합니다. 이미 연결된 시스템이 있으면 끊고 새 시스템으로 바꿉니다. 사용자가 이번 요청에서 연결할 시스템을 직접 지정했을 때만 부르세요. 사용자가 이번 메시지에서 /rapia:connect로 같은 시스템을 지정한 경우가 아니면 Claude Code가 사용자에게 확인 창을 띄웁니다.',
    inputSchema: {
      type: 'object',
      properties: { system: { type: 'string', description: 'rapia_systems 목록의 번호 또는 시스템 이름' } },
      required: ['system'],
    },
  },
  {
    name: 'rapia_disconnect',
    description: '현재 SAP 시스템 연결을 끊습니다. 보조 조회 연결도 끊습니다.',
    inputSchema: noInput,
  },
  {
    name: 'rapia_status',
    description: '현재 연결 상태(시스템, 읽기 전용 여부, 인증 방식, vsp 버전, 터미널 명령 위치)를 보여줍니다.',
    inputSchema: noInput,
  },
  {
    name: 'rapia_system_save',
    description: 'SAP 시스템을 등록하거나 정보를 고칩니다. 비번과 쿠키는 받지 않으며 터미널에서 넣어야 합니다. 새 시스템의 인증 방식은 saml(기본) 또는 cookie만 정할 수 있고, cookie 시스템의 쿠키 파일은 RAPIA가 정한 기본 위치에 만들어집니다. basic 시스템은 터미널에서 등록합니다. 주소, SID, 클라이언트, 환경, 인증 방식 등 보호 항목은 기존 시스템에서 바꿀 수 없습니다. 환경과 인증 방식은 새 시스템을 만들 때만 정합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '시스템 이름' },
        customer: { type: 'string', description: '고객사' },
        env: { type: 'string', enum: ['dev', 'qa', 'prd'], description: '환경 (새 시스템에만 적용)' },
        url: { type: 'string', description: 'https:// 로 시작하는 주소 (새 시스템에만 적용)' },
        client: { type: 'string', description: '클라이언트 (숫자 3자리, 새 시스템에만 적용)' },
        sid: { type: 'string', description: 'SID (영숫자 3자, 새 시스템에만 적용)' },
        language: { type: 'string', description: '로그인 언어 (영문 2자)' },
        auth: { type: 'string', enum: ['saml', 'cookie'], description: '인증 방식 (새 시스템에만 적용). 로그인에 휴대폰 패스코드 같은 2단계 인증이 있으면 cookie, 없으면 saml(기본)' },
        user: { type: 'string', description: '로그인 아이디 (SAML이면 보통 이메일 주소, cookie 시스템에는 필요 없음)' },
        sapUser: { type: 'string', description: 'SAP 사용자 ID (CTS 작업 소유자, 영문/숫자/밑줄 12자 이내). 로그인 아이디와 다를 수 있으며 로그인에는 쓰지 않습니다' },
        transportTarget: { type: 'string', description: 'CTS 대상 (새 CTS가 놓이는 이관 대상, 예: /XXX_ATO/, 30자 이내). 빈 값이면 지웁니다' },
        softwareComponent: { type: 'string', description: '소프트웨어 컴포넌트 (새 이관용 패키지에 넣는 값, 예: ZCUSTOM_DEVELOPMENT, 영문/숫자/밑줄/슬래시 30자 이내). 사용자에게 받은 값만 넣고 지어내지 마세요. 빈 값이면 지웁니다' },
      },
      required: ['name'],
    },
  },
  {
    name: 'rapia_log',
    description: 'RAPIA 사건 로그를 보여줍니다. 기본은 이번 세션의 로그입니다.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['session', 'today', 'all'], description: '범위 (기본 session)' },
        system: { type: 'string', description: '시스템 이름으로 거르기' },
        errorsOnly: { type: 'boolean', description: '오류만' },
        writesOnly: { type: 'boolean', description: '쓰기 도구 호출만' },
        limit: { type: 'integer', minimum: 1, maximum: LOG_LIMIT_MAX, description: '최대 줄 수 (기본 50)' },
      },
    },
  },
  {
    name: 'rapia_cts_create',
    description: '연결된 시스템에 새 CTS(트랜스포트 요청)를 만듭니다. 사용자가 "사용할 CTS가 없다"고 답하고 새 CTS의 설명을 알려준 뒤에만 호출하세요. 설명을 지어내지 마세요. CTS 릴리즈는 사용자가 직접 하며 어떤 도구로도 하지 않습니다.',
    inputSchema: {
      type: 'object',
      properties: {
        description: { type: 'string', description: '사용자가 알려준 새 CTS의 설명' },
        package: { type: 'string', description: '고치려는 오브젝트의 패키지. SearchObject로 조회해 넘기고 지어내지 마세요' },
        target: { type: 'string', description: 'CTS 대상(예: /XXX_ATO/). 사용자가 대상을 말한 경우에만 넘기고 지어내지 마세요. 없으면 RAPIA가 등록 값이나 사용자의 기존 CTS에서 찾습니다' },
        local: { type: 'boolean', description: '대상 없는 로컬 요청(이관할 수 없음)으로 만듭니다. 사용자가 로컬 요청을 명시적으로 요청한 경우에만 true로 넘기세요' },
      },
      required: ['description', 'package'],
    },
  },
  {
    name: 'rapia_read_other',
    description: '현재 연결은 그대로 두고, 다른 등록 시스템(예: QA)에 읽기 전용 보조 연결로 로그인해 읽기 도구 하나를 부릅니다. 보조 연결도 그 시스템에 로그인하는 연결입니다. 사용자가 그 시스템을 보라고 말한 경우에만 부르세요. 다른 시스템의 값이 필요하다고 판단되면 부르기 전에 사용자에게 먼저 물으세요. 이 대화에서 처음 조회하는 시스템이면 Claude Code가 사용자에게 확인 창을 띄웁니다. 쓰기 도구는 부를 수 없습니다.',
    inputSchema: {
      type: 'object',
      properties: {
        system: { type: 'string', description: 'rapia_systems 목록의 번호 또는 시스템 이름 (현재 연결과 다른 시스템)' },
        tool: { type: 'string', description: '부를 읽기 도구 이름 (예: GetSource)' },
        arguments: { type: 'object', description: '그 도구에 넘길 인자' },
        reason: { type: 'string', description: '이 시스템을 왜 조회하는지 한 문장(예: "사용자가 요청한 QA 이관 확인"). 확인 창에 그대로 보입니다' },
      },
      required: ['system', 'tool', 'reason'],
    },
  },
  {
    name: 'rapia_vsp',
    description: 'RAPIA가 쓰는 vsp(SAP 연결 프로그램)를 확인하거나 설치, 업데이트, 되돌리기를 합니다. status는 읽기만 합니다. install은 GitHub(oisee/vibing-steampunk)에서 vsp 실행 파일을 내려받으므로 사용자가 동의한 뒤에만 부르세요. update와 rollback은 사용자가 요청할 때만 부르세요. install, update, rollback은 연결(보조 조회 연결 포함)이 있으면 먼저 끊습니다.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'install', 'update', 'rollback'], description: 'status(확인), install(설치), update(업데이트), rollback(이전 버전으로 되돌리기)' },
      },
      required: ['action'],
    },
  },
  {
    name: 'rapia_ui_language',
    description: 'RAPIA의 화면 언어를 정합니다(kor 또는 en). 사용자가 언어를 골랐을 때만 부르세요. SAP 연결이 필요 없습니다.',
    inputSchema: {
      type: 'object',
      properties: { language: { type: 'string', description: 'kor 또는 en' } },
      required: ['language'],
    },
  },
  {
    name: 'rapia_setup_status',
    description: '처음 설정에 필요한 상태(vsp 설치, rapia 명령의 PATH 등록, 등록된 시스템과 각 시스템의 비밀번호나 쿠키 준비 여부, 현재 연결)를 읽기만 해서 보여줍니다. 비번, 쿠키 내용, 로그인 아이디는 보여주지 않습니다.',
    inputSchema: noInput,
  },
  {
    name: 'rapia_app_find',
    description: '작업 폴더의 Dev 아래에서 앱 폴더를 찾습니다. 프로그램 ID, 폴더 이름의 일부로 찾고, query가 비어 있으면 전부 보여줍니다. 폴더마다 고객사, 프로그램 ID, 이력 파일, README 여부, 하위 폴더를 알려줍니다. README 머리말의 프로그램 ID로 연결된 폴더, README에 그 ID가 나오기만 하는 폴더(연결 미확인), 프로그램을 알 수 없는 폴더를 나눠 보여줍니다. SAP 연결 없이 동작하며 폴더 이름과 README 앞 40줄만 읽습니다.',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string', description: '작업 폴더(Claude Code를 연 폴더)의 절대 경로' },
        query: { type: 'string', description: '프로그램 ID(예: ZSD0100) 또는 폴더 이름의 일부. 비우면 전부' },
      },
      required: ['root'],
    },
  },
  {
    name: 'rapia_wiki_find',
    description: '작업 폴더의 Dev/Openwiki/<고객사>/openwiki에서 OpenWiki 문서를 찾고, query가 나오는 페이지를 많이 나오는 순으로 알려줍니다. 결과는 에이전트가 페이지를 읽고 답하기 위한 것입니다. customer를 비우면 연결된 시스템의 고객사를 씁니다. SAP 연결 없이 동작하며 파일을 읽기만 합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string', description: '작업 폴더(Claude Code를 연 폴더)의 절대 경로' },
        customer: { type: 'string', description: '고객사. 비우면 연결된 시스템의 고객사. 다른 고객사는 사용자가 말했을 때만' },
        query: { type: 'string', description: '프로그램 ID, 오브젝트 이름 또는 찾을 말. 비우면 위키 위치만' },
      },
      required: ['root'],
    },
  },
  {
    name: 'rapia_app_create',
    description: '작업 폴더의 Dev 아래에 앱 폴더(Dev/<고객사>-<앱 한글명>)를 만들고 README.md와 HISTORY.md 뼈대만 넣습니다. 앱 한글명은 사용자에게 받은 것만 넣고 지어내지 마세요. 같은 이름의 폴더가 있거나 같은 고객사의 폴더가 README 머리말로 이미 그 프로그램 ID에 연결돼 있으면 거절합니다. 다른 고객사의 폴더나 README에 그 ID가 나오는 폴더는 결과에 참고로 보여줍니다. SAP 연결 없이 동작합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string', description: '작업 폴더(Claude Code를 연 폴더)의 절대 경로' },
        customer: { type: 'string', description: '고객사 (연결된 시스템의 고객사, 비어 있으면 사용자에게 물은 값)' },
        name: { type: 'string', description: '사용자가 알려준 앱 한글명' },
        programIds: { type: 'array', items: { type: 'string' }, description: '프로그램 ID 목록 (예: ["ZSD0100"]). 신규 개발이라 아직 ID가 없으면 빈 목록 []' },
        package: { type: 'string', description: '패키지 (모르면 넘기지 않음)' },
      },
      required: ['root', 'customer', 'name', 'programIds'],
    },
  },
  {
    name: 'rapia_app_history',
    description: '앱 폴더의 이력 파일(HISTORY.md, 변경이력.md, CHANGELOG.md 가운데 있는 것)의 맨 아래에 기록 하나를 추가합니다. 이력 파일이 없을 때만 HISTORY.md를 만듭니다. 기존 줄은 바꾸지 않습니다. SAP 연결 없이 동작합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string', description: '작업 폴더(Claude Code를 연 폴더)의 절대 경로' },
        folder: { type: 'string', description: 'rapia_app_find나 rapia_app_create가 돌려준 앱 폴더 경로 (예: Dev/ACME-매출정산)' },
        date: { type: 'string', description: '날짜 YYYY-MM-DD (기본 오늘)' },
        title: { type: 'string', description: '한 줄 제목' },
        what: { type: 'string', description: '무엇을 바꿨는지' },
        why: { type: 'string', description: '왜 바꿨는지' },
        transport: { type: 'string', description: 'CTS 번호 (없으면 넘기지 않음)' },
        objects: { type: 'array', items: { type: 'string' }, description: '바꾼 오브젝트 이름들' },
      },
      required: ['root', 'folder', 'title', 'what', 'why'],
    },
  },
  {
    name: 'rapia_app_file',
    description: '검증 데이터 파일(엑셀, CSV, TSV) 하나를 앱 폴더의 data 폴더로 옮기면서 [고객사]-환경-내용-날짜 이름을 붙입니다. 환경, 내용, 날짜는 사용자에게 묻고 확인받은 값만 넘기세요. 파일 내용은 바꾸지 않고, 같은 이름이 있으면 (2), (3)을 붙이며 덮어쓰지 않습니다. 고객사는 앱 폴더 README 머리말의 값을 씁니다. SAP 연결 없이 동작합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string', description: '작업 폴더(Claude Code를 연 폴더)의 절대 경로' },
        folder: { type: 'string', description: 'rapia_app_find나 rapia_app_create가 돌려준 앱 폴더 경로 (예: Dev/ACME-매출정산)' },
        source: { type: 'string', description: '옮길 파일의 절대 경로 (.xlsx .xls .xlsm .csv .tsv)' },
        env: { type: 'string', enum: ['dev', 'qa', 'prd'], description: '데이터를 뽑은 환경 (사용자에게 물은 값)' },
        content: { type: 'string', description: '데이터 내용 (조회 조건이나 대상, 사용자에게 확인받은 값)' },
        date: { type: 'string', description: '데이터를 뽑은 날 YYYY-MM-DD (기본 오늘)' },
        customer: { type: 'string', description: '고객사 (README 머리말에 고객사가 없을 때만 필요)' },
      },
      required: ['root', 'folder', 'source', 'env', 'content'],
    },
  },
  {
    name: 'rapia_work_app',
    description: '이 대화의 작업 앱 폴더를 정합니다. 앱 폴더를 정하기 전에는 SAP 쓰기 도구가 거절됩니다. rapia_app_find나 rapia_app_create가 돌려준 폴더를 넘기세요. none: true(폴더 없이 작업)는 사용자가 폴더 없이 하라고 말했을 때만 넘기세요. 다시 부르면 바뀝니다. SAP 연결 없이 동작합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string', description: '작업 폴더(Claude Code를 연 폴더)의 절대 경로' },
        folder: { type: 'string', description: '앱 폴더 경로 (예: Dev/ACME-매출정산)' },
        none: { type: 'boolean', description: '폴더 없이 작업 (사용자가 그렇게 말했을 때만 true)' },
      },
    },
  },
  {
    name: 'rapia_work_cts',
    description: '이 작업의 CTS를 정합니다. CTS를 정하기 전에는 CTS를 받는 쓰기 도구가 거절되고, 정한 것과 다른 CTS로 부르면 거절됩니다. 사용자가 알려준 번호만 넘기고, 이미 정한 CTS를 바꾸는 것은 사용자가 바꾸라고 말한 뒤에만 하세요. rapia_cts_create로 만든 CTS는 자동으로 정해집니다. 연결된, 읽기 전용이 아닌 시스템이 있어야 합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        transport: { type: 'string', description: 'CTS 번호 (예: ABCK900001) 또는 로컬이면 "$TMP"' },
      },
      required: ['transport'],
    },
  },
  {
    name: 'rapia_work_names',
    description: '새로 만들 오브젝트의 이름과 종류를 등록합니다. SAP에 아직 없는 오브젝트를 만드는 쓰기는 이름과 종류가 모두 등록한 것과 같을 때만 통과합니다. 같은 이름이라도 종류가 다르면(예: CDS 뷰와 같은 이름의 동작 정의) 따로 등록해야 합니다. 사용자가 확인한 이름과 종류만 그대로 넘기고, 스스로 정해 등록하지 마세요. 부를 때마다 더해집니다.',
    inputSchema: {
      type: 'object',
      properties: {
        names: {
          type: 'array',
          description: '사용자가 확인한 새 오브젝트들',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: '오브젝트 이름 (예: ZR_ORDER)' },
              type: { type: 'string', description: '종류 코드 4자: CLAS 클래스, INTF 인터페이스, DDLS CDS 뷰, BDEF 동작 정의, SRVD 서비스 정의, SRVB 서비스 바인딩, DDLX 메타데이터 확장, TABL 테이블, PROG 프로그램, FUGR 함수 그룹, FUNC 함수 모듈, DEVC 패키지' },
            },
            required: ['name', 'type'],
          },
        },
      },
      required: ['names'],
    },
  },
];
export const OWN_NAMES = new Set(OWN_TOOLS.map((t) => t.name));

