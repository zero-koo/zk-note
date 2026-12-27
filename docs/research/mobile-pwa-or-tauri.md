# 리서치 — 모바일은 PWA로 충분한가, Tauri 모바일이 필요한가

- **날짜**: 2026-12-22 (모든 출처를 이날 확인했다)
- **관련**: `zk-note#6` · `docs/ARCHITECTURE.md` §12 미결 10 · ADR-0004, 0006, 0009, 0015
- **상태**: 잠정 결론. 실기기 확인(§1)이 남았다

## 추천

**PWA를 유지한다. Tauri 모바일은 지금 만들지 않는다.** 둘을 섞지도 않는다.

근거는 셋이다.

1. **꼭 필요한 것이 PWA에서 막힌 적은 없다.** 가상 기기에서 설치, 가짜 로그인 서버와의 왕복, 글 보존, 붙여넣기, 단축키를 확인했다. 서비스 워커를 넣으면(`zk-note#5`) 오프라인에서도 앱 화면이 뜬다. 노트는 연결돼야 보인다.
2. **찾은 문제는 대부분 Tauri로 옮겨도 남을 것으로 본다(추론).** Tauri도 같은 웹 코드를 시스템 WebView에서 돌린다. Android 체크박스 줄의 한글 깨짐과 늦은 재연결은 우리 쪽 코드에서 고칠 문제다.
3. **Tauri는 비용이 크고 얻는 것이 적다.** Apple 개발자 프로그램이 매년 99달러다. 로그인, 파일 저장, 배포, 업데이트 경로를 새로 만들어야 한다. PWA에 없는 iOS 공유 받기와 위젯은 Tauri에서도 Swift로 따로 짜야 한다.

PWA가 못 하는 것은 받아들여야 한다. iOS에서 다른 앱의 공유를 받지 못하고, 두 OS 모두 위젯과 앱 자체의 예약 알림이 없다. 마감 알림은 서버가 보내는 웹 푸시로만 만들 수 있다.

**아직 모르는 것**: 실제 로그인 완료, iOS에서 돌아온 뒤의 재연결, 웹 푸시 수신, 며칠 뒤의 데이터 보존, iPad 회전. 그래서 잠정 결론이다.

**다음 중 하나가 나오면 추천을 다시 본다.**

| 발견 | 바뀌는 방향 |
|---|---|
| 설치한 iPad 앱에서 Google 로그인이 끝나지 않고, 리디렉션을 고쳐도 안 된다 | iOS만 Tauri 검토 |
| `zk-note#5`에서 `persist()`를 넣은 뒤에도 보내지 않은 글이나 로그인이 사라진다 | Tauri 검토(글을 앱 파일에 저장) |
| 한글 입력이나 키보드가 깨지고 웹 코드로 못 고친다 | WebView에도 같은 증상이 있는지 먼저 확인 |
| 오너가 iOS 공유 받기, 위젯, 오프라인 예약 알림 중 하나를 필수로 정한다 | Tauri와 네이티브 코드 (2026-12-27: 안드로이드는 TWA 로 하자는 초안이 있다. ADR-0057) |

## 1. 오너 확인 목록

기기마다 10~15분이다. 배포된 앱에서 하고, 시험용 노트 하나를 만들어 쓴다. **1번이 가장 중요하다. 실패하면 거기서 멈추고 알려 주면 된다.**

### iPad Pro 11"

| | 할 일 | 볼 것 | 다르면 |
|---|---|---|---|
| 1 | Safari의 공유 메뉴에서 「홈 화면에 추가」를 누른다. 아이콘으로 열어 Google로 로그인한다 | 로그인된 앱 화면으로 돌아온다. 앱을 끄고 다시 열어도 로그인돼 있다 | 추천을 다시 본다 |
| 2 | 문단과 체크박스 줄에 「안녕하세요」를 친다 | 글자가 깨지지 않는다 | 추천을 다시 본다 |
| 3 | 긴 노트 맨 아래를 누르고, 키보드가 뜬 채로 가로로 돌린다 | 커서가 키보드에 가리지 않는다 | 추천을 다시 본다 |
| 4 | 앱을 2분 숨겼다가 돌아와 한 글자 친다 | 「저장 대기」가 5초 안에 「저장됨」이 된다 | 후속 2 |
| 5 | 비행기 모드에서 한 줄 쓰고 앱을 끈다. 비행기 모드를 **푼 뒤** 다시 연다 | 쓴 줄이 남아 있다 | 추천을 다시 본다 |
| 6 | 창 모드로 바꿔 창을 가장 작게 줄인다 | 왼쪽 위 메뉴 버튼을 누를 수 있다 | 후속 3 |
| 7 | 외장 키보드가 있으면 ⌘K를 누르고, 체크박스 줄에서 ⌘⇧↵를 누른다. 다른 앱에 다녀와 글자를 친다 | 검색창이 열린다. 체크박스가 「진행 중」이 된다. 돌아온 뒤에도 글자가 써진다 | 기록 |
| 8 | 트랙패드가 있으면 태스크 줄 위에 포인터를 올리고, 글자를 끌어 선택한다 | 줄의 버튼이 나타난다. 글자가 선택된다 | 기록 |

