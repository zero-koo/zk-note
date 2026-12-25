# ADR-0051 — 커밋 훅은 인덱스를 고치고, 훅의 내용은 브랜치에 있다

- **상태**: 수용됨
- **날짜**: 2026-12-25
- **관련**: ADR-0050(린트 규칙) · 티켓 zk-note#152 · `.githooks/`

## 맥락

포맷과 린트는 CI 만 봤다. 오너가 커밋 훅을 요청했다(2026-12-25). 이 레포에는 조건이 셋 있다.

- 워크트리 여러 개가 `.git` 하나를 함께 쓴다. 훅 파일도 하나라, 한 브랜치에서 깐 훅이 훅을 모르는 옛 브랜치의 커밋에서도 돈다.
- 오너의 컴퓨터에는 이미 `.git/hooks/pre-commit` 이 있다. 스테이지한 비밀 값을 막는 gitleaks 이고, 레포에는 없는 파일이다.
- `pnpm install` 은 CI 와 Vercel 에서도 돈다.

## 결정

**`.git/hooks/pre-commit` 에는 한 줄만 넣고, 하는 일은 브랜치의 `.githooks/` 에 둔다.**

- `pnpm install` 의 `prepare` 가 `.githooks/install.mjs` 를 부른다. 이미 있는 훅은 지우거나 옮기지 않고 첫 줄 바로 아래에
  `[ ! -f .githooks/pre-commit ] || sh .githooks/pre-commit || exit 1` 을 넣는다. 그 전의 파일은 `pre-commit.before-zk-note` 로 남긴다.
- 이미 설치한 워크트리에서 의존성이 그대로면 `pnpm install` 은 `prepare` 를 부르지 않는다. 그때는 `pnpm run prepare` 로 깐다. 훅은 모든
  워크트리에 하나라 한 번이면 된다.
- 브랜치에 `.githooks/pre-commit` 이 없으면 그 줄은 지나간다. 옛 브랜치에서는 전처럼 있던 훅만 돈다.
- 우리 훅이 먼저 고치고 있던 훅이 나중에 돈다. 비밀 값 검사는 실제로 커밋될 글을 본다.
- `core.hooksPath` 를 정해 두었거나 있던 훅이 셸 스크립트가 아니면 건드리지 않고, 넣을 줄을 알린다. 훅을 되돌려 놓는 도구가 만든 것이면
  (`"$0.chained"` 로 다음 훅을 부르는 것) `pre-commit.chained` 에 넣는다. 이때는 있던 훅이 먼저 돌고, 그 훅이 다음 것을 부르지 않고 끝나면 린트도 돌지 않는다. CI 가 같은 것을 본다.
- CI 와 `.git` 이 없는 곳(Vercel)에서는 아무것도 하지 않는다. 깔지 못해도 설치는 실패하지 않는다.

**훅은 작업 폴더가 아니라 인덱스를 본다.** `.githooks/fix-staged.ts` 가 인덱스를 임시 폴더에 풀고, 커밋에 담긴 파일에만 `biome check --write`
를 돌린다.

- 일부만 스테이지한 파일은 스테이지한 것만 고쳐 커밋한다. 나머지 변경은 작업 폴더에 남는다. 고친 것은 작업 폴더에도 합치고, 같은 줄이
  겹치면 작업 폴더를 그대로 둔다. stash 를 쓰지 않으므로 중간에 멈춰도 잃는 것이 없다. stash 는 워크트리들이 함께 쓰기도 한다.
- 고칠 수 없는 문제가 있으면 커밋을 막고 아무것도 바꾸지 않는다.
- 설치하지 않은 워크트리(`node_modules` 가 없는 곳)에서는 알리고 지나간다. CI 가 같은 것을 본다.
- `git commit --no-verify` 는 비밀 값 검사까지 건너뛴다. 쓰지 않는다.

### gitleaks 가 없는 컴퓨터

비밀 값 검사는 레포가 아니라 컴퓨터마다의 것으로 둔다. 우리 훅은 gitleaks 를 부르지 않는다.

- 있던 훅이 gitleaks 를 부르는데 프로그램이 없으면 커밋이 막힌다. 전과 같다. `brew install gitleaks` 로 푼다.
- 새로 받은 컴퓨터에는 이 검사가 없다. `.git/hooks/pre-commit` 끝에 `gitleaks protect --staged --redact -v` 를 넣는다.

### 쓰지 않은 도구

| 도구 | 이유 |
|---|---|
| husky | `core.hooksPath` 를 바꾼다. 그 순간 있던 비밀 값 검사가 모든 워크트리에서 조용히 멈춘다 |
| lefthook | 있던 `pre-commit` 을 `.old` 로 옮기고 제 것을 놓는다. 설정이 없는 옛 브랜치에서는 비밀 값 검사도 돌지 않는다 |
| lint-staged | 일부 스테이지를 stash 로 다룬다. 워크트리들이 stash 를 함께 쓴다 |
| `biome check --staged` | 스테이지한 파일의 이름만 보고 작업 폴더의 내용을 읽는다. 일부 스테이지에서 커밋될 글과 다르다 |
| git 설정으로 거는 훅(`hook.<이름>.command`) | 이 컴퓨터의 git(2.50)에는 없다 |

## 받아들이는 대가

- 훅을 직접 쓴 스크립트(200줄쯤)로 갖는다. 실제 커밋으로 도는 테스트가 지킨다(`.githooks/commit-hook.test.ts`).
- 커밋마다 레포를 임시 폴더에 푼다. 순환 import 처럼 다른 파일까지 보는 규칙과 패키지의 타입을 읽는 규칙이 CI 와 같게 돌아야 해서다.

## 되돌리기

`package.json` 의 `prepare` 와 `.githooks/` 를 지우면 넣은 줄은 아무 일도 하지 않는다. 줄까지 지우려면 `.git/hooks/pre-commit` 에서
`# zk-note` 로 끝나는 줄을 지운다.
