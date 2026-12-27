# 리서치 — 안드로이드 앱을 TWA 로 만들 수 있는가

- **날짜**: 2026-12-27 (모든 출처를 이날 확인했다)
- **관련**: `zk-note#195`(이 시험) · `zk-note#196`(만들 앱) · ADR-0057(결정) · ADR-0026, 0031, 0045, 0048, 0055, 0056 · `docs/research/mobile-pwa-or-tauri.md`
- **표기**: 표시가 없는 결과는 이 시험에서 본 것이다. [번호]는 문서로 확인한 것, (소스)는 크로미엄이나 라이브러리의 소스로 확인한 것, (추론)은 거기서 끌어낸 것이다

TWA(Trusted Web Activity)는 앱이 크롬을 주소창 없이 띄우는 방법이다. 화면은 배포된 웹 앱이고, 앱이 더하는 것은 위젯과 버튼과 작은 창이다.

## 답

**된다.** 에뮬레이터에서 로그인과 노트와 못 보낸 글이 크롬과 이어졌고, 위젯, 빠른 설정 버튼, 다른 앱 위의 작은 창, 앱 이름으로 오는 알림이 돌았다.
알림은 까닭을 모르게 오지 않은 일이 한 번 있었다(§9).

알고 받아들여야 하는 것은 셋이다.

1. **웹 앱이 떠 있지 않을 때 작은 창에 적은 글은 다음에 앱을 열 때 노트나 태스크에 들어간다.** 그때까지는 그 휴대폰에만 있다(§3).
2. **크롬에서 켜 둔 알림은 옮길 때 말없이 꺼진다.** 앱을 처음 연 뒤 설정에서 다시 켜야 한다(§5).
3. **실제 갤럭시와 운영 주소에서는 보지 않았다**(§9).

## 1. 시험한 것

버리는 시험 앱이다. 코드는 브랜치 `zero-koo/android-twa-trial` 에만 있다(`android-trial/`, `src/lib/platform/trial-android-capture.ts`).

| | 환경 A | 환경 B |
|---|---|---|
| 에뮬레이터 | Android 15, Chrome 124 | Android 17, Chrome 149 |
| 웹 주소 | `http://localhost:4195` | `https://10.0.2.2.nip.io:4443` (이 시험만의 인증서) |

둘 다 이 레포의 배포용 빌드에 시험 코드를 더한 웹, 로컬 Convex, 가짜 로그인 서버, 디버그 키다. 실제 계정과 운영 웹은 쓰지 않았다.

시험은 zk-note#194 의 공유 받기와 적기가 들어가기 전의 웹으로 했다.

## 2. 앱을 여는 것

![왼쪽부터 주소창 없는 앱, 위젯, 설정 앱 위의 작은 창, 부분 높이 탭](android-twa/app-widget-capture-partial.png)

| 본 것 | 결과 |
|---|---|
| 주소창 없이 열린다 | A, B 에서 됐다. 처음에는 아래에 「Running in Chrome」 안내가 한 번 뜬다 |
| 크롬에서 로그인한 뒤 앱을 연다 | A, B 에서 로그인돼 있고 노트가 그대로 있다 |
| 크롬에서 끊긴 채 쓴 글이 있을 때 앱을 연다 | 앱에 그 글이 보이고, 이으면 서버로 간다 |
| 앱 안에서 다른 주소로 가서 로그인한다 | B 에서 됐다. 그 주소에 있는 동안 위에 주소 줄이 보이고, 돌아오면 사라진다 |
| 끊긴 채 앱을 연다 | B 에서 주소창 없이 열렸다. A(`localhost`)에서는 주소창이 보였다 |

크롬은 사이트의 `/.well-known/assetlinks.json` 을 보고 앱을 믿는다. **관계가 둘 다 있어야 한다**. `use_as_origin` 이 없으면 주소창은 없지만 글을
넘기는 길(§3)이 열리지 않는다.

```json
[{
  "relation": ["delegate_permission/common.handle_all_urls", "delegate_permission/common.use_as_origin"],
  "target": {
    "namespace": "android_app",
    "package_name": "<앱의 패키지 이름>",
    "sha256_cert_fingerprints": ["<서명 키의 SHA-256>"]
  }
}]
```

