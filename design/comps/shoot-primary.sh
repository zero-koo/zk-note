#!/bin/sh
# primary 색 변형 스크린샷: d-final/shots/primary/<변형>-{note-light,note-dark,tasks-light}.png + 비교 크롭
# python3 -m http.server 8765 (design/comps 에서) 가 떠 있어야 한다
IMP=/Users/zerokoo/.claude/plugins/cache/impeccable/impeccable/4.13.8/skills/impeccable/scripts/impeccable
export PUPPETEER_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
here="$(cd "$(dirname "$0")" && pwd)"; out="$here/d-final/shots/primary"; mkdir -p "$out"
for p in blue indigo teal amber rose graphite; do
  for v in "note light" "note dark" "tasks light"; do set -- $v
    rm -rf "$out/tmp"; mkdir -p "$out/tmp"
    "$IMP" shot "http://localhost:8765/d-final/?primary=$p&screen=$1&theme=$2" --viewport 1440x900 --out "$out/tmp" >/dev/null 2>&1
    mv "$out/tmp/1440x900.png" "$out/$p-$1-$2.png"
  done
done
rm -rf "$out/tmp"
python3 "$here/primary-compare.py" "$out"