### Galaxy Z Fold8

2번과 4번은 접은 화면과 펼친 화면에서 한 번씩 한다.

| | 할 일 | 볼 것 | 다르면 |
|---|---|---|---|
| 1 | Chrome 메뉴에서 「홈 화면에 추가」를 누른다. 아이콘으로 열어 Google로 로그인한다 | 로그인된 앱 화면으로 돌아온다. 주소창이 보이면 적어 둔다(`zk-note#5` 뒤에 다시 본다) | 추천을 다시 본다 |
| 2 | 문단과 체크박스 줄에 「안녕하세요」를 평소 쓰는 키보드로 친다 | 체크박스 줄이 「ㅇㅏㄴ…」으로 깨지는지. 깨질 것으로 본다 | 깨지면 후속 1 |
| 3 | 글을 쓰다가 펼치고, 다시 접는다. 펼친 채 세로와 가로로 돌린다 | 화면이 새로고침되는지, 쓴 글이 남는지, 사이드바가 어느 방향에서 나오는지 | 후속 5. 글이 사라지면 추천을 다시 본다 |
| 4 | 앱을 2분 숨겼다가 돌아와 한 글자 친다 | 「저장 대기」가 5초 안에 「저장됨」이 된다. 늦을 것으로 본다 | 후속 2 |
| 5 | 비행기 모드에서 한 줄 쓰고 앱을 끈다. 비행기 모드를 **푼 뒤** 다시 연다 | 쓴 줄이 남아 있다 | 추천을 다시 본다 |

지금 앱은 서비스 워커가 없어 비행기 모드에서 새로 열면 뜨지 않는다. 정상이다.

**`zk-note#5` 뒤에 한 번**: 두 기기 모두 비행기 모드에서 한 줄 쓰고 앱을 끈 뒤 8일 넘게 열지 않는다. 다시 열었을 때 로그인과 쓴 줄이 남아 있는지 본다.

## 2. 무엇으로 쟀나

이 문서의 「실측」은 전부 **가상 기기** 결과다. 실기기로 잰 것은 없다.

| 표기 | 환경 | 한계 |
|---|---|---|
| **iPad 시뮬** | iPad Pro 11"(M5) 시뮬레이터, iOS 26.5 | 현재 버전 27.3보다 한 세대 낮다. 앱을 숨겨도 멈추지 않는다 |
| **iPhone 시뮬** | iPhone 17 시뮬레이터, iOS 26.5 | 위와 같다. 오너에게 iPhone 실기기가 없어 이 결과를 확인할 방법도 없다 |
| **Android 에뮬** | 폰·태블릿 에뮬레이터, Android 15, Chrome 124 | 현재 Chrome 159보다 오래됐다. localhost라 정식 설치(WebAPK)가 아닌 바로가기형 앱으로 깔렸다. 키보드는 Gboard이고 삼성 키보드가 아니다 |

시험 대상은 버리는 용도의 로컬 페이지다. 레포의 에디터 코드와 Convex 클라이언트를 그대로 불러오고 manifest와 서비스 워커를 붙였다. 배포된 앱은 Google 로그인 화면까지만 열었다.

각 결과에는 넷 중 하나를 붙인다.

- **실측(기기·OS)**: 위 가상 기기에서 직접 봤다.
- **문서로 확인**: 출처 번호는 §7에 있다.
- **확인 못 함(이유)**
- **추론**: 직접 보지 못했고 다른 결과에서 짐작했다.

## 3. 항목별 결과

### 한눈에 보기