- 이 레포에서는 `public/.well-known/assetlinks.json` 에 두면 된다. Vercel 은 `vercel.json` 의 rewrite 보다 파일을 먼저 준다[1]. 지금은 파일이 없어 이 주소가 `index.html` 을 준다(추론).
- 넘기기(301, 302) 없이 `application/json` 으로 나가야 한다[2]. 배포한 뒤 `curl` 로 확인한다.
- 크롬은 믿은 결과를 기억해 끊긴 때 쓴다. 한 번도 믿은 적이 없는데 끊겨 있으면 주소창이 보인다(소스[3]).
- 기본 브라우저가 삼성 인터넷이면 그쪽으로 열릴 수 있다. 저장소가 달라 로그인이 보이지 않고(추론), 앱 이름으로 알림을 보내는 기능도 없다[4]. 앱이 크롬을 지정해야 한다.

## 3. 바로 적기

### 여는 곳

| 여는 곳 | 결과 |
|---|---|
| 홈 화면 위젯 | 한 번 누르면 작은 창이 뜬다. 위젯 안에는 글을 쓸 수 없다. 넣을 수 있는 화면 부품에 입력 칸이 없다[5] |
| 알림창의 빠른 설정 버튼 | 한 번 누르면 작은 창이 뜬다. PIN 으로 잠긴 화면에서는 PIN 을 묻고 푼 뒤에 뜬다 |
| 다른 앱의 공유 | 작은 창에 글이 채워져 뜬다. 인텐트를 직접 보내 봤다 |

작은 창은 설정 앱 위에 떴고, 저장하면 설정 앱으로 돌아갔다. 「다른 앱 위에 표시」 같은 권한은 필요 없었다. 여는 시간은 B 에서 세 번씩 재어 앱이 꺼져 있을 때 0.36~0.48초,
켜져 있을 때 0.06~0.14초였다. 접었다 펴는 크기로 바꿔도 쓰던 글이 남았다.

글자를 칠 때마다 파일에 적으면 쓰는 도중에 앱이 죽어도 글이 남았다. 창을 떠날 때만 적으면 잃었다.
공유로 채운 글과 쓰던 글이 겹칠 때는 시험 앱이 제대로 다루지 못한다. ADR-0057 에 규칙을 정해 두었다.

### 적은 글을 노트와 태스크에 넣는 길

앱이 글을 자기 파일에 적고, 크롬이 앱과 페이지 사이에 열어 주는 통로(postMessage)[6]로 웹 앱에 넘긴다. 웹 앱은 지금 있는 `PutCapturesIn` 으로 받아 outbox 에 넣고 「받았다」고 답한다. 앱은
그 답을 듣고 파일을 지운다.

| 때 | 본 것 |
|---|---|
| 웹 앱이 뒤에 살아 있다 | 저장하자마자 서버까지 갔다 |
| 앱도 크롬도 꺼져 있다 | 파일로 남고, 다음에 앱을 열 때 들어갔다. 위젯에 「넣기 전 1」이 보인다 |
| 끊겨 있다 | B 에서 「이 기기에 저장됨」이 되고, 이은 뒤 서버에 한 번 들어갔다. A 에서는 통로가 열리지 않아 파일로 남았다가 들어갔다 |
| 앱만 죽고 페이지는 살아 있을 때 새로 적었다 | 글은 페이지에 닿아 들어가지만 「받았다」가 앱에 오지 않아, 다음에 앱이 다시 넘긴다. 받은 글의 id 를 웹이 적어 두지 않으면 **글이 두 번 들어간다** |

**받은 id 는 IndexedDB 에 적어야 한다.** `localStorage` 에 적었더니 크롬이 곧 죽을 때 잃어 글이 또 두 번 들어갔다. IndexedDB 에 적으니 한 번만 들어갔다.

**한 번에 넘기는 양에 한도가 있다.** 글자 수로 합해 50만은 넘어갔고 110만은 실패했다. 안드로이드가 앱 사이에 주고받는 것을 모두 합해 1MB 로 막는다[7]. 시험 앱은 한꺼번에 넘겼다. 만들 때는 하나씩 넘기고
작은 창의 길이도 제한해야 한다. 한글 40만 자짜리 태스크는 통로를 지났지만 서버가 1MB 를 넘는다고 거절했다.

### 앱을 만들며 찾은 크롬의 동작

앱(`android/`)을 만들며 크롬 149 와 그 소스로 확인했다. 앱이 이것에 맞춘 방법은 ADR-0057 에 있다.

