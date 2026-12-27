# ADR-0007 — 세션은 Convex Auth 가 소유한다

- **상태**: 수용됨 — 웹 구현 완료 (2026-08-16, issue #4)
- **날짜**: 2026-08-16
- **관련**: `convex/auth.ts` 의 OPEN DECISION(해소) · ADR-0002(소유자 module) · ADR-0004(데스크탑 루프백) · `docs/ARCHITECTURE.md` §3 · §8

## 맥락

`convex/auth.ts` 상단에 두 갈래가 미결로 남아 있었다.

- **A. 커스텀 users 테이블** — `ctx.auth.getUserIdentity()` 로 Google ID 토큰을 직접 검증하고
  `tokenIdentifier`(Google `sub`)로 우리 `users` 테이블을 찾는다. 지금까지의 스텁이 이것이다.
- **B. `@convex-dev/auth`** — 라이브러리가 세션·계정·리프레시 토큰 테이블을 갖고,
  OAuth 핸드셰이크를 배포 안에서 끝낸다.

ADR-0004 는 데스크탑 콜백을 루프백으로 확정하면서 "두 갈래 모두 루프백으로 수렴하므로
이 결정은 A/B 를 기다릴 필요가 없다"고 적어 게이트를 풀어 놓았다. 그래서 이 티켓(#4, 웹 로그인)이
A/B 를 실제로 고르는 자리가 됐다.

## 결정

**B — `@convex-dev/auth` 를 쓴다.** 버전은 0.0.95, 피어 의존 `@auth/core` 0.41.1 과 함께 고정한다.
→ **#95 에서 취약점 때문에 0.0.100 과 0.41.3 으로 올렸다.** 이 문서와 코드 주석이 0.0.95 로 적은 클라이언트와 리다이렉트
동작은 0.0.100 에서도 같다. 2.x 는 테이블과 API 가 다른 계열이라 쓰지 않는다.

## 근거

### 1. 웹 세션 갱신에 A 는 답이 없다 (결정적)

A 에서 브라우저는 Google **ID 토큰**을 직접 들고 Convex 에 제시해야 한다. 그런데 브라우저용
Google Identity Services 가 주는 ID 토큰은 유효기간이 한 시간이고 refresh token 이 딸려오지
않는다. Convex 의 `ConvexProviderWithAuth` 는 `fetchAccessToken({ forceRefreshToken })` 로
토큰 재발급을 요구하는데, A 에는 그 요구에 응할 대상이 없다 — 사용자가 한 시간마다 로그인
화면으로 튕긴다.

제대로 하려면 authorization code 를 서버에서 교환하고, refresh token 을 보관하고, 자체 JWT 를
발급해야 한다. 그건 이 레포 안에 Convex Auth 를 다시 짓는 일이다. **B 는 이미 그것이다.**

노트 앱에서 세션 수명은 편의 기능이 아니다. 매시간 로그인은 "노트를 열어 한 줄 적는" 동작을
망가뜨린다.

### 2. ADR-0004 가 이미 B 의 API 위에 데스크탑 흐름을 못박았다

`signIn` 이 `redirect` URL 을 돌려준다, 그 URL 을 시스템 브라우저로 연다, 돌아온 `code` 로
다시 부른다, `callbacks.redirect` 를 재정의한다 — 전부 `@convex-dev/auth` 의 구체적 동작이며
0.0.95 소스에서 확인된다. A 를 고르면 닫힌 결정(#5 의 설계)을 다시 열어야 한다.

### 3. B 는 공개 `upsertUser` mutation 을 지운다

기존 스텁의 주석이 스스로 "실제 구현에서는 서버 쪽에서 일어나야 하고 공개 mutation 이면
안 된다"고 적어 둔 함수다. Convex Auth 는 로그인 처리 중 서버에서 `users` 레코드를 만든다.
결과로 ADR-0002 의 래퍼 예외가 **둘에서 하나(`currentUser`)로 줄었다.**

## 고려한 대안

- **A 를 고르고 갱신 문제를 나중에 푼다** — 나중에 푸는 방법이 결국 B 를 손으로 짓는 것이므로
  미루는 것이 아니라 비용만 키운다.
- **A + Convex http action 으로 자체 세션 발급** — 정확히 B 의 재구현. 인증 코드를 우리가
  직접 쓰는 만큼 실수의 대가가 크다.
- **Clerk·Auth0 등 외부 IdP** — 검토는 했으나 이 앱은 사용자 한 명(개인용)이고, 외부 의존과
  요금제를 하나 더 들이는 비용이 이득을 넘는다. Convex 배포가 이미 있는데 신원 공급자를
  하나 더 두는 셈이 된다.

## 결과

- **스키마**: `authTables`(users·authSessions·authAccounts·authRefreshTokens·
  authVerificationCodes·authVerifiers·authRateLimits)를 흡수한다. `users` 만 인라인해서
  `settings` 를 덧붙이고, 나머지는 라이브러리 정의를 그대로 쓴다.
- **`users.tokenIdentifier` 와 `by_token` 인덱스가 사라졌다.** 사용자를 가리키는 것은 이제 그
  문서의 `_id` 다. Google `sub` 은 `authAccounts` 가 들고 있다. `avatarUrl` 은 Convex Auth 가
  OAuth 프로필에서 채우는 필드 이름인 `image` 가 됐다. 호출부가 0인 지금이 가장 싼 시점이다.
- **신원 해석은 `convex/owner.ts` 하나 안에만 있다.** `getAuthUserId` 를 import 하는 파일은
  그 하나뿐이고, `currentUser` 조차 자기 손으로 신원을 읽지 않고 이 module 에 묻는다.
  ADR-0002 가 약속한 "나중에 바꿔도 module 하나만 바뀐다"가 이번에 실제로 검증됐다 —
  라이브러리를 통째로 갈아끼우면서 바뀐 신원 코드는 이 module 의 몇 줄뿐이었다.
- **라이브러리가 소유자 래퍼 밖에 공개 함수를 선언한다** — `auth:signIn`, `auth:signOut`,
  `auth:store`, `auth:isAuthenticated`. 이들은 사용자가 존재하기 *전에* 도는 함수이고
  (로그인이 곧 레코드를 만드는 행위다) auth 테이블만 건드리지만, `_generated/server` import 가
  없어서 ADR-0002 의 기존 감사에는 **보이지 않는다.** 그래서 `owner.test.ts` 에 감사를 하나 더
  뒀다: `convexAuth`·`getAuthUserId`·`authTables` 는 각각 정확히 한 파일에서만 import 된다.
  선언 지점을 고정하는 방식으로 "한 번의 검색으로 보인다"를 유지한다.
- **배포 환경변수가 필요하다** — `npx @convex-dev/auth` 가 쓰는 JWT_PRIVATE_KEY·JWKS·SITE_URL,
  그리고 AUTH_GOOGLE_ID·AUTH_GOOGLE_SECRET. Google 클라이언트는 **Web application** 타입이고
  redirect URI 는 `https://<deployment>.convex.site/api/auth/callback/google` 다.
  절차는 ARCHITECTURE §8.
- **로그인 화면 게이트**는 `src/components/auth/AuthGate.tsx` 다. 세 부트 게이트를 합칠지에 대한
  판단은 ADR-0008 에 따로 적었다.

## 알면서 받아들이는 위험

- **0.0.x 다.** 릴리스가 잦고 API 가 굳지 않았다. 버전은 정확히 고정했고, 갈아끼울 때 바뀌는
  코드는 위 감사가 보장하는 범위(owner.ts·auth.ts·schema.ts)로 묶여 있다.
- **`callbacks.redirect` 재정의가 아직 없다.** ADR-0004 는 데스크탑 루프백을 위해 이것을
  요구하지만, 이 티켓은 웹 전용이고 그 재정의는 open redirect 표면이다. 쓰이지 않는 훅으로
  미리 열어 두는 대신, 화이트리스트와 그것을 고정하는 테스트가 함께 오는 #5 로 미뤘다.
  → **#5 에서 들어왔다 (ADR-0009):** `convex/authRedirect.ts` + 거부 사례 테스트.
- **`signIn` 은 `navigator.product !== "ReactNative"` 일 때 스스로 `window.location.href` 를
  바꾼다** (0.0.95 `react/client.js` 에서 확인). Tauri WebView 는 여기에 걸려 WKWebView 안에서
  Google 로그인 화면을 열고 `disallowed_useragent` 를 맞는다 — ADR-0004 가 금지한 바로 그것이다.
  **#5 는 어댑터를 채우는 것만으로 끝나지 않는다.** 이 분기를 먼저 무력화해야 한다.
  → **#5 에서 Rust 의 navigation guard 가 그 이동을 거부한다 (ADR-0009).**
- **`{ code }` 교환은 provider 를 넘기지 않아야만 동작한다.** 서버 구현이 `provider === null`
  일 때만 코드를 상환하고, provider 를 주면 새 흐름을 시작한다. 그런데 공개 타입은
  `provider: string` 이라 `SignInScreen` 에 캐스트가 하나 있다. 라이브러리 타입의 구멍이다.
- **끝단 검증은 사람이 해야 한다.** Google 클라이언트 생성과 배포 환경변수 설정은 이 레포
  안에서 할 수 없으므로, "실제로 Google 로 로그인된다"는 자동 검증 밖에 있다. 이 티켓이
  검증한 것은 타입·백엔드 테스트·게이트 동작까지다.

- **라이브러리와 Convex 클라이언트가 「로그인됨」을 따로 기억한다** (2026-12-23, zk-note#15). 갱신 요청이 던지면
  클라이언트는 소켓을 멈춘 채 두고, 새 토큰 확인에 세 번 실패하면 스스로 로그아웃됐다고 본다. 라이브러리는 토큰을
  그대로 들고 있어서 다시 로그인해도 클라이언트에 알리지 않았다. 그래서 `ConvexReactClient` 를 이은 `SessionClient` 가
  라이브러리의 말만 따른다. 두 패키지를 올릴 때 `auth-recovery.test.tsx` 와 `pnpm e2e` 로 확인한다. 토큰을 지우는 공개 함수가 없어
  `sign-out.ts` 는 라이브러리의 localStorage 키 이름을 그대로 쓴다. `e2e/sign-in.ts` 도 그렇다.
- **크롬이 죽으면 `localStorage` 의 토큰이 옛것으로 돌아간다** (2026-12-27, zk-note#205). 웹은 IndexedDB 에 사본을 둔다(ADR-0058).
- **정정** (2026-12-23, zk-note#24): 위에서 공개 함수로 적은 `auth:store` 는 내부 함수다. 배포의 관리자 키가 있어야 부를 수
  있고, 브라우저 테스트는 로컬 백엔드의 관리자 키로 이 함수를 불러 로그인한다(`docs/agents/e2e.md`).

## 확인하지 못한 것

- **인증 상태에서의 Convex WebSocket 동작.** ADR-0001·ADR-0004 가 남긴 같은 숙제가 그대로다.
  토큰이 붙은 뒤의 재연결·갱신은 아직 측정하지 않았다. 코드 경로와 측정 절차는 ADR-0009.
- **`npx @convex-dev/auth` 가 SITE_URL 을 어떤 값으로 쓰는지.** 이 앱의 dev 서버는 3000 번인데
  (vite.config.ts, `strictPort`) 도구는 Vite 기본값 5173 을 가정할 수 있다. 설정 후 값을
  확인할 것.

## 이 결정을 뒤집어야 할 신호

- Convex Auth 가 유지보수를 멈추거나, 1.0 이 되며 호환되지 않게 바뀌는 경우.
- 브라우저에서 refresh token 없이도 세션을 이어갈 수 있는 Google 쪽 수단이 생기는 경우 —
  1번 근거가 사라진다.
- 노트 공유(REQUIREMENTS 미결 1번)나 팀(5번)이 생겨 `users` 모델 자체가 바뀌는 경우.
  그때는 ADR-0002 와 함께 다시 본다.