| 항목 | iPhone | iPad | Android 폰 | Android 태블릿·펼친 폴드 |
|---|---|---|---|---|
| 오프라인 저장 | 된다. 화면이 뜨려면 서비스 워커가 필요하다 | 같다 | 같다 | 같다 |
| 백그라운드 | 숨기면 멈춘다. 재연결 시간은 모른다 | 같다 | 돌아와서 재연결까지 17~22초 | 같다 |
| 로그인 | 가짜 서버와의 왕복은 된다. 실제 완료는 모른다 | 같다 | 같다 | 같다 |
| 알림 | 설치해야 된다 | 같다 | 된다 | 된다 |
| 한글 입력 | 된다 | 된다 | **체크박스 줄에서 깨진다**(`zk-note#21`에서 고침) | **같다** |
| 화면 | 된다 | **창 버튼이 왼쪽 위를 덮는다** | 된다 | **접고 펼 때 새로고침된다** |
| 파일로 내보내기 | 되지만 앱을 덮는다 | 같다 | 된다 | 된다 |
| 공유 받기 | 안 된다 | 안 된다 | 정식 설치면 된다(문서) | 같다 |

### 3.1 오프라인 저장

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| 비행기 모드로 두고 다시 열기, Android | 화면이 뜨고 IndexedDB의 글이 남아 있다 | 실측(Android 에뮬 15 폰·태블릿, Chrome 탭) |
| 앱 서버를 끊고 다시 열기, iOS | 같다. iPad는 뜨는 데 몇 초 걸려, 4초만 기다린 세 번 중 두 번은 글이 보이기 전이었다. 14초 기다린 두 번은 모두 떴다 | 실측(iPad·iPhone 시뮬 26.5 홈 화면 앱). 시뮬레이터의 인터넷은 살아 있었다 |
| `navigator.storage.persist()` | 설치한 앱은 `true`, Safari 탭은 `false` | 실측(iPad·iPhone 시뮬 26.5) |
| 같은 호출, Android | `false`. 바로가기형 설치라 정식 설치의 결과로 볼 수 없다 | 실측(Android 에뮬 15) |
| iOS의 7일 삭제 | 홈 화면 앱은 제외된다. Safari 탭은 7일간 쓰지 않으면 지워진다 | 문서로 확인 [1] |
| 공간이 모자랄 때의 삭제 | `persist()`를 받은 저장소는 건너뛴다. 못 받으면 오래된 것부터 통째로 지워진다 | 문서로 확인 [2][3] |
| 용량 | 두 OS 모두 한 사이트가 디스크의 60%까지 쓴다 | 문서로 확인 [2][4] |
| 며칠 뒤에도 남는지 | 확인 못 함(하루 안에 끝난 조사다) | §1 |

- 앱은 지금 `persist()`를 부르지 않는다. 불러야 한다.
- iOS에서 아이콘을 지우면 보내지 않은 글도 지워진다는 사용자 보고가 있다 [5].
- 오프라인에서 다시 열면 껍데기만 뜬다. 로그인 확인이 끝나지 않아 노트는 볼 수 없다(ADR-0015). Tauri로 바꿔도 같다.
- 서비스 워커는 설치할 때 첫 화면과 자산을 미리 담아야 한다. 시험 페이지가 이를 빠뜨렸을 때 오프라인 실행이 실패했다. 지금 앱에는 서비스 워커가 없다.

### 3.2 백그라운드

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| Android에서 앱 숨기기 | 약 5초 뒤 WebSocket이 끊긴다 | 실측(Android 에뮬 15) |
| 돌아온 뒤 재연결 | 17.1초, 19.4초(설치한 앱), 21.9초(탭) | 실측(Android 에뮬 15) |
| 화면에 돌아올 때 `online` 이벤트를 직접 보내면 | 1.7초, 2.1초, 2.3초. 한 번은 17.6초 | 실측(Android 에뮬 15) |
| iOS에서 숨긴 뒤 재연결 | 확인 못 함(시뮬레이터는 앱을 멈추지 않아 45초 뒤에도 연결이 살아 있었다. 파일 미리보기에 덮여 한 번 끊겼을 때는 1.4초에 붙었다) | §1 |
| 편집 중 내용 보존 | 돌아온 뒤 글이 그대로다. 앱이 강제로 꺼져도 IndexedDB에 남는다 | 실측(iPad·iPhone 시뮬 26.5, Android 에뮬 15 폰·태블릿) |
| 숨은 동안 동기화 | iOS는 Background Sync가 없다. Android는 있다 | 문서로 확인 [6] |

