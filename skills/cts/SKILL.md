---
name: cts
description: WriteSource, EditSource, CreateTable, ImportFromFile, Activate처럼 SAP에 쓰는 도구를 부르기 전이나 패키지(CreatePackage)를 만들려 할 때, 그리고 응답이 CTS 번호가 없다고 할 때 사용할 CTS(트랜스포트 요청)를 정하려고 사용 / Use to decide which CTS (transport request) to use before calling a SAP write tool such as WriteSource, EditSource, CreateTable, ImportFromFile or Activate, before creating a package, and when a response says there is no CTS number
---

# CTS 정하기

언어: 언어 설정이 `en`이면(서버 안내문이 영어이거나 `rapia_status`·`rapia_setup_status`에 `Language: English (en)` 줄이 있으면) 사용자에게 영어로 말하고, 이 스킬의 정해진 말과 인용된 응답은 맨 끝 `## English phrases` 표의 영어 문구를 씁니다.

작업이란 사용자의 요청 하나입니다. 새 요청, 다른 프로그램이나 패키지, 다른 시스템은 새 작업입니다.

CTS를 정하기 전에 change 스킬이 말하는 대로 변경 계획과 새 오브젝트 이름을 사용자에게 보여주고 승인을 받습니다. CTS 번호나 CTS 설명을 받은 것은 수정 승인이 아닙니다. 계획이 승인되지 않았으면 CTS가 정해졌더라도 쓰지 않습니다.

1. CTS를 스스로 고르지 않습니다. 이전 작업에서 쓴 CTS는 사용자에게 묻기 전에는 다시 쓰지 않습니다. 새 작업이 시작되면 아래 질문을 다시 묻습니다.
2. 작업의 첫 쓰기 전에 사용자에게 이렇게 묻습니다: `사용할 CTS가 있습니까?`
3. 있다고 하면 번호를 받아 바로 `rapia_work_cts`를 `{ transport }`로 불러 이 작업의 CTS로 정하고, 그 작업 안에서는 모든 쓰기 도구 호출에 `transport` 인자로 같은 번호를 넘깁니다. 사용자가 준 번호만 넘깁니다. CTS를 정하기 전의 쓰기와 정한 것과 다른 번호로 부른 쓰기는 RAPIA가 거절합니다. 작업 중에 다른 번호를 써야 할 것 같으면 사용자에게 다시 묻고, 사용자가 바꾸라고 한 뒤에만 `rapia_work_cts`로 바꿉니다.
4. 없다고 하면 새 CTS의 설명만 사용자에게 묻습니다(설명은 CTS의 이름입니다). 설명을 지어내지 않습니다. 사용자에게 패키지를 묻지 않습니다. 고치려는 오브젝트의 패키지를 `SearchObject`로 조회해 `package`로 넘깁니다(필수, 지어내지 않습니다). 그다음 `rapia_cts_create`를 부르고, 돌려받은 번호를 `transport`로 씁니다. 이 도구는 연결된, 읽기 전용이 아닌 시스템이 있어야 합니다. 만든 번호는 RAPIA가 이 작업의 CTS로 스스로 정하고 결과에 `[RAPIA] 이 작업의 CTS를 <번호>(으)로 정했습니다.` 줄을 붙이므로 `rapia_work_cts`를 다시 부르지 않습니다(대상 경고 줄이 붙은 경우는 정하지 않으며, 그 CTS를 쓰지 않습니다). 이미 다른 CTS가 정해져 있었다면 RAPIA는 바꾸지 않고 `이미 CTS ...가 정해져 있어` 줄을 붙입니다. 그때는 사용자에게 어느 CTS를 쓸지 묻고, 바꾸라고 하면 `rapia_work_cts`로 바꿉니다.
   - CTS 작업(task) 소유자는 등록된 SAP 사용자 ID(`sapUser`)이며, 없으면 RAPIA가 사용자의 기존 CTS에서 찾아 저장합니다. `CTS 소유자로 쓸 SAP 사용자 ID를 알 수 없습니다` 응답이면 사용자에게 SAP 사용자 ID를 물어 `rapia_system_save`의 `sapUser`로 저장한 뒤 다시 부릅니다. 지어내지 않습니다.
   - 결과에 `SAP가 CTS 작업(task) 소유자를 받아들이지 않았습니다` 줄이 붙으면 등록된 SAP 사용자 ID가 맞는지 사용자에게 확인합니다.
   - CTS 대상(새 CTS가 놓이는 이관 대상, 예: `/XXX_ATO/`)은 RAPIA가 사용자의 기존 CTS에서 찾아 `transportTarget`으로 기억합니다. `CTS 대상을 알 수 없습니다` 응답이면 사용자에게 CTS 대상을 묻습니다(ADT의 Transport Organizer에서 요청이 놓이는 폴더 이름). 답을 `rapia_system_save`의 `transportTarget`으로 저장한 뒤 다시 부릅니다. 지어내지 않습니다. 사용자가 대상을 직접 말했으면 `target`으로 넘깁니다. 대상 없는 로컬 요청(이관할 수 없음)은 사용자가 로컬 요청을 원할 때만 `local: true`로 만듭니다.
   - 결과의 `대상: <값> (SAP에서 확인)` 줄이 RAPIA가 만든 뒤 `GetTransport`로 다시 읽은 새 CTS의 대상입니다. 사용자에게 번호와 함께 알립니다. `대상: <값> (SAP에서 확인하지 못함)`이면 요청한 값일 뿐 확인된 대상이 아니라고 함께 알립니다. `[RAPIA 경고] 요청한 대상(...)과 실제 대상(...)이 다릅니다` 줄이 있으면 그 CTS를 쓰지 않고 즉시 사용자에게 알립니다.
   - 결과에 `CTS 소유자 <ID>(을)를 기존 CTS에서 찾아 저장했습니다` 또는 `CTS 대상 <값>(을)를 기존 CTS에서 찾아 저장했습니다` 줄이 있으면 사용자에게 그 값을 알립니다. `기존 CTS 목록(ListTransports)을 조회하지 못해` 응답이면 소유자를 묻지 말고 그 이유를 사용자에게 전합니다.
   - RAPIA는 이 생성 한 번만을 위해 따로 짧게 로그인한 vsp(약 2초)로 CTS를 만들고 바로 끝냅니다. 평소 연결에는 CTS를 바꾸거나 릴리즈하는 기능이 없습니다. 이 방식으로 CTS가 실제로 만들어지는지는 시스템마다 아직 확인해야 합니다.
   - 결과에 `CTS 생성이 이 vsp 버전에서 지원되지 않습니다` 안내가 붙거나 생성이 실패하면, 다른 방법을 찾지 말고 사용자에게 ADT에서 직접 만든 뒤 번호를 알려 달라고 요청합니다.
   - 시간 초과로 끝나면 CTS가 만들어졌을 수 있으니 다시 만들지 말고 사용자에게 ADT에서 확인해 달라고 합니다.
