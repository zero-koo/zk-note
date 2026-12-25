# 마감 알림 켜기

웹과 설치한 웹 앱에 보내는 마감 알림은 배포에 키가 있어야 나간다. 결정의 배경은 ADR-0047 에 있다. 맥 앱의 알림은 키가 필요 없다.

키를 넣는 일은 오너가 정한다. 비밀 값은 채팅, 이슈, 로그에 붙여 넣지 않는다.

## 환경 변수

| 이름 | 값 | 비어 있으면 |
|---|---|---|
| `PUSH_VAPID_KEY` | P-256 개인 키(JWK). 공개 키도 여기서 나온다 | 설정에 「아직 쓸 수 없습니다」. 아무것도 보내지 않는다 |
| `SITE_URL` | 이미 있다(로그인이 쓴다). 푸시 서비스에 누가 보내는지 알리는 주소로도 쓴다 | |

배포마다 키를 따로 만든다. 만든 값이 화면과 셸 기록에 남지 않게 바로 넘긴다.

```sh
node -e 'crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
  .then(({ privateKey }) => crypto.subtle.exportKey("jwk", privateKey))
  .then((key) => process.stdout.write(JSON.stringify(key)))' | npx convex env set PUSH_VAPID_KEY
```

운영은 `npx convex env set --prod PUSH_VAPID_KEY` 다.

## 순서

1. 운영 Convex 에 함수와 표를 올린다. 새 웹은 새 함수가 있다고 본다.
2. 웹을 배포한다. 키가 없는 동안은 설정에 「아직 쓸 수 없습니다」가 보인다.
3. 키를 넣는다. 열린 설정 화면이 저절로 바뀐다.
4. 휴대폰에서 시각을 몇 분 뒤로 정해 켜고, 오늘이 기한인 태스크를 하나 두고 받아 본다. 하루에 한 번이라 다시 해 보려면 껐다가 켠다.

## 멈추기와 되돌리기

- **멈춘다.** `npx convex env remove PUSH_VAPID_KEY`(운영은 `--prod`). 바로 아무것도 나가지 않고, 켜 둔 기기의 설정은 남는다. 같은 키를
  다시 넣으면 한 시간 안에 이어진다.
- **웹을 앞 버전으로 되돌린다.** 먼저 키를 뺀다. 옛 서비스 워커는 푸시를 보일 줄 몰라 브라우저가 제 문구를 띄운다.
- **함수를 되돌린다.** 웹을 먼저 되돌린다. `dueReminders` 표와 `by_status_and_due` 색인은 두어도 된다.
- **키를 바꾼다.** 켜 둔 기기는 앱을 다시 열 때 새 키로 구독한다. 그때까지는 오지 않는다. 샜을 때가 아니면 바꾸지 않는다.

## 오지 않을 때

| 증상 | 까닭 |
|---|---|
| 설정에 「아직 쓸 수 없습니다」 | 배포에 키가 없거나 읽을 수 없다. 읽을 수 없으면 Convex 로그에 `PUSH_VAPID_KEY is not a private P-256 JWK` 가 있다 |
| 켤 때 「푸시 서비스에 연결되지 않습니다」 | 회사 방화벽이나, 푸시를 끈 브라우저(Brave 는 설정의 「Google 서비스를 사용해 푸시 메시지」) |
| 켜 두었는데 오지 않는다 | 그날 마감과 지난 태스크가 없거나, 이미 알렸거나, 방해 금지 모드다. 맥 앱은 켜져 있어야 한다 |
| 맥 앱에서 켜지지 않는다 | 시스템 설정의 「알림」에서 ZK-Note 를 본다. 서명은 `codesign -dv /Applications/ZK-Note.app` 에 `Info.plist entries` 가 있어야 한다 |
