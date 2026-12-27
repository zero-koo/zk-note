# 안드로이드 시험 앱 (zk-note#195)

시험에 쓰고 버리는 앱이다. `main` 에 넣지 않는다. 결과는 `docs/research/android-twa.md`, 결정은 ADR-0057 에 있다.

웹 쪽은 `src/lib/platform/trial-android-capture.ts` 와 `web.ts` 의 한 줄이다.

```sh
echo "sdk.dir=$HOME/Library/Android/sdk" > local.properties
gradle :app:assembleDebug -Porigin=https://10.0.2.2.nip.io:4443   # 주지 않으면 http://localhost:4195
```

- 웹은 그 주소에서 `/.well-known/assetlinks.json` 을 줘야 한다. 이름은 `app.zknote.trial`, 지문은 `~/.android/debug.keystore` 의 것, 관계는
  `handle_all_urls` 와 `use_as_origin` 둘이다.
- `http://localhost` 로도 주소창 없이 열리지만, 끊긴 때와 알림은 HTTPS 이름으로 봐야 실제와 같다.
- `AndroidManifest.xml` 의 `10.0.2.2.nip.io` 는 알림을 넘겨받을 주소다. 주소를 바꾸면 함께 바꾼다.
