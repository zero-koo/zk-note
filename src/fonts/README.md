# 고르는 글꼴

설정에서 고르는 글꼴의 파일이다. 기본 글꼴 Pretendard 와 코드의 JetBrains Mono 는 npm 에서 온다. 결정은 ADR-0033.

| 글꼴 | 출처 | 라이선스 | 크기(미리 보기 제외) |
|---|---|---|---|
| 고운 돋움 | [google/fonts `ofl/gowundodum`](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/gowundodum) | SIL OFL 1.1, `gowun-dodum-OFL.txt` | 0.5MB |
| Noto Serif KR | [google/fonts `ofl/notoserifkr`](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/notoserifkr) | SIL OFL 1.1, `noto-serif-kr-OFL.txt` | 2.5MB |
| 손글씨 펜(`pen`) | 나눔손글씨 펜, [google/fonts `ofl/nanumpenscript`](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/nanumpenscript) | SIL OFL 1.1, `pen-OFL.txt` | 0.6MB |
| D2Coding 1.4.0 | [naver/d2-coding-font `VER1.4.0`](https://github.com/naver/d2-coding-font/releases/tag/VER1.4.0), 합자 없는 쪽 | SIL OFL 1.1, `d2coding-OFL.txt` | 1.4MB |

원본의 sha256 은 `design/fonts/build.py` 에 있고, 만들 때마다 맞는지 본다.

고친 글꼴에는 원본의 예약된 이름(RFN)을 쓸 수 없다(OFL 1.1 의 조건 3).

- 고운 돋움과 Noto Serif KR 에는 예약된 이름이 없어, 줄인 파일도 같은 이름으로 쓴다.
- 나눔손글씨 펜은 "Nanum", "NanumPen" 등이 예약돼 있다. 고친 파일의 이름은 "ZK Pen" 이고, 화면에는 "손글씨 펜"으로 적고 무엇을 고친
  것인지 밝힌다.
- D2Coding 은 "D2Coding" 이 예약돼 있다. 원본을 압축만 해서([OFL FAQ 2.2](https://openfontlicense.org/ofl-faq/)) 이름을 그대로 쓴다.
  글자를 줄이거나 높이를 바꾸면 이름도 바꿔야 한다. 견본만 담은 파일의 이름은 "ZK Code Preview" 다.

- `*-common.woff2`: 자주 쓰는 한글 2,350자(KS X 1001)와 라틴, 숫자, 기호.
- `*-rest.woff2`: 나머지 한글 8,822자.
- `*-whole.woff2`: 나누지 않은 전부.
- `*-preview.woff2`: `preview.json` 의 견본 글자만. 설정 화면이 글꼴을 받지 않고 모양을 보이는 데 쓴다.

D2Coding 말고는 원본에서 셋을 고쳤다. 글자를 줄였고, 굵기를 400~700 으로 줄였고, 줄 안의 높이를 Pretendard 에 맞췄다.
나눔손글씨 펜은 같은 크기에서 작게 보여 1.4배로 키웠다. 한글 한 글자의 폭이 Pretendard 와 같아진다(0.86em).

`uv run design/fonts/build.py` 가 원본을 받아 해시를 확인하고 모두 다시 만든다. `preview.json` 을 고치면 다시 돌린다.
글꼴을 더하면 `design/fonts/build.py`, `src/styles/fonts.css`, `src/lib/appearance.ts` 를 고친다.
이름이 `-common`, `-rest`, `-whole` 로 끝나는 파일은 서비스 워커가 미리 받지 않는다(`service-worker/plugin.ts`).
