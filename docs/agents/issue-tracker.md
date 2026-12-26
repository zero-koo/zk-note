# Issue tracker: zk-note 앱

이 레포의 티켓과 스펙은 zk-note 앱 **prod 배포**의 `zk-note` 프로젝트에 번호 있는 태스크로 있다. 이 문서의 「본문」은 태스크 상세(`detail`)다. 에이전트는 앱의 MCP 서버로 읽고 쓴다. PR 은 GitHub(`zero-koo/zk-note`)에서 `gh` 로 다룬다.

이 레포는 앱 자체의 소스이기도 하다. dev 배포의 태스크는 QA 데이터이고 티켓이 아니다.

## 번호 읽는 법

- `zk-note#8` 은 앱 티켓이다. 앱 티켓은 문서·커밋·PR 어디서나 이렇게 적는다.
- `#87` 처럼 번호만 있으면 GitHub 의 PR 이나 옛 이슈다. `gh pr view 87` 로 찾고, 없으면 `gh issue view 87` 로 찾는다.

2026-12-22 에 열려 있던 GitHub 이슈를 앱으로 옮기고 원본을 닫았다. 옮긴 티켓의 본문에 남은 `#번호` 는 GitHub 번호다.

| GitHub 이슈 | 앱 티켓 |
|---|---|
| #13 | `zk-note#2` |
| #15 | `zk-note#3` |
| #44 | `zk-note#4` |
| #76 | `zk-note#5` |
| #77 | `zk-note#6` |
| #83 | `zk-note#7` |
| #87 | `zk-note#8` |

## 호출하는 법

zk-note MCP 서버가 세션에 붙어 있으면(`docs/mcp.md`) 그 도구를 바로 부른다. 붙어 있지 않거나 prod 인지 확실하지 않으면 아래 셸 함수를 쓴다. 도구 이름과 인자는 양쪽이 같다.

토큰은 `~/.config/zk-note/token` 에 있다. 이 함수는 토큰을 명령줄 인자로 넘기지 않고 출력하지도 않는다. 토큰 값을 출력하거나 문서·커밋·티켓에 적지 않는다. `set -x` 나 `curl -v` 를 켜면 토큰이 출력되니 켜지 않는다.

```bash
zk() {  # zk <도구> '<인자 JSON>'. bash 나 zsh 에서 쓴다.
  jq -nc --arg name "$1" --argjson args "$2" \
    '{jsonrpc: "2.0", id: 1, method: "tools/call", params: {name: $name, arguments: $args}}' |
    curl -sS https://dependable-dragon-182.convex.site/mcp \
      -H 'Content-Type: application/json' \
      -H @<(printf 'Authorization: Bearer %s\n' "$(<~/.config/zk-note/token)") \
      --data-binary @- |
    jq -e 'if .error then error(.error.message)
      elif .result.isError then error(.result.content[0].text)
      else .result.content[0].text | fromjson end'
}
```

에이전트의 셸 호출 사이에는 함수가 남지 않는다. 호출마다 함수 정의를 함께 넣는다. 실패하면 이유를 stderr 에 쓰고 0 이 아닌 값으로 끝난다.

도구마다 받는 인자는 `tools/list` 로 본다.

```bash
curl -sS https://dependable-dragon-182.convex.site/mcp \
  -H 'Content-Type: application/json' \
  -H @<(printf 'Authorization: Bearer %s\n' "$(<~/.config/zk-note/token)") \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq '.result.tools'
```

## 조작

예시의 `zk-note#N` 과 `zk-note#M` 은 자리표시자다. 실제 번호로 바꿔 쓴다. 그대로 부르면 `Task not found` 로 거절된다.

### 읽기

```bash
zk get_task '{"task":"zk-note#N"}'                      # 본문·완료 조건·태그·상위·하위·선행·링크·댓글(timeline)
zk find_tasks '{"project":"zk-note","limit":200}'       # 열린 티켓
zk find_tasks '{"project":"zk-note","status":"todo"}'   # 상태로 거르기
zk find_tasks '{"project":"zk-note","query":"Export","includeClosed":true}'  # 제목 검색, 닫힌 것 포함
```

`find_tasks` 는 새 번호부터 주고, `limit` 을 주지 않으면 50개다. 서버는 프로젝트에서 물은 상태의 티켓을 번호가 큰 것부터 200개까지 보고, `query` 를 주면 모든 프로젝트에서 관련 높은 200개만 고른 뒤 나머지 조건으로 거른다. 다 주지 못했거나 못했을 수 있으면 답의 `cut` 이 `true` 다. 닫힌 것까지 물으면 새 티켓이 200개를 채워 오래된 열린 티켓이 빠질 수 있으니, 열린 티켓은 `includeClosed` 없이 찾는다. 태그로 거르는 인자는 없으니 `jq` 로 거른다.

