# 에이전트를 MCP 로 붙이기

에이전트(Claude Code, Orca 봇과 워커)는 제로노트의 원격 MCP 서버로 내 태스크를 만들고 찾고 고친다.
결정의 배경은 ADR-0020 에 있다.

## 1. 토큰 발급

1. 앱에서 사이드바 아래 계정 줄의 ⋯ 메뉴를 열고 **설정**으로 간다.
2. **API 토큰**에 에이전트 이름(예: `워커`)을 적고 **발급**을 누른다. 이 이름이 에이전트가 만든 태스크의
   「만든 이」와 댓글·상태 변경의 작성자로 남는다.
3. 토큰은 이 화면에서 한 번만 보인다. 바로 복사해 에이전트 설정에 넣는다. 잃어버리면 폐기하고 새로 발급한다.

MCP 주소도 같은 화면에 있다. 배포마다 다르다.

| 배포 | MCP 주소 |
|---|---|
| prod | `https://dependable-dragon-182.convex.site/mcp` |
| dev (QA 전용) | `https://elated-chipmunk-307.convex.site/mcp` |

토큰은 비밀번호처럼 다룬다. 레포, 이슈, 로그에 붙여 넣지 않는다.

## 2. Claude Code

```sh
claude mcp add --transport http zk-note https://dependable-dragon-182.convex.site/mcp \
  --header "Authorization: Bearer <토큰>"
```

`claude mcp list` 에서 `zk-note` 가 연결됨으로 보이면 된다. 설정 화면의 토큰 발급 직후 상자에 이 명령이 토큰까지
채워진 채로 있다.

## 3. Orca 봇

봇 설정은 오너가 바꾼다. `orca bot tools add` 는 MCP 서버를 URL 이나 실행 명령으로 받고, URL 에 헤더를 붙이는
옵션은 없다. 그래서 토큰을 헤더로 넣어 주는 다리 `mcp-remote` 를 명령으로 붙인다. 봇의 채팅에서 실행하거나
`--bot <봇 이름>` 을 붙인다.

```sh
orca bot tools add "npx -y mcp-remote https://dependable-dragon-182.convex.site/mcp --header 'Authorization: Bearer <토큰>'" --name zk-note --bot <봇 이름>
orca bot tools --bot <봇 이름>    # zk-note 가 보이고 시작 오류가 없는지 본다
```

붙인 뒤 봇에게 "zk-note 프로젝트에 '연결 확인' 태스크를 만들어 줘" 라고 시켜 본다. 앱의 태스크 화면에 바로
나타나고 「만든 이」가 토큰 이름이면 된다. 확인한 태스크는 휴지통으로 옮긴다.

## 도구

태스크는 id 나 `프로젝트#번호`(예: `zk-note#12`)로 부른다. 프로젝트는 이름으로 부른다.

| 도구 | 하는 일 |
|---|---|
| `list_projects` | 프로젝트 이름과 다음 번호. 보관한 프로젝트는 빠진다 |
| `find_tasks` | 제목·상태·프로젝트·종류로 찾기. 닫힌 태스크는 묻지 않으면 빠진다 |
| `get_task` | 한 태스크의 속성·상세·상세 속 첨부·완료 조건·하위·선행·링크·타임라인 |
| `create_task` | 만들기. 프로젝트를 주면 번호를 받는다 |
| `update_task` | 제목·상태·닫힌 사유·상세·완료 조건·기한·태그·프로젝트·종류·상위·선행·링크 고치기 |
| `delete_task` | 휴지통으로 옮기기. 30일 안에 앱에서 복원할 수 있다 |
| `comment_task` | 댓글 달기 |

프로젝트 이름을 앱에서 바꾸면 `옛이름#번호` 로는 찾지 못한다. 번호는 그대로이니 새 이름으로 부른다. 보관한
프로젝트에는 새 태스크를 넣을 수 없지만, 있던 태스크는 `이름#번호` 와 `find_tasks` 로 계속 찾고 고친다(ADR-0022).

`project` 를 주지 않은 하위 태스크는 앱에서 상위의 프로젝트를 따라간다(ADR-0018). 도구가 돌려주는 `project` 는 자기
프로젝트라 `null` 이고, `find_tasks` 의 `project` 로도 나오지 않는다. 상위의 `get_task` 가 `children` 으로 보여 준다.

완료 조건은 상세와 분리된 체크리스트이고 태스크가 아니다(ADR-0023). 따로 진행할 일이면 `parent` 를 준 하위 태스크로
만든다.

- `create_task` 의 `criteria` 는 글의 목록이다. 모두 체크되지 않은 채로 시작한다.
- `get_task`, `create_task`, `update_task` 는 `criteria` 로 `{ id, text, done }` 의 목록을 돌려준다.
- `update_task` 의 `updateCriteria` 는 `id` 로 가리킨 항목만 체크하거나(`done`) 고친다(`text`). `addCriteria` 는 맨 뒤에
  더하고 `removeCriteria` 는 지운다. 부르지 않은 항목은 그대로라서, 동시에 다른 항목을 체크해도 서로 지우지 않는다.
- 모두 체크해도 태스크의 상태는 바뀌지 않는다. 순서 바꾸기는 앱에서만 한다.

상세는 일반 텍스트로 쓰고 읽는다. 줄마다 문단 하나가 된다.

`update_task` 로 상세를 고치는 인자는 둘이고, 함께 줄 수 없다(ADR-0021).

- `appendDetail` 은 상세 아래에 문단을 덧붙인다. 있던 내용은 그대로 남는다.
- `detail` 은 상세를 통째로 바꾼다. 굵게·제목·표 같은 서식은 사라진다. 상세에 첨부, 주소로 넣은 이미지, 주소가 글자에 보이지
  않는 링크, 하위 태스크 체크박스가 있으면 호출 전체가 거절되고, 에이전트는 이유와 `appendDetail` 을 쓰라는 안내를 받는다. 그런 상세를 다시 쓰는 일은
  앱에서 한다.

`get_task` 의 `detail` 에는 글자만 있다. 상세에 보이는 첨부는 `attachments` 에 파일 이름·형식·크기로 따로 나온다.
파일 내용은 MCP 로 읽을 수 없다.

## 폐기

설정의 토큰 줄에서 **폐기**를 누르면 그 토큰을 쓰는 에이전트는 다음 호출부터 401 로 거절된다. 이미 남긴 태스크와
댓글의 이름은 그대로다.