늦는 이유는 Convex 클라이언트의 재시도 간격이다. 실패할수록 최대 16초(±50%)까지 늘어나고, 화면에 돌아온 것을 알아채는 코드가 없다. `convex` 1.43.0 소스에서 확인했다. `online` 이벤트로 앞당길 수 있지만, 클라이언트가 끊긴 줄 아는 때만 듣는다. iOS가 끊김을 알리지 않으면 최대 60초 걸릴 수 있다(추론).

`zk-note#22`에서 고쳤다(2026-12-24). 실제 앱을 Android 에뮬 15(Chrome 124 탭)에서 1분 숨겼다 돌아온 뒤 서버의 첫 답까지, 고치기 전에는 16.2초, 18.4초, 18.8초였고 고친 뒤에는 0.4초, 1.0초, 1.0초였다. 더 큰 원인은 숨은 동안의 재시도였다. Android가 네트워크를 막으면 그 시도는 실패하지 않고 멈춰 있고, 돌아온 뒤의 시도도 그것이 끝난 뒤에야 연결됐다. 지금은 숨어 있는 동안 시도하지 않는다.

Tauri도 숨으면 멈춘다. iOS는 백그라운드로 간 앱을 곧 정지시킨다 [7]. Tauri 공식 플러그인에는 백그라운드 작업이 없다 [8].

### 3.3 로그인

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| 가짜 로그인 서버로 나갔다 돌아오기 | 설치한 앱 위에 앱 내 브라우저 화면이 열리고, 끝나면 앱으로 돌아온다. `localStorage`의 검증값도 남는다 | 실측(iPad·iPhone 시뮬 26.5, Android 에뮬 15 폰·태블릿) |
| 배포된 앱에서 실제 Google 화면 열기 | 이메일 입력 화면까지 막히지 않고 열렸다 | 실측(iPad 시뮬 26.5 홈 화면 앱, Android 에뮬 15 Chrome 탭) |
| 실제 계정으로 로그인 끝내기 | 확인 못 함(비밀번호와 동의는 이번 조사에서 하지 않기로 했다) | §1 |
| 설치 전 로그인이 이어지는지 | 이어지지 않는다. 앱과 Safari의 저장소가 따로다 | 실측(iPad 시뮬 26.5), 문서로 확인 [1] |

- iOS 사용자는 설치한 뒤 한 번 더 로그인해야 한다.
- 다른 프로젝트의 2026년 PR 두 건은 콜백이 앱으로 돌아오지 않았다고 적었다 [9]. 우리 시험에서는 돌아왔지만 OS 버전이 다르다. 실기기 확인 1번으로 둔 이유다.
- Google은 앱이 조종하는 WebView에서의 로그인을 금지한다 [10]. 그래서 Tauri 모바일은 로그인 경로를 새로 만들어야 한다. 데스크탑의 루프백(ADR-0009)은 앱이 백그라운드에서 멈추므로 쓰기 어렵다(추론).

![iPad 시뮬레이터: 홈 화면에 추가하는 화면과, 홈 화면 앱에서 연 Google 로그인 화면](mobile-pwa/ios-install-login.png)

### 3.4 알림

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| 알림 권한과 표시 | 설치한 앱에서 권한을 묻고 배너가 뜬다. Safari 탭에는 `Notification`이 없다 | 실측(iPad 시뮬 26.5) |
| 아이콘 배지 | 숫자가 뜬다 | 실측(iPad 시뮬 26.5) |
| Android 알림 권한 | 묻고 허용된다 | 실측(Android 에뮬 15) |
| 서버에서 보내는 웹 푸시 | iOS 16.4부터 설치한 앱에서 된다. 개발자 계정은 필요 없다 | 문서로 확인 [11] |
| 웹 푸시를 실제로 받기 | 확인 못 함(시뮬레이터의 푸시 등록이 실패했다) | 알림을 만들 때 본다 |
| 앱이 스스로 예약하는 알림 | 두 OS 모두 웹에는 없다 | 문서로 확인 [12] |
| Android 숫자 배지 | 없다. 안 읽은 알림이 있으면 점이 뜬다 | 문서로 확인 [13] |

Tauri 공식 플러그인은 예약 알림을 지원한다. 다만 iOS에 시간대 버그가 열려 있고, 서버 푸시는 공식 지원이 없다 [14]. 오프라인에서도 울리는 예약 알림은 Tauri에서만 된다.

![iPad 시뮬레이터: 알림 배너와 아이콘 배지](mobile-pwa/ios-notify-badge.png)

