#!/bin/sh
# usage: calendar/shoot.sh [now a b c]   (design/comps 에서 python3 -m http.server 8765 가 떠 있어야 한다)
# → calendar/shots/<안>-{desktop,mobile}-{light,dark}.png   데스크탑 1280×860, 모바일 390×844
IMP=/Users/zerokoo/.claude/plugins/cache/impeccable/impeccable/4.13.8/skills/impeccable/scripts/impeccable
export PUPPETEER_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
out="$(cd "$(dirname "$0")" && pwd)/shots"; mkdir -p "$out"
for v in ${@:-now a b c}; do for th in light dark; do
  rm -rf "$out/tmp"; mkdir -p "$out/tmp"
  "$IMP" shot "http://localhost:8765/calendar/?v=$v&theme=$th" --viewport 1280x860,390x844 --out "$out/tmp" >/dev/null 2>&1
  mv "$out/tmp/1280x860.png" "$out/$v-desktop-$th.png"; mv "$out/tmp/390x844.png" "$out/$v-mobile-$th.png"
done; done
rm -rf "$out/tmp"; ls "$out"
