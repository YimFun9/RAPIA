// Texts of rapia_cts_create (src/cts-create.mjs).
export default {
  timeoutNote: 'CTS가 만들어졌을 수 있습니다. 다시 만들지 말고 사용자에게 ADT에서 확인해 달라고 하세요.',
  packageRequired: '패키지가 필요합니다. 고치려는 오브젝트의 패키지를 SearchObject로 조회해 package로 넘기세요.',
  ownerUnknown: 'CTS 소유자로 쓸 SAP 사용자 ID를 알 수 없습니다. 사용자에게 SAP 사용자 ID(예: ADT의 Transport Organizer에 보이는 소유자)를 물어 rapia_system_save의 sapUser로 저장한 뒤 다시 시도하세요.',
  ownerHint: (id) => `SAP가 CTS 작업(task) 소유자를 받아들이지 않았습니다. 등록된 SAP 사용자 ID(${id})가 맞는지 사용자에게 확인하세요.`,
  targetUnknown: 'CTS 대상을 알 수 없습니다. 사용자에게 CTS 대상(ADT의 Transport Organizer에서 요청이 놓이는 폴더 이름, 예: /XXX_ATO/)을 물어 rapia_system_save의 transportTarget으로 저장한 뒤 다시 시도하세요. 로컬 요청으로 만들려면 사용자가 그렇게 말한 경우에만 local: true를 넘기세요.',
  severalTargets: (list) => `사용자의 기존 CTS에 여러 대상이 보입니다: ${list}`,
  severalOwners: (list) => `사용자의 기존 CTS에 여러 소유자가 보입니다: ${list}`,
  lookupFailed: (reason) => `기존 CTS 목록(ListTransports)을 조회하지 못해 CTS 소유자나 대상을 정하지 못했습니다: ${reason}`,
  ownerSaved: (id) => `CTS 소유자 ${id}(을)를 기존 CTS에서 찾아 저장했습니다. 본인 ID가 아니면 사용자에게 알리세요.`,
  targetSaved: (value) => `CTS 대상 ${value}(을)를 기존 CTS에서 찾아 저장했습니다.`,
  noTarget: '없음(로컬 요청)',
  targetVerified: (shown) => `대상: ${shown} (SAP에서 확인)`,
  targetUnverified: (shown) => `대상: ${shown} (SAP에서 확인하지 못함)`,
  targetMismatch: (requested, actual) => `[RAPIA 경고] 요청한 대상(${requested})과 실제 대상(${actual})이 다릅니다. 이 CTS를 쓰지 말고 즉시 사용자에게 알리세요.`,
};
