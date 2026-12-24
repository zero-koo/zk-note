# 이모지 자료

`:` 뒤에 친 말로 이모지를 찾고 종류별로 훑는 데 쓰는 이름과 검색어다. 그림은 들어 있지 않고 운영체제의 것을 쓴다.

| 자료 | 출처 | 라이선스 |
|---|---|---|
| 순서, 종류, 영어 짧은 이름(`:tada:` 의 `tada`) | [emojibase-data 18.0.0](https://www.npmjs.com/package/emojibase-data/v/18.0.0) | MIT, `emojibase-LICENSE.txt` |
| 한국어와 영어 이름, 검색어 | 유니코드 CLDR 을 emojibase-data 가 옮긴 것 | Unicode License v3, `unicode-LICENSE.txt` |

`emoji.json` 은 종류의 목록이다. 이모지마다 `[글자, 한국어 이름, "다른 이름|…", "검색어|…"]` 만 담는다. 이름이 맞는 것이 검색어가 맞는 것보다 먼저 나온다. 다른 이름에는 영어 이름과 짧은 이름이 있고, 몇 개는 `build.mjs` 의 `ALSO_NAMED` 가 더한 한국어다. 원본에서 뺀 것은 다음과 같다.

- 피부색을 입힌 것과 피부색 조각.
- 이모지 15.1(2023년)보다 새 것. 몇 해 지난 기기에서는 네모로 보인다.

`node design/emoji/build.mjs` 가 원본을 받아 해시를 확인하고 다시 만든다.
앱을 여는 데 받는 파일이 아니다. 웹에서는 서비스 워커가 뒤에서 받아 두고, 앱은 처음 찾을 때 읽는다.
