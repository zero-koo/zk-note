# 안드로이드 앱

크롬이 배포된 웹 앱을 주소창 없이 띄우고(TWA), 이 폴더의 Kotlin 은 위젯, 알림창 버튼, 작은 적기 창, 공유, 아이콘 길게 누르기만 더한다. 결정과 이유는 ADR-0057, 크롬에서 확인한 사실은
`docs/research/android-twa.md` 에 있다.

웹 앱의 화면은 웹을 배포하면 바뀐다. 새 설치 파일은 이 폴더가 바뀔 때만 만든다.

## 만들고 시험하기

JDK 17 이상과 안드로이드 SDK 가 있어야 한다. 글꼴이 `pretendard` 패키지에서 오므로 레포에서 `pnpm install` 을 먼저 한다.

```sh
cd android
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

- 만들어지는 앱은 이름이 `dev.zerokoo.zknote.trial`(「ZK-Note 시험」)이고 디버그 키로 서명된다. 배포용 앱과 따로 설치된다.
- `-Porigin=https://…` 로 열 주소를 바꾼다. 없으면 운영 주소를 연다.
- 그 주소의 `/.well-known/assetlinks.json` 에 시험용 이름과 디버그 키의 지문이 있어야 주소창이 없어지고 글이 넘어간다. 운영에는 넣지 않는다. HTTPS 여야 한다.
- 배포용 이름은 `-Preal` 을 줄 때만 쓴다. `release.sh` 만 준다.
- CI 는 `.github/workflows/android.yml` 이고 이 폴더가 바뀔 때만 돈다. 필수 체크가 아니다. 머지하기 전에 직접 본다.

앱 아이콘과 알림의 그림은 `design/icon/icon.svg` 에서 `pnpm icons` 로 만든다. 직접 고치지 않는다.

## 처음 설치하기

이 순서로 한다. 등록하기 전에 설치하지 않는다.

1. **서명 키를 만든다.** 맥의 터미널에서 한 번만 한다. 비밀번호를 정하고, 이름 같은 물음은 Enter 로 넘기고 마지막에 `yes` 를 친다.

   ```sh
   mkdir -p ~/zk-note-key
   keytool -genkeypair -keystore ~/zk-note-key/zk-note.jks -alias zk-note -keyalg RSA -keysize 4096 -validity 10950
   ```

   파일과 비밀번호를 두 곳에 보관한다. 잃으면 새 버전을 덮어 설치할 수 없어 앱을 지우고 다시 설치해야 한다. 레포에 넣지 않는다.

2. **키의 지문을 본다.** `SHA256:` 뒤의 글자다. 비밀이 아니다.

   ```sh
   keytool -list -v -keystore ~/zk-note-key/zk-note.jks -alias zk-note | grep SHA256
   ```

3. **구글에 등록한다.** Android Developer Console 에서 무료인 제한 배포 계정을 만들고, Package names 에서 `dev.zerokoo.zknote` 와 지문을 넣고, Devices 에서 휴대폰을 더한다.
4. **지문을 웹에 넣는다.** `public/.well-known/assetlinks.json` 을 아래처럼 만들어 웹을 배포한다.

   ```json
   [
     {
       "relation": ["delegate_permission/common.handle_all_urls", "delegate_permission/common.use_as_origin"],
       "target": { "namespace": "android_app", "package_name": "dev.zerokoo.zknote", "sha256_cert_fingerprints": ["지문"] }
     }
   ]
   ```

5. **만들어 설치한다.** 휴대폰의 「USB 디버깅」을 켜고 케이블로 잇는다. 갤럭시는 「보안 위험 자동 차단」을 잠시 끄고, 설치한 뒤 다시 켠다.

   ```sh
   git switch main && git pull
   android/release.sh ~/zk-note-key/zk-note.jks
   ```

   비밀번호를 물으면 친다. 지문이 웹에 없으면 스크립트가 설치하지 않고 알려 준다. 케이블이 없으면 만들어진 파일을 휴대폰으로 보내 누른다.

6. **옮긴다.** 옛 웹 앱에서 「저장됨」을 보고, 새 앱을 열어 알림을 허용한다. 로그인과 글이 그대로인지 본 뒤 옛 웹 앱을 지운다. 데이터도 지울지 물으면 남긴다. 홈 화면에 위젯을, 알림창에 「노트에 적기」를 더한다.

## 새 버전

이 폴더가 바뀐 PR 이 머지되면 위의 5 를 한 번 다시 한다. 덮어 설치되고 글과 로그인은 남는다. 번호는 `main` 의 커밋 수라 저절로 오른다.

`release.sh --trial` 은 같은 일을 시험용 이름과 디버그 키로 한다.
