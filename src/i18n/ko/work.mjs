// Texts of the work gate (src/work-gate.mjs; WORK_MSG there reads this area) and of the declare tools.
export default {
  appUndeclared: '이 대화의 앱 폴더를 정하지 않아 SAP에 쓰지 않았습니다. rapia_app_find로 앱 폴더를 찾고(없으면 사용자에게 물어 rapia_app_create로 만든 뒤) rapia_work_app으로 정하세요. 폴더 없이 작업하는 것은 사용자가 그렇게 하라고 했을 때만 rapia_work_app의 none으로 정하세요.',
  ctsUndeclared: '이 작업의 CTS를 정하지 않아 SAP에 쓰지 않았습니다. 사용자에게 "사용할 CTS가 있습니까?"라고 물어, 있으면 받은 번호를 rapia_work_cts로 정하고, 없으면 새 CTS의 설명을 받아 rapia_cts_create로 만드세요.',
  ctsMismatch: (given, declared) => `이 호출의 CTS(${given})가 이 작업에 정한 CTS(${declared})와 달라 SAP에 쓰지 않았습니다. 정한 CTS로 다시 부르세요. 다른 CTS를 써야 하면 먼저 사용자에게 묻고, 사용자가 바꾸라고 한 뒤에만 rapia_work_cts로 바꾸세요.`,
  // otherTypes: the types this name is registered under when the call's type is not one of them.
  newName: (label, otherTypes = []) => `${label}은(는) 아직 없는 오브젝트라 SAP에 쓰지 않았습니다. 새로 만들 오브젝트는 사용자에게 이름을 확인받은 뒤 rapia_work_names로 이름과 종류를 등록하세요. 스스로 등록하지 마세요.`
    + (otherTypes.length ? ` 이 이름은 ${otherTypes.join(', ')} 종류로만 등록돼 있습니다. 종류가 다른 오브젝트는 따로 확인받아 등록해야 합니다.` : ''),
  lookupFailed: (label, reason) => `${label}이(가) 이미 있는 오브젝트인지 확인하지 못해 SAP에 쓰지 않았습니다(${reason}). 다시 시도하거나, 사용자에게 이 이름을 확인받은 뒤 rapia_work_names로 이름과 종류를 등록하면 쓸 수 있습니다.`,
  pending: (n) => `[RAPIA] 작업이 끝나면 rapia_app_history로 이력을 기록하세요 (기록하지 않은 쓰기 ${n}건).`,
  ctsAutoDeclared: (no) => `[RAPIA] 이 작업의 CTS를 ${no}(으)로 정했습니다.`,
  ctsKept: (declared, created) => `[RAPIA] 이 작업에는 이미 CTS ${declared}가 정해져 있어 새 CTS ${created}(으)로 바꾸지 않았습니다. 새 CTS를 쓰려면 사용자에게 묻고, 사용자가 바꾸라고 한 뒤에만 rapia_work_cts로 바꾸세요.`,
  nameUnknown: (tool) => `${tool}가 만들 오브젝트의 이름을 알 수 없어 SAP에 쓰지 않았습니다. 이 도구로 새 오브젝트를 만들어야 하면 사용자에게 알리세요.`,
  ctsNotConnected: '연결된 시스템이 없습니다. 먼저 rapia_connect로 연결하세요.',
  ctsReadOnly: '이 시스템은 읽기 전용이라 CTS를 정할 수 없습니다.',
  ctsBad: 'transport는 CTS 번호(예: ABCK900001) 또는 "$TMP"여야 합니다.',
  namesEmpty: 'names에 사용자가 확인한 새 오브젝트를 { name, type } 모양으로 하나 이상 넘기세요.',
  entryBad: 'names의 항목은 이름과 종류를 함께 적은 { name, type } 모양이어야 합니다 (예: { "name": "ZR_ORDER", "type": "DDLS" }). 아무 이름도 등록하지 않았습니다.',
  typeBad: (v) => `오브젝트 종류로 쓸 수 없는 값입니다: ${JSON.stringify(String(v ?? ''))}. 영문과 숫자 4자의 종류 코드를 쓰세요 (CLAS 클래스, INTF 인터페이스, DDLS CDS 뷰, BDEF 동작 정의, SRVD 서비스 정의, SRVB 서비스 바인딩, DDLX 메타데이터 확장, TABL 테이블, PROG 프로그램, FUGR 함수 그룹, FUNC 함수 모듈, DEVC 패키지). 아무 이름도 등록하지 않았습니다.`,
  nameBad: (v) => `오브젝트 이름으로 쓸 수 없는 값입니다: ${JSON.stringify(String(v ?? ''))}. 영문 대문자, 숫자, 밑줄, 슬래시, $만 40자 이내로 쓸 수 있습니다. 아무 이름도 등록하지 않았습니다.`,
  appBoth: 'none과 folder를 함께 넘길 수 없습니다. 폴더 없이 작업하면 none: true만, 앱 폴더가 있으면 root와 folder만 넘기세요.',
  searchMissing: '이 vsp에 SearchObject 도구가 없음',
  searchUnreadable: '검색 결과를 읽을 수 없음',
  connectionLost: '확인하는 동안 연결이 끊어짐',
  // Answers of the relay's declare tools (src/relay.mjs).
  appNone: '이 대화는 앱 폴더 없이 작업한다고 정했습니다. 사용자가 폴더 없이 하라고 한 경우에만 이렇게 합니다.',
  appSet: (folder) => `이 대화의 앱 폴더를 ${folder}(으)로 정했습니다.`,
  ctsSet: (value) => `이 작업의 CTS를 ${value}(으)로 정했습니다. 쓰기 도구의 transport에는 이 값을 넘기세요.`,
  namesRegistered: (list) => `등록한 새 오브젝트 이름: ${list}`,
};
