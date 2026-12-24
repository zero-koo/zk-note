# 고르는 글꼴

설정에서 고르는 글꼴의 파일이다. 기본 글꼴 Pretendard 와 코드의 JetBrains Mono 는 npm 에서 온다. 결정은 ADR-0033.

| 글꼴 | 출처 | 라이선스 | 크기(common + rest) |
|---|---|---|---|
| 고운 돋움 | [google/fonts `ofl/gowundodum`](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/gowundodum) | SIL OFL 1.1, `gowun-dodum-OFL.txt` | 0.5MB |
| Noto Serif KR | [google/fonts `ofl/notoserifkr`](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/notoserifkr) | SIL OFL 1.1, `noto-serif-kr-OFL.txt` | 2.5MB |

둘 다 Google Fonts 가 배포하는 원본이고, 예약된 글꼴 이름(RFN)이 없어 줄인 파일도 같은 이름으로 쓸 수 있다.

- `*-common.woff2`: 자주 쓰는 한글 2,350자(KS X 1001)와 라틴, 숫자, 기호.
- `*-rest.woff2`: 나머지 한글 8,822자.
- `*-preview.woff2`: `preview.json` 의 견본 글자만. 설정 화면이 글꼴을 받지 않고 모양을 보이는 데 쓴다.

원본에서 고친 것은 셋이다. 글자를 줄였고, 굵기를 400~700 으로 줄였고, 줄 안의 높이를 Pretendard 에 맞췄다.

`uv run design/fonts/build.py` 가 원본을 받아 해시를 확인하고 모두 다시 만든다. `preview.json` 을 고치면 다시 돌린다.
글꼴을 더하면 `design/fonts/build.py`, `src/styles/fonts.css`, `src/lib/appearance.ts` 를 고친다.
이름이 `-common`, `-rest` 로 끝나는 파일은 서비스 워커가 미리 받지 않는다(`service-worker/plugin.ts`).