- **페이지가 듣는 보낸 쪽 주소는 `android-app://<사이트의 호스트>` 다.** 앱의 패키지 이름은 들어 있지 않다.
- **통로를 열었던 세션으로 새 화면을 열면, 페이지가 한 번 이동한 뒤 통로가 다시 열리지 않는다**(`PostMessageHandler`).
- **앱의 프로세스가 바뀌면 페이지의 말이 새 프로세스에 오지 않는다.** 크롬은 같은 번호의 세션을 다시 받아 주지만, 말을 건넬 곳은 처음 것을 그대로 쓴다(`ClientManager.newSession`).
- **앱이 죽은 채 크롬이 뒤로 가면 크롬이 그 세션을 치운다**(`cleanupUnusedSessions`). 떠 있던 화면은 다시 이어지지 않는다.
- **페이지가 뒤에 있으면 큰 글은 늦게 들어간다.** 49만 9천 자를 저장하고 12초 뒤에도 넣지 않았고, 앱을 앞으로 가져오자 한 번 들어갔다.

### 고르지 않은 길

| 길 | 왜 |
|---|---|
| 앱이 토큰을 갖고 서버에 바로 보낸다 | 웹 앱이 꺼져 있어도 글이 노트에 들어가는 유일한 길이다. 대신 휴대폰의 앱에 오래 가는 토큰이 남고, 지금의 토큰은 그 사용자의 태스크를 모두 다룬다(ADR-0020, 0028). 오늘 노트에 넣는 서버 경로도 새로 만들어야 한다 |
| 공유와 같은 폼으로 보낸다(`setShareParams`, `docs/quick-writing.md`) | 앱 전체가 앞으로 나와 쓰던 앱으로 돌아가지 못한다. 넣었다는 답도 없다[8]. 이 길은 돌려 보지 않았다 |
| 주소에 글을 넣는다 | 접속 기록과 방문 기록에 남는다(ADR-0056) |
| 웹의 적기를 반 높이 탭으로 띄운다 | 돌려 봤다. 다른 앱 위에 뜨지만 주소 줄이 보이고, 화면의 절반보다 작아지지 않는다[9] |

## 4. 알림

![왼쪽은 앱 이름으로 온 알림, 오른쪽은 다른 주소에서 로그인할 때의 주소 줄](android-twa/notices-and-sign-in.png)

환경 B 에서 실제 구글 푸시 서비스로 시각 알림(ADR-0055)을 봤다. 하루에 한 번 오는 마감 알림(ADR-0048)은 같은 푸시와 서비스 워커를 지나므로 같을 것으로 본다(추론).

- 앱 이름과 앱 아이콘으로 온다. 앱도 크롬도 꺼져 있을 때도 왔다.
- 누르면 그 태스크가 앱에서 열린다. 앱이 켜져 있을 때와 꺼져 있을 때 모두 됐다.
- 알림이 여럿이라 안드로이드가 하나로 묶었을 때 묶음을 누르면 앱만 열리고 태스크는 열리지 않는다. 펼쳐서 하나를 누르면 된다.

앱에 있어야 하는 것이다. 앞의 둘은 빠뜨려 보고 안 되는 것을 확인했다.

- 사이트의 링크를 여는 인텐트 필터(`VIEW`, `BROWSABLE`). 없으면 크롬 이름으로 온다.
- `NotificationPermissionRequestActivity` 선언. 라이브러리에 들어 있지만 앱의 매니페스트에 적어야 권한 창이 뜬다.
- 알림을 넘겨받는 서비스와 작은 아이콘, 크롬을 믿는다는 토큰을 남기는 일(소스).
- 꺼져 있던 앱은 인텐트의 주소를 열어야 한다. 그러지 않으면 태스크가 아니라 첫 화면이 열렸다. 같은 사이트의 주소인지 확인하고 연다.

## 5. 지금 쓰는 웹 앱에서 옮기기

홈 화면에 설치한 웹 앱이 아니라, 크롬 탭에서 알림을 켜 둔 휴대폰에 앱을 설치해 봤다.

| 순서 | 알림 |
|---|---|
| 앱을 설치만 했다 | 크롬 이름으로 계속 온다 |
| 앱을 처음 열었다 | **말없이 꺼진다.** 사이트의 권한이 「묻기 전」으로 돌아가고 구독이 사라진다 |
| 설정에서 「켬」을 다시 누르고 허용했다 | 앱 이름으로 온다. 다시 열어도 그대로다 |

- 글은 옮길 것이 없다. 크롬의 저장소를 그대로 쓴다. 못 보낸 글도 남아 있었다.
- 홈 화면에 설치한 웹 앱이 남아 있으면 크롬은 알림을 그쪽으로 먼저 보낸다(소스[10]). 앱을 연 뒤 옛것을 지우고 알림을 켠다. 옛것을 지울 때의 권한과 구독은 보지 못했다.
- 안드로이드 앱을 지우면 크롬이 사이트의 데이터를 남길지 묻는다. 「Keep Data」를 골라야 로그인과 못 보낸 글이 남는다. 위젯의 「넣기 전」 글은 앱과 함께 지워진다.

