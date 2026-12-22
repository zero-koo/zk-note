# Triage Labels

스킬은 다섯 가지 triage 역할로 말한다. 이 레포의 티켓은 zk-note 앱의 태스크이고(`docs/agents/issue-tracker.md`), 역할은 태그와 상태로 나타낸다.

| 스킬의 역할 | 태그 | 상태 | 뜻 |
|---|---|---|---|
| `needs-triage` | `needs-triage` | `draft` | 오너가 아직 판단하지 않았다 |
| `needs-info` | `needs-info` | `draft` | 요청한 사람의 답을 기다린다 |
| `ready-for-agent` | `ready-for-agent` | `todo` | 명세가 끝나 에이전트가 혼자 할 수 있다 |
| `ready-for-human` | `ready-for-human` | `todo` | 사람이 해야 한다 |
| `wontfix` | 없음 | `canceled` | 하지 않는다 |

- 역할 태그는 하나만 둔다. 역할을 바꿀 때는 옛 역할 태그를 빼고 상태도 함께 바꾼다. `wontfix` 로 닫을 때도 역할 태그를 뺀다.
- `tags` 는 통째로 바뀌므로 다른 태그를 함께 넘긴다.
- 태그는 미리 만들어 둘 필요가 없다. 처음 쓸 때 생긴다.

스킬의 분류 역할은 태그가 아니라 `kind` 로 쓴다. `bug` 는 `bug`, `enhancement` 는 `feature` 다.

역할을 바꾸는 예:

```bash
# zk 함수는 docs/agents/issue-tracker.md 에 있다.
tags=$(zk get_task '{"task":"zk-note#N"}' |
  jq -c '.tags - ["needs-triage","needs-info","ready-for-agent","ready-for-human"] + ["ready-for-agent"]') &&
  zk update_task "$(jq -n --argjson tags "$tags" '{task: "zk-note#N", tags: $tags, status: "todo"}')"
```