### 3.5 입력과 에디터

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| 한글, 일반 문단 | 정상 | 실측(iPad·iPhone 시뮬 26.5, Android 에뮬 15) |
| 한글, 체크박스 줄 | iOS는 정상. **Android는 「안녕」이 「ㅇㅏㄴㄴㅕㅇ」으로 깨진다**(폰 폭과 펼친 폴드 폭에서 각각 3회 중 3회). `zk-note#21`에서 고쳤다 | 실측(iPad·iPhone 시뮬 26.5, Android 에뮬 15 폰, Chrome 탭) |
| 한글 조합 이벤트 | iOS는 조합 이벤트를 보내지 않는다. `isComposing`이 늘 거짓이다 | 실측(iPad·iPhone 시뮬 26.5), 문서로 확인 [15] |
| ⌘K, ⌘⇧↵ | 페이지에 닿는다 | 실측(iPad·iPhone 시뮬 26.5) |
| Ctrl+K, Ctrl+Shift+Enter | 페이지에 닿는다. Meta+K는 Android가 가져간다 | 실측(Android 에뮬 15) |
| 체크박스 길게 누르기 | 상태 메뉴가 한 번 열린다 | 실측(iPad·iPhone 시뮬 26.5, Android 에뮬 15 폰·태블릿) |
| 화면 키보드 | 커서는 보인다. 위쪽 바는 밀려 나가고, Android에서는 아래 고정 바가 키보드 뒤로 숨는다 | 실측(iPad·iPhone 시뮬 26.5, Android 에뮬 15 폰·태블릿) |
| 길게 눌러 글자 선택, 복사, 붙여넣기 | 낱말이 선택되고 복사한 글자가 들어간다 | 실측(Android 에뮬 15 폰·태블릿) |
| ⌘A, ⌘C, ⌘V | 된다 | 실측(iPad 시뮬 26.5, Safari 탭) |
| 손가락으로 글자 선택, iOS | 확인 못 함(자동화 도구의 두 번 누르기가 느려 선택되지 않았다) | iPad는 §1 |
| 이미지 붙여넣기 | 업로드 코드가 불린다 | 실측(iPad 시뮬 26.5 Safari 탭, iPhone 시뮬 26.5, Android 에뮬 15) |
| 회전한 뒤의 키보드 | 확인 못 함(시뮬레이터가 회전 명령에 반응하지 않았다). 회전 뒤 키보드 높이를 놓치는 iOS 버그가 열려 있다 [16] | §1 |
| 앱을 오간 뒤 블루투스 키보드 | 확인 못 함(실제 키보드가 필요하다). iPhone 홈 화면 앱에서 입력이 멈춘다는 보고가 있다 [17] | §1 |

**Android의 한글 깨짐은 원인을 찾았다.** TipTap의 `TaskItem`은 줄 앞의 숨은 `<span>`에 체크박스의 라벨을 넣고, 글자를 칠 때마다 그 글자를 다시 쓴다(`@tiptap/extension-list`의 `task-item.ts`, `updateA11Y`). 이것이 조합을 끊는다. 같은 때 다시 쓰는 `aria-label` 속성은 조합을 끊지 않는다. 최신 3.35.3에도 같은 코드가 있다. Chrome 124와 Gboard에서만 쟀으므로 새 Chrome과 삼성 키보드에서도 깨지는지는 §1에서 본다. Tauri의 Android WebView도 Chromium이라 같은 문제가 날 것으로 본다(추론).

`zk-note#21`에서 그 `<span>`만 떼어 고쳤다(2026-12-23). 같은 에뮬레이터에서 노트의 체크박스 줄에 「안녕하세요」를 치면 고치기 전에는 13회 중 0회, 고친 뒤에는 30회 중 30회 그대로 써졌다.

![Android 에뮬레이터: 같은 글자를 문단과 체크박스 줄에 쳤을 때](mobile-pwa/android-checkbox-hangul.png)

![화면 키보드가 떴을 때. 왼쪽은 iPhone 시뮬레이터, 오른쪽은 Android 에뮬레이터](mobile-pwa/keyboard.png)

### 3.6 태블릿과 폴드

Galaxy Z Fold8의 해상도(바깥 1248×1972, 안쪽 1848×2448 [18])를 에뮬레이터에 넣어 봤다. 접는 동작은 해상도를 바꿔 흉내 냈다. Fold8의 기본 화면 밀도를 몰라 420dpi로 두고, 다른 값도 봤다.