## 6. Tauri 로 하면

| | TWA | Tauri 2.13.1 |
|---|---|---|
| 화면을 그리는 것 | 크롬 | 시스템 WebView. 크롬의 로그인과 저장된 글을 쓰지 못한다[11] |
| Google 로그인 | 지금 그대로 | WebView 안에서는 금지돼 있다[12]. 바깥 브라우저로 나갔다가 돌아오는 길을 새로 만든다 |
| 마감 알림 | 지금의 웹 푸시 그대로 | WebView 에 웹 푸시가 없다[13]. 앱용 알림을 새로 만든다 |
| 새 버전 | 웹은 배포하면 끝. 앱은 네이티브 부분을 바꿀 때만 | 웹을 바꿀 때마다 새 설치 파일(추론). 데스크톱에서 쓰는 업데이트 기능은 안드로이드를 지원하지 않는다[14] |
| 위젯, 버튼, 작은 창 | Kotlin | Kotlin. 같은 코드를 쓴다 |

Tauri 는 문서로만 봤고 돌려 보지 않았다. 위젯에서 얻는 것은 같고 나머지는 새로 만들 것이 늘어나므로, 돌려 봐도 답이 바뀌지 않는다고 봤다.

## 7. 설치, 새 버전, 서명 키, 돈

### 구글의 개발자 확인

구글이 스토어 밖의 앱에도 만든 사람의 등록을 요구하기 시작했다. 2026-09-30 에 브라질, 인도네시아, 싱가포르, 태국에서 시작했고, 2027년 1월부터 몇 달에 걸쳐 전 세계와 모든 설치 경로로 넓힌다[15].
**한국의 날짜는 찾지 못했다.** 먼저 시작한 네 나라에서도 아직은 스토어로 설치할 때만 본다.
대상이 되면 등록하지 않은 앱은 새 버전도 막힌다. 예외는 컴퓨터에 이어 설치하는 것(adb)과, 개발자 옵션에서 24시간을 기다려 푸는 길이다[16].

### 두 가지 길

| | 직접 설치 | Google Play 내부 테스트 |
|---|---|---|
| 돈 | 0원. 무료 「제한 배포 계정」으로 50대까지[17] | 25달러 한 번[18] |
| 필요한 것 | Google 계정, 2단계 인증, 이름과 주소가 든 결제 프로필. 신분증은 필요 없다 | 신분 확인, 개발자 전화번호 |
| 삼성 「보안 위험 자동 차단」 | 설치할 때와 새 버전을 받을 때마다 꺼야 한다[19] | 켜 둔 채로 된다(추론: Play 가 설치한다) |
| 새 버전 | 새 파일을 받아 누르거나, 앱이 스스로 받게 만든다 | Play 가 한다 |
| 서명 키를 잃으면 | 지우고 다시 설치한다. 「넣기 전」 글을 잃고, 지문과 등록도 바꿔야 한다(추론) | Play 가 앱의 키를 갖고 있어 되살릴 수 있다[20] |

- **제한 배포 계정은 안드로이드에서 본 적이 없는 패키지 이름만 받는다**[21]. 그래서 이름과 키를 정하고 **등록한 다음에** 처음 설치한다. 시험용 빌드에는 다른 이름을 쓴다.
- 한국에서 제한 배포 계정이 실제로 만들어지는지는 가입해 봐야 안다.
- 앱의 파일을 이 레포의 GitHub 릴리스에 올리면 「latest」로 만들지 않아야 한다. 데스크톱 앱이 `releases/latest/download/latest.json` 에서 새 버전을 찾으므로 업데이트가 멈춘다(추론).

### 서명 키

- 새 버전은 처음과 같은 키로 서명해야 설치된다[22]. 만드는 데 돈은 들지 않는다. 25년 넘게 유효하게 만들라고 권하는데 `keytool` 의 기본값은 90일이라 `-validity` 를 준다[23].
- 디버그 키로는 배포하지 않는다. 컴퓨터마다 새로 생기고 비밀번호가 알려져 있다[22].
- `assetlinks.json` 에 이 키의 지문을 적는다. Play 가 서명하면 Play 의 지문이다[2]. 지문은 비밀이 아니다.

## 8. 오너가 정하고 할 일

정했다(2026-12-27): 직접 설치(0원), 패키지 이름은 `dev.zerokoo.zknote`. 할 일의 순서는 `android/README.md` 의 「처음 설치하기」에 있다.

구글 등록에서 확인한 것 (문서로만, [17][21])