```bash
zk find_tasks '{"project":"zk-note","limit":200}' |
  jq -r '.tasks[] | select(.tags | index("ready-for-agent")) | "\(.ref) \(.title)"'

# /triage 가 볼 것: 역할 태그가 없거나 needs-triage·needs-info 인 티켓, 오래된 순
zk find_tasks '{"project":"zk-note","limit":200}' |
  jq -r '.tasks | reverse[] | select(.tags - (.tags - ["ready-for-agent","ready-for-human"]) == [])
    | "\(.ref) \(.tags) \(.title)"'
```

`needs-info` 의 답이 왔는지는 `get_task` 의 `timeline` 으로 본다. `author` 가 `null` 이면 오너가 앱에서 쓴 댓글이고, 이름이 있으면 그 토큰을 쓰는 에이전트가 쓴 것이다.

### 만들기

본문이 길면 파일에 쓰고 `jq` 로 인자를 만든다.

```bash
zk create_task "$(jq -n --rawfile detail /tmp/ticket.md '{
  project: "zk-note", title: "티켓 제목", kind: "feature", status: "todo",
  tags: ["ready-for-agent"], detail: $detail, blockedBy: ["zk-note#M"],
  criteria: ["완료 조건 한 줄", "또 한 줄"]
}')"
```

돌려받은 `ref` 가 새 티켓의 이름이다. `kind` 는 `feature`·`bug`·`docs`·`research`·`prototype` 중 하나다. `detail` 은 일반 텍스트이고 마크다운 기호도 글자 그대로 남는다.

**완료 조건은 `criteria` 로 넣는다.** 본문에 `- [ ]` 로 적지 않고, 하위 태스크로 만들지 않는다. 티켓이 끝났는지 확인하는 기준이고 태스크가 아니다(ADR-0023).

하위 **티켓**은 `parent` 와 `project` 를 함께 준다. 따로 진행할 일일 때만 만든다.

### 고치기

`update_task` 에는 바꿀 것만 준다.

```bash
zk comment_task '{"task":"zk-note#N","body":"댓글"}'
zk comment_task "$(jq -n --rawfile body /tmp/comment.md '{task: "zk-note#N", body: $body}')"  # 긴 댓글
zk update_task '{"task":"zk-note#N","status":"in_progress"}'
zk update_task '{"task":"zk-note#N","appendDetail":"본문 아래에 덧붙일 글"}'
zk update_task '{"task":"zk-note#N","addBlockers":["zk-note#M"]}'      # 빼기는 removeBlockers
zk update_task '{"task":"zk-note#N","parent":"zk-note#M"}'             # 풀기는 null
```

완료 조건을 채우면 그 항목만 체크한다. 항목의 `id` 는 `get_task` 가 준다.

```bash
zk get_task '{"task":"zk-note#N"}' | jq -r '.criteria[] | "\(.id) \(.done) \(.text)"'
zk update_task '{"task":"zk-note#N","updateCriteria":[{"id":"<항목 id>","done":true}]}'
zk update_task '{"task":"zk-note#N","addCriteria":["더할 조건"]}'      # 지우기는 removeCriteria 에 id
```

부르지 않은 항목은 그대로다. 모두 체크해도 상태는 바뀌지 않으니 티켓은 따로 닫는다.

- **`tags` 와 `links` 는 통째로 바뀐다.** 하나만 더하거나 뺄 때도 `get_task` 로 지금 값을 읽어 합친 목록을 준다.
- **본문에 더할 때는 `appendDetail` 을 쓴다.** `detail` 은 본문을 통째로 바꾸고 서식을 지운다. 본문에 첨부, 주소로 넣은 이미지, 글자와 주소가 다른 링크, 체크박스가 있으면 거절된다.
- 선행 티켓이 하나라도 열려 있으면 `get_task` 의 `blocked` 가 `true` 다.

역할 태그를 바꾸는 예는 `docs/agents/triage-labels.md` 에 있다.

### 닫기

```bash
zk update_task '{"task":"zk-note#N","status":"done"}'
zk update_task '{"task":"zk-note#N","status":"canceled"}'    # 안 하기로 함
zk update_task '{"task":"zk-note#N","status":"canceled","closedReason":"duplicate","duplicateOf":"zk-note#M"}'
```