| 화면 | CSS 폭 (420dpi) | 레이아웃(기준 760px) | 다른 밀도 |
|---|---|---|---|
| 접음 | 476 | 모바일 | 480dpi 416, 모바일 |
| 펼침, 세로 | 704 | **모바일** | 360dpi 822, 데스크탑 |
| 펼침, 가로 | 933 | 데스크탑 | 480dpi 816, 데스크탑 |

근거: 실측(Android 에뮬 15, Fold8 해상도).

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| 접고 펼치기 | 설치한 앱은 해상도를 바꿀 때마다 새로고침됐다(5회 이상). Chrome 탭은 한 번 바꿨을 때 그대로였다. 회전만 하면 그대로다 | 실측(Android 에뮬 15) |
| iPad 창 모드 | 앱 창이 375px까지 줄고 모바일 레이아웃 폭이 된다 | 실측(iPad 시뮬 26.5) |
| iPad 창 버튼 | **앱의 왼쪽 위를 덮는다.** `safe-area-inset`이 0이라 CSS로 피할 값이 없다 | 실측(iPad 시뮬 26.5), 문서로 확인 [19] |
| iPad 가로 | 확인 못 함(시뮬레이터가 회전 명령에 반응하지 않았다) | §1 |
| 트랙패드와 포인터 | 확인 못 함(실제 장치가 필요하다). `hover`와 포인터 이벤트는 두 OS 모두 지원한다 [6] | iPad는 §1 |
| Android 화면 나누기 | 확인 못 함(재지 않았다). 좁은 폭에서는 접은 화면과 같은 모바일 레이아웃이 된다(추론) | 없음 |

- 새로고침되면 스크롤과 커서 위치를 잃는다. 보내지 않은 글은 임시 저장이 되살린다.
- 앱의 모바일 화면은 왼쪽 위에 메뉴 버튼이 있다. iPad에서 창을 줄이면 가려질 것으로 본다(추론).

![Fold8 해상도의 시험 페이지. 접음, 펼침 세로, 펼침 가로](mobile-pwa/fold-widths.png)

![iPad 창 모드에서 창 버튼이 글자를 덮은 모습](mobile-pwa/ipad-window-buttons.png)

### 3.7 기기 기능

지금 꼭 필요한 것은 설치와 내보내기다. 공유 받기는 있으면 좋고, 위젯과 바로 가기, 앱 잠금은 요구사항에 없다. 필요성은 오너가 정한다.

| 기능 | iOS·iPadOS | Android | 근거 |
|---|---|---|---|
| 설치 | 「홈 화면에 추가」에서 「웹 앱으로 열기」가 켜져 있다. manifest가 없는 지금 앱도 앱처럼 열린다 | 설치 메뉴가 있다 | 실측(iPad 시뮬 26.5, Android 에뮬 15) |
| `.md` 내보내기(`<a download>`) | 미리보기 화면이 앱을 덮는다. 닫으면 상태가 그대로 돌아온다 | 다운로드 폴더에 저장된다 | 실측(iPad·iPhone 시뮬 26.5, Android 에뮬 15) |
| `navigator.share`로 내보내기 | 공유 창이 뜨고 「파일에 저장」이 있다 | 확인 못 함(번역 팝업이 버튼을 가렸다) | 실측(iPad 시뮬 26.5) |
| 다른 앱에서 공유 받기 | 안 된다 | 정식 설치면 된다 | 문서로 확인 [20] |
| 홈 화면 위젯 | 웹 API를 찾지 못했다 | 같다 | 문서로 확인(브라우저 호환성 자료와 Safari 노트에 없다 [6]) |
| 아이콘을 길게 눌러 바로 가기 | 안 된다 | 된다 | 문서로 확인 [6] |
| 생체 인증 | 패스키 API는 있다. 앱 잠금 기능은 없다 | 같다 | 문서로 확인 [6] |

![iPad 시뮬레이터: 다운로드가 앱을 덮은 모습과 공유 창](mobile-pwa/ios-file-save.png)

## 4. Tauri 2 모바일과 비교

Tauri는 빌드하지 않았다. 이 절은 전부 문서와 소스로 확인했다.

