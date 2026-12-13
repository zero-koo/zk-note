#!/bin/sh
# usage: shoot.sh <comp-dir>   (python3 -m http.server 8765 from design/comps 가 떠 있어야 한다)
# → <comp>/shots/{desktop,mobile}-{note,tasks}-{light,dark}.png
IMP=/Users/zerokoo/.claude/plugins/cache/impeccable/impeccable/4.13.8/skills/impeccable/scripts/impeccable
export PUPPETEER_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
c=$1; out="$(cd "$(dirname "$0")" && pwd)/$c/shots"; mkdir -p "$out"
for th in light dark; do for sc in note tasks; do
  rm -rf "$out/tmp"; mkdir -p "$out/tmp"
  "$IMP" shot "http://localhost:8765/$c/?theme=$th&screen=$sc" --viewport 1440x900,390x844 --out "$out/tmp" >/dev/null 2>&1
  mv "$out/tmp/1440x900.png" "$out/desktop-$sc-$th.png"; mv "$out/tmp/390x844.png" "$out/mobile-$sc-$th.png"
done; done
rm -rf "$out/tmp"; ls "$out"
# 본문 아래쪽(표·코드블록)
for th in light dark; do
  rm -rf "$out/tmp"; mkdir -p "$out/tmp"
  "$IMP" shot "http://localhost:8765/$c/?theme=$th&at=h-memo" --viewport 1440x900 --out "$out/tmp" >/dev/null 2>&1
  mv "$out/tmp/1440x900.png" "$out/desktop-note-lower-$th.png"
done; rm -rf "$out/tmp"
