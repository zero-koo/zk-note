# 구글 캘린더 연결하기

구글 캘린더의 일정을 ZK-Note 의 캘린더에서 함께 본다. 읽기만 한다. 결정의 배경은 ADR-0049 에 있다.

처음 한 번 오너가 구글과 Convex 에서 준비한다. 10분쯤 걸린다. 비밀 값은 채팅, 티켓, 로그에 붙여 넣지 않는다.

## 먼저 알 것 (2026-12-25 에 구글 문서로 확인)

| 물음 | 답 |
|---|---|
| 로그인의 클라이언트를 함께 쓰나 | **아니다. 새 프로젝트에 따로 만든다.** 함께 쓰면 로그인 화면이 심사 대상이 된다 |
| 연결이 저절로 풀리나 | **개인 모드에서는 7일 만료가 없다.** 동의 화면이 「외부 · 테스트」면 7일마다 풀린다([OAuth 2.0](https://developers.google.com/identity/protocols/oauth2#expiration)). 여섯 달 쓰지 않거나, 구글 계정에서 허락을 거두면 풀린다 |
| 심사가 필요한가 | **아니다.** [개인 모드](https://support.google.com/cloud/answer/15544987#personal-mode-onboarding)는 심사도, 확인되지 않은 앱이라는 경고도 없다. 그 대신 프로젝트를 만든 구글 계정만 연결할 수 있다 |
| 돈이 드나 | **아니다.** Calendar API 의 기본 등급은 요금을 만들지 않는다([한도](https://developers.google.com/workspace/calendar/api/guides/quota)). 프로젝트 전체 1분에 10,000번, 한 사람 1분에 600번이 한도다. 유료 등급(Scaled Tier)에는 등록하지 않는다 |

로그인에 쓰는 프로젝트의 동의 화면이 지금 「테스트」인지 「프로덕션」인지는 레포에서 알 수 없다. 구글 클라우드의 **Google Auth Platform → Audience** 에
보인다. 새 프로젝트를 쓰므로 어느 쪽이어도 이 연결에는 상관없다.

회사나 학교 계정이면 관리자가 막을 수 있다. 볼 일정이 있는 계정으로 준비한다.

## 순서

0. **새 버전을 배포한다.** 아래 값은 배포 앞뒤 어느 때 넣어도 된다. 값이 없으면 설정에 「아직 쓸 수 없습니다」가 보인다.
1. **개인 모드 프로젝트를 만든다.** 볼 일정이 있는 구글 계정으로 <https://console.cloud.google.com/auth/overview/personal> 을 연다.
   1. 새 프로젝트를 만들어 고른다. 이름은 `zk-note-calendar` 로 한다. **로그인에 쓰는 프로젝트를 고르지 않는다.**
   2. **Application type** 은 **Web application**.
   3. **Authorized redirect URIs** 에 아래 한 줄을 붙여 넣는다.

      ```
      https://dependable-dragon-182.convex.site/google-calendar/callback
      ```

   4. 약관에 동의하고 **Continue** 를 누른다.
   5. **Client ID** 와 **Client secret** 을 복사해 둔다. 비밀은 **이때 한 번만** 보인다.
2. **Calendar API 를 켠다.** <https://console.cloud.google.com/apis/library/calendar-json.googleapis.com> 에서 위쪽의 프로젝트가 방금 만든 것인지 보고
   **Enable** 을 누른다.
3. **Convex 에 넣는다.** <https://dashboard.convex.dev> 에서 prod 배포(`dependable-dragon-182`) → **Settings → Environment Variables** 에 둘을 더한다.
   명령줄에 적으면 셸 기록에 남고, `.env.local` 에 넣으면 쓰이지 않는다.

   | 이름 | 값 |
   |---|---|
   | `GOOGLE_CALENDAR_CLIENT_ID` | 1에서 복사한 Client ID (`….apps.googleusercontent.com`) |
   | `GOOGLE_CALENDAR_CLIENT_SECRET` | 1에서 복사한 Client secret (`GOCSPX-…`) |

4. **연결한다.** ZK-Note 의 **설정 → 구글 캘린더 → 구글 캘린더 연결**. 1의 계정을 고르고, 묻는 두 가지를 **모두** 허용한다. 캘린더의 목록이 나오면
   보일 것을 고른다.

구글이 새 주소를 받아들이는 데 5분에서 몇 시간이 걸릴 수 있다. `redirect_uri_mismatch` 가 나오면 주소를 견주어 보고 기다렸다 다시 한다.

dev 배포에서도 쓰려면 프로젝트를 하나 더 만들어 같은 순서로 한다. 주소는 `https://elated-chipmunk-307.convex.site/google-calendar/callback` 이다.
같은 클라이언트를 함께 쓰면 한쪽에서 끊을 때 다른 쪽도 풀릴 수 있다.

## 잘 안 될 때

| 보이는 것 | 할 일 |
|---|---|
| 설정에 「아직 쓸 수 없습니다」 | 3의 두 값이 다 있는지, prod 에 넣었는지 본다 |
| 구글에서 `client_user_mismatch` | 1에서 프로젝트를 만든 계정으로 연결한다 |
| 구글에서 `redirect_uri_mismatch` | 1의 주소가 한 글자도 다르지 않은지 본다. 막 넣었으면 기다린다 |
| 「구글이 묻는 두 가지를 모두 허용해야 합니다」 | 다시 연결하면서 둘 다 켠다 |
| 「구글이 이 서버의 요청을 받지 않습니다」 | 2를 하지 않았거나 다른 프로젝트에서 켰다. 켜고 몇 분 뒤 캘린더를 다시 연다 |
| 「연결이 풀렸습니다」 | **다시 연결**을 누른다. 고른 캘린더는 그대로다. 클라이언트 비밀을 바꾼 뒤에도 한 번 이렇게 된다 |

까닭은 Convex 대시보드의 **Logs** 에 `Google Calendar, reading: lost (400)` 처럼 남는다. 토큰과 일정은 남지 않는다.

## 끄기

- **내 연결만:** 설정의 **연결 끊기**. 서버의 토큰, 캘린더, 일정을 지우고 구글의 허락도 거둔다.
- **기능을 통째로:** 먼저 연결을 끊고 나서 3의 두 값을 지운다. 값을 먼저 지우면 앱이 구글의 허락을 거두지 못한다. 그때는
  <https://myaccount.google.com/connections> 에서 지운다.