| | PWA | Tauri 모바일 |
|---|---|---|
| 돈 | 0 | Apple 매년 99달러 [21]. Google Play에 올리면 한 번 25달러 [22] |
| 무료로 iOS에 깔기 | 된다 | 7일마다 다시 빌드해 깔아야 한다 [23] |
| 배포 | 지금의 웹 배포 | TestFlight(빌드마다 90일 [24]), 스토어, APK 파일 |
| 업데이트 | 웹을 배포하면 끝 | updater 플러그인이 모바일을 지원하지 않아 ADR-0006의 경로를 쓸 수 없다 [8] |
| 심사 | 없다 | App Store는 「웹사이트를 다시 포장한 앱」을 거절하고(4.2), Google 로그인만 두면 다른 로그인도 요구한다(4.8) [25] |
| 로그인 | 지금 코드 그대로 | 시스템 브라우저와 딥 링크로 새로 만든다 |
| 임시 저장 | IndexedDB | 앱 파일. 더 안전하다 |
| 백그라운드 | 숨으면 멈춘다 | 같다. 공식 플러그인이 없다 [8] |
| 예약 알림 | 없다 | 있다 |
| 생체 인증 | 패스키만 | 공식 플러그인으로 앱 잠금도 된다 [8] |
| Android 공유 받기 | 있다 | 있다 |
| iOS 공유 받기, 위젯 | 없다 | Swift로 따로 짠다 |
| 키보드 | iOS 버그가 있다 | 같은 종류의 버그가 열려 있고, 네이티브 코드로 고쳤다는 댓글이 있다 [26] |
| 파일 저장 | iOS에서 공유 창으로 바꿔야 한다 | Android에서 0바이트로 저장되는 버그가 열려 있다 [27] |

**옮길 때 할 일**

- 셸과 빌드
  - Tauri를 2.12 이상으로 올린다. 지금 2.11.3은 iOS 27 SDK로 빌드하면 실행 직후 죽는다 [28].
  - 모바일에서 컴파일되지 않는 `lib.rs`의 updater를 떼고, 권한 파일을 나눈다.
  - 모바일 프로젝트를 만들고 iOS 27의 scene 설정을 넣는다. Android 저장소의 주소 방식도 첫 설치 전에 정한다.
- 앱 코드
  - 딥 링크 로그인을 만들고 `authRedirect.ts`에 그 주소를 더한다.
  - 파일 저장을 바꾸고, 업데이트 확인을 끄고, Android 뒤로 가기를 처리한다.
  - 데스크탑과 모바일의 동작을 나눈다.
- 배포
  - Apple 인증서와 개인정보 선언, Android 서명 키를 만든다. 2027년에는 Android 개발자 확인도 필요하다 [29].
  - 모바일 빌드용 CI를 만든다.
  - App Store에 올리면 두 번째 로그인을 넣는다.

**섞기를 고르지 않은 이유**

- Android만 Tauri: 공유 받기는 PWA에도 있다. 더 얻는 것은 예약 알림, 앱 잠금, 파일 저장소다. 그 대가로 로그인, 배포, 업데이트 경로가 하나 더 생긴다.
- iOS만 Tauri: 바라는 공유 받기와 위젯은 Swift 코드가 필요하다. 필요가 확정되기 전에 매년 99달러와 위 작업을 먼저 쓰게 된다.

## 5. `zk-note#5`(PWA 기본 설정)에 반영할 것

- manifest: `id`, `start_url`, `scope: "/"`, `display: "standalone"`, 192·512px 아이콘. iOS 아이콘용 `apple-touch-icon`도 둔다. iOS 알림은 `display` 값이 있어야 된다 [6].
- 서비스 워커: 설치할 때 첫 화면과 해시 붙은 자산을 미리 담는다. 다른 출처로 가는 요청과 로그인 콜백은 건드리지 않는다.
- 로그인한 뒤 `navigator.storage.persist()`를 부른다.
- 설치 안내에 「설치한 뒤 한 번 더 로그인한다」를 적는다.
- 완료 조건에 「설치한 앱을 끄고 오프라인으로 다시 열어 화면이 뜬다」를 넣는다.
- 선택: Android용 `share_target`과 `shortcuts`.

## 6. 후속 티켓 초안

조사할 때는 만들지 않았다. 위에서부터 급한 순서다.