닫는 이유는 먼저 `comment_task` 로 남긴다. `delete_task` 는 휴지통으로 옮기는 도구이고 닫기가 아니다. 잘못 만든 티켓에만 쓴다.

## 상태

| 상태 | 뜻 |
|---|---|
| `draft` | 초안. 아직 착수할 수 없다 |
| `todo` | 착수 가능 |
| `in_progress` | 누군가 작업 중 |
| `in_review` | PR 이 리뷰를 기다린다 |
| `done` | 완료 |
| `canceled` | 안 하기로 함 |

분류 라벨은 태그로 쓴다. 라벨과 상태의 짝은 `docs/agents/triage-labels.md` 에 있다.

## PR 과 잇기

PR 을 머지해도 티켓은 저절로 닫히지 않는다.

1. PR 본문에 `zk-note#번호` 를 적는다. `Closes #번호` 는 쓰지 않는다. GitHub 이 같은 번호의 다른 이슈를 닫는다.
2. PR 을 열면 티켓의 `links` 에 PR 주소를 더하고 상태를 `in_review` 로 바꾼다.
3. PR 이 머지되면 상태를 `done` 으로 바꾼다.

```bash
links=$(zk get_task '{"task":"zk-note#N"}' |
  jq -c '.links + [{url: "https://github.com/zero-koo/zk-note/pull/<PR 번호>"}]') &&
  zk update_task "$(jq -n --argjson links "$links" '{task: "zk-note#N", links: $links, status: "in_review"}')"
```

## Pull requests as a triage surface

**PRs as a request surface: no.** `/triage` 는 이 값을 읽는다. 앱 티켓만 다루고 PR 은 건드리지 않는다.

## When a skill says "publish to the issue tracker"

`zk-note` 프로젝트에 태스크를 만든다. 스킬의 티켓 양식은 이렇게 옮긴다.

- **Parent** 는 `parent`, **Blocked by** 는 `blockedBy`, **Acceptance criteria** 는 `criteria` 다. 본문에 다시 적지 않는다.
- 나머지 절은 `detail` 에 넣는다.
- 선행 티켓부터 만든다. 그래야 뒤 티켓이 `ref` 로 가리킬 수 있다.

## When a skill says "fetch the relevant ticket"

`zk get_task '{"task":"zk-note#번호"}'` 를 부른다. 완료 조건은 `criteria`, 하위 티켓은 `children`, 댓글은 `timeline` 에 있다.

## Wayfinding operations

`/wayfinder` 가 쓴다. **map** 은 티켓 하나이고, 그 하위 티켓이 풀어야 할 질문이다.

- **Map**: 태그 `wayfinder:map` 을 단 티켓. 본문에 Destination·Notes·Decisions so far·Not yet specified·Out of scope 를 둔다.
- **Child ticket**: `project` 와 `parent`(map)를 함께 준 티켓. 태그는 `wayfinder:research`·`wayfinder:prototype`·`wayfinder:grilling`·`wayfinder:task` 중 하나, 상태는 `todo` 다.
- **Blocking**: 티켓을 모두 만든 뒤 `addBlockers` 로 건다.
- **Frontier query**: map 의 하위 가운데 `todo` 이고 막히지 않은 티켓. 맨 위가 다음 차례다.

  ```bash
  zk get_task '{"task":"zk-note#N"}' |
    jq -r '.children[] | select(.status == "todo") | .id' |
    while read -r id; do
      zk get_task "{\"task\":\"$id\"}" | jq -r 'select(.blocked | not) | "\(.ref) \(.title)"'
    done
  ```

- **Claim**: 담당자 필드가 없으므로 상태를 `in_progress` 로 바꾸는 것이 선점이다. 세션의 첫 쓰기로 한다. 바꾸기 직전에 `get_task` 로 아직 `todo` 인지 본다.
- **Resolve**: 답을 `comment_task` 로 남기고, 상태를 `done` 으로 바꾸고, map 의 Decisions so far 에 티켓 제목과 `zk-note#번호`, 한 줄 요약을 더한다. 이 절은 본문 중간에 있으므로 통째로 읽어 고친 뒤 바로 되쓴다. 거절되면 `appendDetail` 로 아래에 덧붙인다.

  ```bash
  zk get_task '{"task":"zk-note#N"}' | jq -r '.detail' > /tmp/map.md
  # /tmp/map.md 를 고친다
  zk update_task "$(jq -n --rawfile detail /tmp/map.md '{task: "zk-note#N", detail: $detail}')"
  ```

- **Out of scope**: 티켓을 `canceled` 로 닫고 map 의 Out of scope 에 한 줄을 더한다.
