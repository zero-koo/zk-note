# ADR-0009 — 루프백 리스너는 자체 구현한다

- **상태**: 수용됨 (2026-12-13, issue #5)
- **날짜**: 2026-12-13
- **관련**: ADR-0004(루프백 결정과 이 판단을 미뤄 둔 자리) · ADR-0007(#5 가 만날 함정 둘) ·
  `src-tauri/src/oauth_loopback.rs` · `src-tauri/src/navigation_guard.rs` ·
  `convex/authRedirect.ts` · `src/lib/platform/tauri.ts`

## 맥락

ADR-0004 는 데스크탑 콜백을 임시 루프백 서버로 정하면서 구현체 선택을 미뤘다 —
"`tauri-plugin-oauth` 는 공식 워크스페이스 밖의 개인 저장소다 … `std::net::TcpListener` 30여 줄로
자체 구현할 수 있다. **채택 전에 이 판단을 한 번 더 할 것.**" 이 ADR 이 그 판단이다.

판단을 위해 crates.io 의 `tauri-plugin-oauth` 2.1.0(2026-07-07 게시, 저장소
`github.com/FabianLars/tauri-plugin-oauth`) 소스 `src/lib.rs` 281줄을 직접 읽었다.

## 결정

**자체 구현한다.** `src-tauri/src/oauth_loopback.rs` — 새 crate 없이 `std::net` 과 Tauri 가 이미
다시 내보내는 `url` 만 쓴다. 본체는 테스트를 빼고 150줄 남짓이다.

## 근거

플러그인은 **우리에게 없는 문제**를 풀도록 설계돼 있고, 그 설계가 우리 흐름에서는 표면만
넓힌다.

1. **플러그인의 기본 흐름은 브라우저 JS 왕복이다.** 첫 요청에는 인라인
   `<script>fetch("http://127.0.0.1:<port>/cb",{headers:{"Full-Url":window.location.href}})</script>`
   를 담은 HTML 을 돌려주고, **두 번째 요청의 `Full-Url` 헤더 값을** 핸들러에 넘긴다.
   URL fragment(implicit flow)를 받기 위한 장치인데, Convex Auth 는 code 를 **쿼리**로 붙여
   302 하므로(`setURLSearchParam(destinationUrl, "code", …)`) 첫 요청 줄에 이미 다 있다.
   게다가 핸들러가 받는 값은 소켓에 도착한 요청이 아니라 **아무 로컬 프로세스나 써 넣을 수
   있는 헤더 문자열**이다 — 문서 주석도 "you _must_ verify the URL in the handler"라고 적는다.
2. **경로를 보지 않는다.** 어떤 경로든 첫 요청이면 같은 스크립트 페이지를 준다. 우리 구현은
   `GET /callback` 만 대기를 끝내고, `/favicon.ico` 같은 잡음은 404 로 흘린다.
3. **기한이 없다.** 스레드는 `listener.incoming()` 을 콜백이나 취소가 올 때까지 돈다.
   사용자가 브라우저 탭을 닫으면 포트가 앱 수명 내내 열려 있다. 우리 구현은 5분 뒤 스스로
   닫는다.
4. **취소가 네트워크 요청이다.** `cancel(port)` 는 그 포트에 접속해 매직 바이트 `[1,3,3,7]`
   을 쓰거나 `/exit` 를 부른다. 같은 기계의 아무 프로세스, 아무 웹 페이지(`<img src=…/exit>`)
   도 진행 중인 로그인을 끊을 수 있다. 우리 구현은 `AtomicBool` 로 취소한다 — 외부에서
   닿지 않는다.
5. **우리가 필요한 것은 그 반대 방향이다** — 요청 줄 하나를 읽고, 쿼리에서 `code` 를 꺼내고,
   닫는다. 플러그인을 쓰더라도 결과 URL 을 다시 파싱하는 코드와 그 테스트는 우리 몫이고,
   남는 것은 `TcpListener::bind` 몇 줄뿐이다. 그 몇 줄 대신 `httparse`·`log` 와 개인 저장소
   하나를 의존성 트리에 들이는 것은 맞지 않는 교환이다.

보조 근거 둘: 플러그인은 `tauri.conf.json` 의 `plugins.oauth` 가 문자열이 아니면
`as_str().unwrap()` 에서 패닉한다(설정 실수가 런타임 크래시가 된다). 그리고 결과를
`window.emit` 으로 **창 하나**에 보낸다 — 우리는 `app.emit` 으로 보내고 `port` 로 걸러,
새 로그인이 옛 것을 대체해도 섞이지 않는다.

## 함께 정해진 것

### 1. `signIn` 의 창 이동은 Rust 의 navigation guard 가 막는다

ADR-0007 의 첫 함정: `signIn` 은 `navigator.product !== "ReactNative"` 이면 스스로
`window.location.href` 를 Google 로 바꾼다. 두 가지 막는 법이 있었다.

- **JS 에서 `navigator.product` 를 `"ReactNative"` 로 위장** — 그 값을 보는 다른 모든 라이브러리도
  속이고, 다음에 `location.href` 를 바꾸는 코드 경로는 여전히 열려 있다.
- **호스트에서 메인 WebView 의 외부 이동을 거부** (채택) — `tauri::plugin::Builder::on_navigation`.
  규칙은 "앱 창은 앱 밖으로 나가지 않는다" 한 줄이고, 호출자가 누구든 지킨다. `http`/`https` 만
  판정하고 앱 자신의 스킴(`tauri:`, `about:` 등)은 손대지 않으므로 앱 로딩을 깨뜨릴 수 없다.
  dev 서버 origin 은 dev 빌드에서만 허용한다.

거부된 이동은 조용히 사라지고 `signIn` 은 `{ redirect }` 를 그대로 돌려준다. 어댑터가 같은 URL 을
시스템 브라우저로 연다.

### 2. 어댑터 경계가 두 단계가 됐다 — `beginOAuthFlow()` → `finish(url)`

ADR-0004·ARCHITECTURE §5 는 `startOAuthFlow(authorizationUrl)` 한 호출 뒤에 플랫폼 차이를
숨기려 했다. 구현해 보니 **돌아올 주소가 `signIn` 전에 필요하다**: `redirectTo` 는 `signIn` 의
인자이고, 데스크탑에서 그 주소는 리스너를 열어야 생기는 포트다. 그래서
`beginOAuthFlow()` 가 `{ redirectTo, finish, cancel }` 를 돌려준다. 웹은 `redirectTo` 가
`/auth/callback`, `finish` 가 `null` 로 이전과 동작이 같다.

`cancel` 이 생긴 이유: 데스크탑은 다른 앱(브라우저)에서 사용자가 돌아오기를 기다린다.
탭을 닫아 버린 사용자에게 5분짜리 스피너만 남기지 않도록 로그인 화면에 "취소"가 있다.

### 3. redirect 화이트리스트는 원문 정규식으로 판정한다

`convex/authRedirect.ts`. 라이브러리 기본 규칙(상대 경로, `SITE_URL` 하위)은 그대로 두고,
`^http://(127\.0\.0\.1|localhost):<1024–65535>/callback$` **하나만** 더한다. URL 파서로
먼저 정규화하지 않는다 — `http://127.0.0.1:1@evil.example/…` 같은 userinfo·백슬래시·퍼센트
인코딩 트릭이 파서를 거치며 "그럴듯한" 호스트로 바뀌는 것이 open redirect 의 전형이기 때문이다.
code 는 반환값 뒤에 쿼리로 붙으므로 쿼리·fragment 가 붙은 값도 거부한다. 거부 사례 26개를
테스트로 고정했다. `localhost` 는 이슈 요구대로 허용하지만 앱은 언제나 `127.0.0.1` 리터럴을
보낸다(아래 IPv6 항목).

**배포에서 확인했다 (dev `elated-chipmunk-307`, 2026-12-13).** OAuth 교환이 실패해도 콜백
핸들러는 `redirectTo` 를 먼저 해석해 그리로 보낸다(`index.js` 의 catch →
`Response.redirect(destinationUrl)`). 그래서 Google 없이 쿠키만 실어 확인할 수 있었다.

| `redirectTo` 쿠키 | 적용 전 | 적용 후 |
|---|---|---|
| `http://127.0.0.1:51004/callback` | 500 | **302 → 그 주소** |
| `http://localhost:49152/callback` | — | 302 → 그 주소 |
| `https://evil.example/callback` | 500 | 500 |
| `http://127.0.0.1:51004@evil.example/callback` | — | 500 |
| `http://127.0.0.1:80/callback` | — | 500 |
| `/auth/callback` (웹) | 302 → `localhost:3000/auth/callback` | 동일 |

같은 방법으로 실제 Rust 리스너까지 이었다: 배포 302 → 리스너가 `/callback` 수신 →
`Failed("callback carried no code")` 보고 → 포트 닫힘 확인. code 가 붙은 성공 경로는 Google
로그인이 필요해 사람 확인으로 남는다.

## 알면서 받아들이는 위험

- **루프백 포트에는 같은 기계의 누구나 접속할 수 있다.** 악성 로컬 페이지가
  `127.0.0.1:<port>/callback?code=<공격자의 code>` 를 먼저 부르면 리스너는 그 code 를 받는다.
  그러나 Convex Auth 의 code 상환은 `signIn` 시작 때 이 앱이 저장한 **verifier** 와 짝이 맞아야
  하므로(`verifyCodeAndSignIn.js` 가 저장된 verifier 와 비교해 다르면 거부) 남의 흐름에서 나온 code 는 상환되지 않고
  로그인이 실패로 끝난다. 결과는 서비스 거부이지 세션 탈취·주입이 아니다.
- **IPv4 전용이다.** RFC 8252 §7.3 의 "양쪽에 바인드" 권고는 따르지 않는다. 대신 redirect 에
  리터럴 `127.0.0.1` 을 써서 브라우저가 이름 해석을 하지 않게 했다(§8.3 이 `localhost` 보다
  리터럴을 권하는 이유와 같다). 이 경우 `::1` 바인드는 쓰일 일이 없다.
- **방화벽** — ADR-0004 의 위험 그대로. 루프백만 쓰고 외부 인터페이스에는 바인드하지 않는다.
- **이 코드는 우리가 유지한다.** 대신 리스너·판정·취소·기한·포트 닫힘이 실제 소켓을 쓰는
  단위 테스트로 고정돼 있다(`cargo test`).

## 인증 이후 Convex 연결 (ADR-0001·0004·0007 이 남긴 숙제)

**이 티켓에서 실측하지 못했다.** 실제 Google 세션이 있어야 하고, 그건 사람 손을 거친다.
대신 확인한 것과 남은 확인 절차를 적는다.

코드 경로로 확인한 것 (`convex` 1.43.0 `browser/sync/authentication_manager.js`,
`@convex-dev/auth` 0.0.95):

- **토큰 갱신**: Convex Auth 의 JWT 기본 수명은 1시간(`DEFAULT_JWT_DURATION_MS`).
  `AuthenticationManager.scheduleTokenRefetch` 가 `exp − iat` 를 읽어 만료 전에
  `fetchAccessToken({ forceRefreshToken: true })` 를 예약하고, `ConvexAuthProvider` 는 그 요청에
  저장된 refresh token 으로 응한다. 데스크탑이라고 다른 경로를 타지 않는다.
- **재연결**: 소켓이 다시 열리면 `LocalSyncState.restart()` 가 쿼리 구독과 함께
  `Authenticate` 메시지를 다시 보낸다. 토큰을 새로 받을 필요가 없다.
- **보관**: 토큰 쌍은 `localStorage` 에 있다. 패키징된 앱의 origin 은 `tauri://localhost` 이고,
  WKWebView 가 커스텀 스킴 origin 의 `localStorage` 를 재시작 너머로 보존하는지는 **미확인**이다.
  보존하지 않으면 앱을 껐다 켤 때마다 로그인 화면이 뜬다.

사람이 확인할 절차는 PR 본문과 같다 — ① 로그인 후 `SessionBar` 에 이름이 뜨는지,
② Wi-Fi 를 30초 끊었다 켠 뒤에도 그대로인지(재연결 + `Authenticate` 재전송), ③ 앱을 1시간 넘게
켜 두거나 Mac 을 1시간 넘게 재웠다 깨운 뒤에도 로그아웃되지 않는지(토큰 갱신), ④ 앱을 종료했다
다시 열면 로그인 화면 없이 들어가는지(`localStorage` 보존). 결과는 이 절에 덧붙인다.

## 이 결정을 뒤집어야 할 신호

- Convex Auth 가 code 를 fragment 로 넘기게 바뀌는 경우 — 플러그인의 JS 왕복이 실제로 필요해진다.
- Tauri 공식 워크스페이스에 루프백 OAuth 플러그인이 생기는 경우.
- IPv6 전용 환경 같은, 루프백 IPv4 가 없는 사용자 환경이 보고되는 경우.