- 처음 쓰는 패키지 이름은 키의 SHA-256 지문만 넣으면 된다. APK 를 올리는 것은 이미 쓰이고 있는 이름을 가져올 때다.
- 제한 배포 계정에는 Google 계정, 2단계 인증, 이름과 주소가 있는 결제 프로필, 연락 이메일이 있어야 한다. 돈과 신분증은 들지 않는다. 기기는 50대까지다.
- 기기는 콘솔의 QR 을 휴대폰으로 찍어 나온 코드를 콘솔에 넣어 더한다.

## 9. 확인하지 못한 것

- **실제 갤럭시 폴드**: One UI 의 위젯과 빠른 설정, 삼성 키보드로 작은 창에 한글을 치는 것, 자동 차단. 한글은 Gboard 의 두벌식으로 쳐 봤다.
- **운영 주소와 실제 Google 로그인.** 다른 주소로 다녀오는 것은 가짜 로그인 서버로만 봤다.
- **홈 화면에 설치한 웹 앱과 함께 있을 때.** 옮기는 시험은 크롬 탭에서 했다.
- 기본 브라우저가 삼성 인터넷일 때, 처음 여는데 끊겨 있을 때, 메모리가 모자라 크롬이 저절로 꺼질 때.
- 앱이 새 버전을 스스로 설치하는 것.
- **알림이 안 온 일이 한 번 있었다.** §4 의 인텐트 필터가 없는 앱에서 사이트 권한은 허용하고 크롬의 권한은 거절한 뒤였다. 푸시는 크롬에 닿았는데 서비스 워커가 깨어나지 않았다. 크롬과 앱의 데이터를 지운 뒤와 §5 의
  순서에서는 다시 일어나지 않았다. 원인은 모른다.

## 출처

1. Vercel, `vercel.json` — https://vercel.com/docs/project-configuration/vercel-json
2. Android, assetlinks 설정 — https://developer.android.com/training/app-links/configure-assetlinks
3. Chromium 소스 `OriginVerifier.java` — https://chromium.googlesource.com/chromium/src/+/refs/heads/main/components/content_relationship_verification/android/java/src/org/chromium/components/content_relationship_verification/OriginVerifier.java
4. android-browser-helper, 브라우저별 지원 — https://github.com/GoogleChrome/android-browser-helper/blob/main/docs/trusted-web-activity-browser-support.md
5. Android, RemoteViews — https://developer.android.com/reference/android/widget/RemoteViews
6. Chrome, TWA 의 postMessage — https://developer.chrome.com/docs/android/post-message-twa
7. Android, TransactionTooLargeException — https://developer.android.com/reference/android/os/TransactionTooLargeException
8. Chrome, TWA 의 Web Share Target — https://developer.chrome.com/docs/android/trusted-web-activity/web-share-target
9. Chrome, 부분 높이 Custom Tab — https://developer.chrome.com/docs/android/custom-tabs/guide-partial-custom-tabs
10. Chromium 소스 `NotificationPlatformBridge.java` — https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/android/java/src/org/chromium/chrome/browser/notifications/NotificationPlatformBridge.java
11. Tauri, WebView 버전 — https://v2.tauri.app/reference/webview-versions/ , Chrome, Custom Tabs 와 WebView — https://developer.chrome.com/docs/android/custom-tabs
12. Google, OAuth 2.0 정책 — https://developers.google.com/identity/protocols/oauth2/policies
13. Chromium 소스 `aw_browser_context.cc` — https://chromium.googlesource.com/chromium/src/+/refs/heads/main/android_webview/browser/aw_browser_context.cc
14. Tauri, Updater — https://v2.tauri.app/plugin/updater/
15. Android, 개발자 확인 2027 (2026-11-19) — https://developer.android.com/blog/posts/android-developer-verification-2027
16. Android, 개발자 확인 FAQ — https://developer.android.com/developer-verification/guides/faq
17. Android, 제한 배포 — https://developer.android.com/developer-verification/guides/limited-distribution
18. Google Play, 등록비 — https://support.google.com/googleplay/android-developer/answer/6112435 , 개발자 정보 — https://support.google.com/googleplay/android-developer/answer/10841920
19. 삼성, Auto Blocker (2026-07-22) — https://www.samsung.com/uk/support/mobile-devices/protect-your-galaxy-device-with-the-new-auto-blocker-feature/
20. Google Play, 앱 서명 — https://support.google.com/googleplay/android-developer/answer/9842756
21. Android Developer Console, 패키지 이름 등록 — https://support.google.com/android-developer-console/answer/17131204
22. Android, 앱 서명 — https://developer.android.com/studio/publish/app-signing
23. Oracle, keytool — https://docs.oracle.com/en/java/javase/21/docs/specs/man/keytool.html
