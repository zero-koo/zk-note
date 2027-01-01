# AGENTS.md

ZK-Note 레포에서 에이전트가 참고하는 규약 파일.

## 코딩 규칙

### 포맷과 린트는 Biome 이 본다

안정된 규칙은 모두 켜져 있고, 끈 규칙과 이유는 ADR-0050 의 표에 있다. 규칙을 끄거나 옵션을 바꾸면 그 표에도 적는다. 「걸리는 곳이 많다」는 이유가 되지 않는다.

커밋 훅이 담긴 파일을 포맷하고 import 를 정렬하고 린트한다. `pnpm install` 이 깔고, 이미 설치한 곳에서는 `pnpm run prepare` 로 깐다(ADR-0051). 막히면 고치고 다시 커밋한다. `--no-verify` 는 비밀 값 검사까지 건너뛰니 쓰지 않는다. 손으로는 `pnpm format`(포맷과 import 순서)과 `pnpm lint` 를 돌린다. CI 가 둘 다 검사하고, 경고가 있어도 실패한다.

규칙을 어겨야 하면 바로 윗줄에 `// biome-ignore <규칙>: <이유>` 를 적는다. 파일의 모든 곳에서 이유가 같으면 맨 위에 `biome-ignore-all` 하나로 적는다. 훅의 의존성은 기계적으로 더하지 않는다. 더해서 동작이 바뀌면 `useExhaustiveDependencies(<이름>)` 으로 그 하나만 억제한다.

상대 경로와 `~/` 의 import 에는 확장자를 적는다. `convex/_generated` 의 것은 `.js` 다(`_generated/api.js`). 있을 수밖에 없는 값은 `!` 대신 `known(value, "what")`(`~/lib/known.ts`)으로 읽는다. 아무 일도 하지 않는 함수는 `noop`(`~/lib/noop.ts`)이다.

### 쿼리는 기본으로 캐시한다

`src/` 에서 Convex 쿼리는 `~/lib/query-cache` 의 `useQuery` 로 읽는다. `convex/react` 의 `useQuery` 를 바로 가져오면 `pnpm lint` 가 실패한다(`biome/no-uncached-query.grit`). 캐시하면 안 되는 쿼리만 같은 파일의 `useUncachedQuery` 로 읽고, 부르는 줄 위에 `// biome-ignore lint/plugin/no-uncached-query: <이유>` 를 적는다. 서버 쿼리 안에서 `Date.now()` 를 읽지 않는다. 배경은 ADR-0025.

`useQuery` 의 결과는 기기에도 남아, 서버의 답이 오기 전에는 지난번 값이 나온다(ADR-0026). 그 값으로 편집을 시작하는 화면은 `useQueryResult` 의 `isFromDevice` 를 보고 `<EditLock>` 으로 감싼다. 고치는 버튼과 입력에는 `useEditLock()` 을 편다. 예외는 노트의 본문과 제목과 프로젝트, 태스크의 제목·상태·기한·상세·완료 조건, 노트와 태스크를 만들고 옮기고 휴지통에 넣고 빼는 일, 첨부를 넣고 빼는 일, 그리고 습관을 더하고 고치고 체크하는 일이다. `src/lib/drafts/outbox.ts` 에 담겨 오프라인에서도 된다. 버튼과 입력에는 `useOutboxLock()` 을 편다.

태스크의 그 값들은 mutation 을 바로 부르지 않고 `useTaskEdits()` 로 고친다. 노트, 태스크, 첨부를 주는 쿼리를 더하면 `src/lib/drafts/overlay.ts` 에도 더해 못 보낸 편집이 보이게 한다. 태스크를 주는 쿼리는 `src/lib/newest-tasks.ts` 의 `READINGS` 에도 더해 끊긴 채 옛 값이 보이지 않게 한다. 답이 태스크의 무엇을 말하는지(`tells`)와 가장 새 값으로 다시 만든 답(`shown`)을 적는다.

새로 만든 것은 서버가 id 를 줄 때까지 `local-` id 를 쓴다. 쿼리와 outbox 는 둘 다 받지만, mutation 에 직접 넘기지 않는다. React key 는 `useNewIds().keyOf`, 비교는 `idOf` 로 한다.

### 태스크를 쓰면 바뀐 것으로 적힌다

앱은 태스크 목록에서 바뀐 것만 읽는다(ADR-0059). mutation 은 `convex/owner.ts` 의 감싼 것이나 `convex/trackedDb.ts` 의 `internalMutation` 으로 만든다. `_generated/server.js` 의 것을 바로 쓰면 바뀐 태스크가 적히지 않는다(`owner.test.ts` 가 막는다). `tasks.list` 의 답이나 태스크에 싣는 값을 바꾸면 `convex/taskChanges.ts` 와 `src/lib/synced-tasks.ts` 의 `listOf` 도 함께 바꾸고 `src/lib/device.ts` 의 `BASE_SHAPE` 를 올린다. `taskChanges` 의 답은 화면에 `tasks.list` 로만 나오므로 `overlay.ts` 와 `READINGS` 에 더하지 않는다. Convex 의 낙관적 업데이트로 태스크를 고치는 곳은 `showInChanges`(`synced-tasks.ts`)로 목록에도 보인다.

### 단축키는 한곳에 적는다

키는 `src/lib/shortcuts.ts` 에 더하고, 듣는 곳에서는 `isPressed` 나 `keymapFor` 로, 보이는 곳에서는 `shortcutLabel` 이나 `<ShortcutHint>` 로 읽는다. 화면에 "⌘K" 같은 글을 직접 쓰지 않는다.

### 로그인과 연결은 브라우저로 확인한다

로그인, 연결 끊김, 오프라인 동작을 바꾸면 `pnpm e2e` 를 돌리고, 새 동작은 `e2e/` 에 테스트로 더한다. 로컬 백엔드만 쓴다. 돌리는 법과 도우미는 `docs/agents/e2e.md`.

## Agent skills

### Issue tracker

티켓은 zk-note 앱 prod 배포의 `zk-note` 프로젝트에서 MCP 로 관리하고 `zk-note#번호` 로 부른다. `#번호` 만 있으면 GitHub 의 PR 이나 옛 이슈다. PR 은 GitHub 에서 `gh` CLI 로 다루고, 머지한 뒤 티켓을 직접 `done` 으로 바꾼다. 외부 PR 은 triage 대상이 아니다. 호출 방법은 `docs/agents/issue-tracker.md`.

### Triage labels

canonical 5개 역할(`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`)을 티켓의 태그와 상태로 나타낸다. 자세한 내용은 `docs/agents/triage-labels.md`.

### Domain docs

단일 컨텍스트 — 루트 `CONTEXT.md` 하나 + `docs/adr/`. 자세한 내용은 `docs/agents/domain.md`.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