5. `transport`에 `"$TMP"`를 넘기는 것은 사용자가 로컬이라고 말했거나, 그 오브젝트의 패키지를 읽어 `$TMP`로 확인한 경우에만 합니다. 확실하지 않으면 2번의 질문을 합니다. `$TMP`도 `rapia_work_cts`로 정합니다.
6. `$TMP`로 보낸 쓰기를 vsp가 CTS 없이 처리하는지는 실제 시스템에서 아직 확인하지 못했습니다. 결과에 `[RAPIA 경고] 로컬($TMP)이라고 했지만 CTS ...에 등록된 것으로 보입니다` 줄이 있으면 다음 쓰기를 하지 말고 즉시 그 번호와 함께 사용자에게 알립니다.
7. `transport` 없이 쓰면 RAPIA가 거절합니다. 이 거절은 사용자에게 물으라는 뜻입니다. 다른 도구로 우회하지 않습니다.
8. 오류가 CTS 번호가 필요하다고 하거나 태스크를 언급하면 추측하지 말고 사용자에게 묻습니다.
9. 패키지 생성은 RAPIA에서 지원하지 않습니다(`CreatePackage`는 목록에 보이지만 기본으로 막혀 있어 부르면 거절됩니다. vsp가 전송 계층을 보내지 못해 SAP가 거절합니다). 패키지가 필요하면 CTS나 설명을 묻기 전에 먼저 사용자에게 ADT에서 직접 만들어 달라고 요청하고, 다른 도구로 만들려고 하지 않습니다. 아래는 사용자가 터미널에서 `CreatePackage`를 푼 경우에만 해당합니다. 이관용 패키지를 `CreatePackage`로 만들 때 RAPIA가 그 시스템에 기억한 소프트웨어 컴포넌트(`softwareComponent`)를 채워 보냅니다(결과에 `[RAPIA] 소프트웨어 컴포넌트 <값>을(를) 채워서 보냈습니다.` 줄). 처음이라 모르면 `소프트웨어 컴포넌트를 모릅니다` 응답이 옵니다. 그때 사용자에게 한 번만 물어(ADT에서 같은 상위 패키지 아래의 패키지를 열면 Transport Properties에 보입니다) `rapia_system_save`의 `softwareComponent`로 저장한 뒤 다시 부릅니다. 지어내지 않습니다. CTS 규칙(`transport`)은 그대로 적용됩니다.
10. 쓰기 작업이 끝나면 workspace 스킬이 말하는 대로 앱 폴더의 README와 이력 파일에 기록합니다(쓴 CTS 번호 포함).