1. **Android에서 체크박스 줄의 한글이 깨지지 않게 한다.** `zk-note#21`로 만들었고, `TaskNode`에서 라벨 글자가 든 숨은 `<span>`을 떼어 고쳤다(§3.5). 완료 조건: Android Chrome에서 체크박스 줄에 「안녕하세요」가 그대로 써진다.
2. **화면에 돌아오면 바로 다시 연결한다.** `visibilitychange`에서 Convex 재연결을 앞당긴다. 첫 시도가 실패해 17.6초 걸린 경우가 있으니 한 번 더 시도한다. 완료 조건: Android에서 1분 숨겼다 돌아와 5초 안에 연결된다. iOS는 확인 4번의 결과를 보고 정한다.
3. **iPad 창 모드에서 왼쪽 위 버튼을 누를 수 있게 한다.** iPad 확인 6번이 실패할 때만 만든다.
4. **iOS에서 `.md` 내보내기를 공유 창으로 바꾼다.** `saveFile`에서 `navigator.share({ files })`를 쓸 수 있는 iOS면 그것을 쓴다. 만들었다(`zk-note#23`, ADR-0024).
5. **접고 펼 때 보던 자리를 지킨다.** 실기기에서도 새로고침될 때만 만든다. 펼친 세로 화면에서 어떤 레이아웃을 쓸지도 함께 정한다.
6. **마감 알림을 웹 푸시로 보낸다.** 알림이 필요해질 때 만든다.

`isComposing`으로 한글 조합을 가려내는 코드는 iOS에서 동작하지 않는다. 지금 증상은 없으므로 티켓 대신 여기 남긴다.

## 7. 출처

모두 2026-12-22에 확인했다. ⚠️는 사용자 보고이거나 2차 자료라 근거가 약하다.

1. WebKit, Tracking Prevention — https://webkit.org/tracking-prevention/
2. WebKit, Updates to Storage Policy (2023) — https://webkit.org/blog/14403/updates-to-storage-policy/
3. MDN, Storage quotas and eviction criteria — https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
4. Chromium 소스 `quota_features.cc` — https://github.com/chromium/chromium/blob/main/storage/browser/quota/quota_features.cc
5. ⚠️ WebKit 325369 — https://bugs.webkit.org/show_bug.cgi?id=325369
6. MDN browser-compat-data 8.1.14 — https://github.com/mdn/browser-compat-data
7. Apple, Extending your app's background execution time — https://developer.apple.com/documentation/uikit/extending-your-app-s-background-execution-time
8. Tauri plugins-workspace `v2` 브랜치(플러그인마다 `Cargo.toml`의 지원 표) — https://github.com/tauri-apps/plugins-workspace
9. ⚠️ FlashCardApp PR 19 — https://github.com/Naijei1/FlashCardApp/pull/19 , wynteam PR 663 — https://github.com/warren-wyn-dev/wynteam/pull/663
10. Google, OAuth 2.0 Policies — https://developers.google.com/identity/protocols/oauth2/policies
11. WebKit, Web Push for Web Apps on iOS and iPadOS (2023) — https://webkit.org/blog/13878/
12. Chrome, Notification Triggers(개발 종료) — https://developer.chrome.com/docs/web-platform/notification-triggers
13. Chrome, Badging API — https://developer.chrome.com/docs/capabilities/web-apis/badging-api
14. Tauri 시간대 버그 — https://github.com/tauri-apps/plugins-workspace/issues/3256 , 서버 푸시 요청 — https://github.com/tauri-apps/tauri/issues/11651
15. WebKit 274700, Apple 엔지니어 답변(2024) — https://bugs.webkit.org/show_bug.cgi?id=274700
16. WebKit 336381, 259902 — https://bugs.webkit.org/show_bug.cgi?id=336381 , https://bugs.webkit.org/show_bug.cgi?id=259902
17. ⚠️ WebKit 334215 — https://bugs.webkit.org/show_bug.cgi?id=334215
18. Samsung, Galaxy Z Fold8 사양 — https://www.samsung.com/uk/smartphones/galaxy-z-fold8/specs/
19. ⚠️ WebKit 309666 — https://bugs.webkit.org/show_bug.cgi?id=309666
20. WebKit 194593 — https://bugs.webkit.org/show_bug.cgi?id=194593 , Android는 [6]
21. Apple, Program enrollment — https://developer.apple.com/help/account/membership/program-enrollment/
22. Google Play 등록비 — https://support.google.com/googleplay/android-developer/answer/6112435
23. Apple, About your developer account — https://developer.apple.com/help/account/basics/about-your-developer-account
24. Apple, TestFlight overview — https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/
25. Apple, App Review Guidelines — https://developer.apple.com/app-store/review/guidelines/
26. Tauri 9907, 10631 — https://github.com/tauri-apps/tauri/issues/9907 , https://github.com/tauri-apps/tauri/issues/10631
27. Tauri 플러그인 3356 — https://github.com/tauri-apps/plugins-workspace/issues/3356
28. tao 1340 — https://github.com/tauri-apps/tao/issues/1340
29. Android developer verification FAQ — https://developer.android.com/developer-verification/guides/faq
