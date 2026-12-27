#!/bin/sh
# 휴대폰에 설치할 앱을 만들고, 케이블로 이은 휴대폰이 있으면 설치한다. 순서와 준비는 README.md 에 있다.
#
#   android/release.sh ~/키/zk-note.jks
#   android/release.sh --trial            시험용 이름과 디버그 키로
#
# 키의 비밀번호는 apksigner 가 바로 묻는다. 이 스크립트도 Gradle 도 알지 못해 어디에도 남지 않는다.
set -eu

key=${1:?키 파일의 경로를 적어 주세요. 예: android/release.sh ~/키/zk-note.jks}
if [ "$key" = --trial ]; then
  set -- --ks "$HOME/.android/debug.keystore" --ks-pass pass:android
  name=
  label=ZK-Note-trial
else
  [ -f "$key" ] || { echo "키 파일이 없습니다: $key" >&2; exit 1; }
  set -- --ks "$(cd "$(dirname "$key")" && pwd)/$(basename "$key")"
  name=-Preal
  label=ZK-Note
fi
cd "$(dirname "$0")"

# The number goes up with each commit of main, and a phone takes only a higher one.
if [ -n "$name" ]; then
  git fetch --quiet origin main
  if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ] || [ -n "$(git status --porcelain)" ]; then
    echo "origin/main 과 똑같은 곳에서 돌려 주세요. 고친 것이 있거나 다른 커밋에 있습니다." >&2
    exit 1
  fi
fi
number=$(git rev-list --count HEAD)

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
tools=$ANDROID_HOME/build-tools/$(ls "$ANDROID_HOME/build-tools" | sort -V | tail -1)
adb=$ANDROID_HOME/platform-tools/adb

pnpm install --frozen-lockfile
./gradlew --quiet ${name:+"$name"} "-PversionCode=$number" :app:testDebugUnitTest :app:assembleRelease

apk=$PWD/app/build/$label-$number.apk
"$tools/apksigner" sign "$@" --out "$apk" app/build/outputs/apk/release/app-release-unsigned.apk
rm -f "$apk.idsig"
fingerprint=$("$tools/apksigner" verify --print-certs "$apk" | sed -n 's/.*SHA-256 digest: //p' | head -1 | tr a-f A-F | sed 's/../&:/g; s/:$//')

echo "만들었습니다: $apk"
echo "키의 지문(SHA-256): $fingerprint"

# Without this in the web app Chrome shows its address bar, and gives the app no line to the page.
site=https://zk-note.vercel.app/.well-known/assetlinks.json
if [ -n "$name" ] && ! curl -fs "$site" | grep -qi "$fingerprint"; then
  echo "아직 설치하지 마세요. $site 에 이 지문이 없습니다. 지문을 웹에 넣어 배포한 뒤에 다시 돌려 주세요."
  exit 0
fi

if [ "$("$adb" get-state 2>/dev/null)" = device ]; then
  printf '이은 휴대폰(%s)에 설치할까요? [y/N] ' "$("$adb" shell -n getprop ro.product.model | tr -d '\r')"
  read -r answer
  [ "$answer" != y ] || "$adb" install -r "$apk"
else
  echo "이은 휴대폰이 없습니다. 이 파일을 휴대폰으로 보내 누르면 설치됩니다."
fi