## 하지 않는 것

- CTS 릴리즈는 사용자가 직접 합니다. 에이전트는 트랜스포트를 릴리즈, 삭제, 병합하지 않습니다. CTS를 바꾸는 도구(이름이 Release로 시작하거나 Transport가 들어 있는 도구, 조회용 ListTransports와 GetTransport 제외)는 RAPIA가 막습니다.
- 쓰기 결과의 마지막 줄에 대상 시스템이 적혀 있습니다. 의도한 시스템인지 확인하고, 다른 시스템이면 즉시 멈추고 사용자에게 알립니다.
- RAPIA가 거절한 일은 (막힌 도구, 삭제 막힘, 임의 실행 도구, CTS 변경 도구, 범용 도구, CTS 번호 없음, 읽기 전용, 보조 조회 거절, 로그인 막힘, 작업 관문의 앱 폴더와 CTS와 새 오브젝트 이름 거절 모두) 사용자에게 알리고, 다른 도구나 다른 연결이나 다른 경로로 우회하지 않습니다. 작업 관문에 걸렸다고 CTS를 스스로 골라 `rapia_work_cts`로 정하지 않습니다.
- 범용 `SAP` 도구는 사용할 수 없습니다. 개별 도구를 씁니다.
- `CallRFC`, `RunReport`, `RunReportAsync`, 이름이 Execute로 시작하는 도구는 임의의 함수나 프로그램을 실행할 수 있어 막혀 있습니다. 필요하면 사용자에게 알립니다.
- CTS를 지정할 수 없어 기본으로 막힌 쓰기 도구(`SetTextElements`, `CloneObject`, `MoveObject`, `DeployZip`, `InstallZADTVSP`, `InstallAbapGit`, `InstallDummyTest`)가 필요하면 사용자에게 알립니다. 사용자가 터미널에서 풀 수 있습니다.
- 오브젝트 삭제는 막혀 있습니다(Delete, Remove, Drop, Undeploy, Purge로 시작하는 도구). 다른 방법으로 시도하지 않고, 필요하면 사용자가 ADT에서 직접 합니다.
- 비번이나 쿠키를 대화에 적었더라도 되풀이하지 않고, 어떤 도구에도 넘기지 않고, 명령줄에 넣지 않습니다.

## English phrases

| 한국어 | English | 종류 |
| --- | --- | --- |
| 사용할 CTS가 있습니까? | Is there a CTS to use? | 말 |
| [RAPIA] 이 작업의 CTS를 <번호>(으)로 정했습니다. | [RAPIA] The CTS of this work is set to <number>. | 응답 |
| 이미 CTS ...가 정해져 있어 | CTS ... is already set for this work | 응답 |
| CTS 소유자로 쓸 SAP 사용자 ID를 알 수 없습니다 | The SAP user ID to use as the CTS owner is unknown | 응답 |
| SAP가 CTS 작업(task) 소유자를 받아들이지 않았습니다 | SAP did not accept the owner of the CTS task | 응답 |
| CTS 대상을 알 수 없습니다 | The CTS target is unknown | 응답 |
| 대상: <값> (SAP에서 확인) | Target: <value> (confirmed in SAP) | 응답 |
| 대상: <값> (SAP에서 확인하지 못함) | Target: <value> (could not be confirmed in SAP) | 응답 |
| [RAPIA 경고] 요청한 대상(...)과 실제 대상(...)이 다릅니다 | [RAPIA warning] The requested target (...) differs from the actual target (...) | 응답 |
| CTS 소유자 <ID>(을)를 기존 CTS에서 찾아 저장했습니다 | Found CTS owner <ID> in the existing CTS requests and saved it | 응답 |
| CTS 대상 <값>(을)를 기존 CTS에서 찾아 저장했습니다 | Found CTS target <value> in the existing CTS requests and saved it | 응답 |
| 기존 CTS 목록(ListTransports)을 조회하지 못해 | The list of existing CTS requests (ListTransports) could not be read | 응답 |
| CTS 생성이 이 vsp 버전에서 지원되지 않습니다 | This vsp version cannot create a CTS | 응답 |
| [RAPIA 경고] 로컬($TMP)이라고 했지만 CTS ...에 등록된 것으로 보입니다 | [RAPIA warning] You said local ($TMP), but this appears to be registered in CTS ... | 응답 |
| [RAPIA] 소프트웨어 컴포넌트 <값>을(를) 채워서 보냈습니다. | [RAPIA] Sent with the software component <value> filled in. | 응답 |
| 소프트웨어 컴포넌트를 모릅니다 | The software component is unknown | 응답 |
