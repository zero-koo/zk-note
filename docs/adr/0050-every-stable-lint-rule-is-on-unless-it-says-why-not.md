# ADR-0050 — Biome 의 안정된 규칙은 모두 켠다. 끈 규칙이 이유를 적는다

- **상태**: 수용됨
- **날짜**: 2026-12-25
- **관련**: ADR-0025(캐시하지 않는 쿼리) · ADR-0051(커밋 훅) · 티켓 zk-note#152 · PR #137, #138 · `biome.json`

## 맥락

처음 린트를 넣을 때(#138)는 추천 규칙에서 시작해 `style` 전체와 접근성·suspicious 의 여러 규칙, import 정렬을 껐다. 켜지 않은 규칙은
아무도 다시 보지 않았다. 오너가 정했다(2026-12-25): 「import 자동 정렬 포함해서 lint 규칙은 최대한 엄격하게 설정해줘.」

## 결정

**`preset: "all"` 로 안정된 규칙을 모두 켠다. Biome 을 올리면 새로 안정된 규칙도 저절로 켜진다. 끄려면 아래 표에 이유를 적는다.
「걸리는 곳이 많다」는 이유가 되지 않는다.** 걸린 수는 이 결정 전의 코드(cccb33e)에서 셌다.

경고와 정보도 모두 커밋과 CI 를 막는다. 안정된 규칙의 많은 수가 정보 등급인데 `--error-on-warnings` 는 경고까지만 막으므로, `pnpm lint` 와
커밋 훅은 `biome/strict.mjs` 로 돌린다. 한 곳만의 예외는 `biome-ignore` 에 그 자리의 이유를 적는다. 같은 이유가 여러 곳에 되풀이되면
여기서 끄거나 옵션을 준다. 접근성 규칙은 이유가 같아도 끄지 않는다. 새 칸마다 사람이 다시 판단해야 한다.

### 어디서나 끈 규칙

| 규칙 | 걸린 수 | 이유 |
|---|---|---|
| `noVoid` | 258 | `noFloatingPromises` 와 부딪친다. 기다리지 않는 Promise 는 `void` 로 표시한다 |
| `useDefaultSwitchClause` | 14 | `useExhaustiveSwitchCases` 와 부딪친다. `default` 가 있으면 새 종류를 더했을 때 타입 검사가 빠진 곳을 알려 주지 못한다 |
| `noTernary` | 1,493 | JSX 안에는 `if` 를 쓸 수 없고, `noLeakedRender` 는 `&&` 를 삼항으로 고치라고 한다. 겹친 삼항은 `noNestedTernary` 가 막는다 |
| `noContinue` | 75 | 반복문의 이른 `continue` 를 막아 조건이 안으로 겹친다. 이른 `return` 을 쓰는 이 레포의 방식과 반대다 |
| `noReactSpecificProps` | 1,276 | Solid 를 위한 규칙이다. React 의 `className` 을 막는다 |
| `noJsxLiterals` | 419 | 번역할 글을 밖으로 빼게 한다. 앱의 말은 한국어 하나다 |
| `noAwaitInLoops` | 405 | 차례가 뜻인 곳을 막는다. 앞의 쓰기를 뒤에서 읽는 mutation, 순서대로 보내는 outbox, 차례로 누르는 브라우저 테스트가 그렇다 |
| `useAwait` | 55 | Promise 를 약속한 자리의 `async` 를 떼면 던진 오류가 거절이 아니라 그 자리에서 터진다. 동작이 바뀐다 |
| `noUnnecessaryConditions` | 45 | 바뀌는 값을 처음 값의 타입으로 본다. `useRef(false)` 뒤의 `if (!isShown.current)` 처럼 필요한 확인을 필요 없다고 한다 |
| `noUnresolvedImports` | 6 | 여섯 모두 틀린 지적이다. `react` 의 `Suspense` 가 없다고 한다. 타입 검사가 같은 것을 바르게 본다 |
| `noSecrets` | 470 | 긴 글자를 비밀 값으로 본다. 걸린 것은 테스트 이름과 className 이었다. 비밀 값은 gitleaks 가 커밋마다 본다 |
| `noMagicNumbers` | 1,811 | 이미 이름 붙인 상수의 식(`GRANT_MS = 10 * 60 * 1000`)과 제목의 단계(`toggle(3)`)까지 잡는다. 이름을 붙여도 뜻이 늘지 않는다 |
| `noInlineStyles` | 24 | 끌어서 정한 폭, 그래프의 자리처럼 그릴 때 정해지는 값은 클래스로 적을 수 없다. 고정된 모양은 이미 Tailwind 로 적는다 |
| `noJsxPropsBind` | 360 | 받는 컴포넌트가 `memo` 일 때만 뜻이 있다. 이 레포에는 드물고, 아닌 곳에 `useCallback` 을 두르면 의존성만 는다 |
| `useExportsLast` | 227 | 내보내는 것을 위에, 도우미를 아래에 두어 위에서부터 읽는 순서와 반대다 |
| `useComponentExportOnlyModules` | 78 | 개발 중의 빠른 새로고침만을 위한 규칙이다. 컴포넌트와 그것을 읽는 훅을 한 파일에 두는 경계를 깨게 한다 |
| `noExcessiveLinesPerFile`, `noExcessiveLinesPerFunction` | 75, 266 | 길이로 나누면 한 번만 부르는 조각이 생기고, 읽는 사람이 오갈 곳이 는다. 함께 바뀌는 것은 한곳에 둔다. 복잡한 함수는 아래의 상한이 본다 |

Vue, Solid, Next 처럼 이 레포에 없는 프레임워크의 묶음(`domains`)도 끈다. `test` 는 테스트에서만, `playwright` 는 `e2e/` 에서만 켠다.

### 일부에서만 끈 규칙

| 곳 | 규칙 | 걸린 수 | 이유 |
|---|---|---|---|
| 테스트 | `noNonNullAssertion` | 468 | 없으면 그 줄에서 터지는 것이 곧 테스트의 실패다 |
| 테스트 | `useTopLevelRegex` | 619 | 한 번 도는 코드라 빨라질 것이 없고, 찾는 글이 확인하는 줄에서 멀어진다 |
| 테스트 | `noEmptyBlockStatements` | 154 | 아무 일도 하지 않는 가짜 함수다 |
| 테스트 | `useArraySortCompare` | 32 | 차례를 맞춰 비교하려고 글자를 세운다. 어떤 차례든 같기만 하면 된다 |
| 테스트 | `noComponentHookFactories` | 17 | 가짜 컴포넌트를 테스트마다 만든다 |
| 테스트 | `noMisplacedAssertion` | 14 | 여러 테스트가 함께 쓰는 도우미가 제 전제를 확인한다 |
| 테스트 | `noNamespaceImport` | 5 | `h.p(h.li("…"))` 처럼 HTML 을 짓는 도우미의 이름이다 |
| `e2e/` | `noEmptyPattern` | 5 | Playwright 가 fixture 의 첫 인자를 `{}` 로 적게 한다 |
| 컴퓨터에서 도는 스크립트와 설정 | `noNodejsModules`, `noConsole`, `noProcessEnv` | 84, 6, 12 | Node 에서 돌고, 출력이 화면이고, 설정을 환경에서 읽는다. 앱의 코드에서는 켠다 |
| `convex/` | `noProcessEnv`, `noProcessGlobal` | 9, 9 | 비밀 값은 배포의 환경변수에만 있고, Convex 의 실행 환경에는 `node:process` 가 없다 |
| 도구가 기본 내보내기를 읽는 파일, `lazy()` 로 여는 화면 | `noDefaultExport` | 11 | Vite, Convex, React 가 그 이름을 정했다 |
| `globals.css` | `noHexColors` | 84 | 색 토큰을 정하는 하나뿐인 곳이다. 다른 파일에서는 켠다 |
| `globals.css` | `noDescendingSpecificity`, `noDuplicateSelectors` | 20, 4 | Tailwind 의 `@variant` 를 조건으로 보지 못해 같은 선택자가 겹쳤다고 한다. 상태의 차례로 적은 규칙을 옮기면 화면이 바뀐다 |
| `*.svg` | `noSvgWithoutTitle` | 3 | 아이콘 파일이다. 이름은 그것을 보이는 곳에서 붙인다 |

### 옵션을 준 규칙

- `useExhaustiveDependencies`: 필요 없는 의존성은 막지 않는다. 「이 값이 바뀌면 다시 돈다」는 뜻으로 넣은 곳이 많다.
- `noExcessiveCognitiveComplexity`: 지금 가장 복잡한 함수의 값(89, `use-task-sync.ts` 의 `sync`)을 상한으로 둔다. 함수를 나누면 이 수도 낮춘다. 올리지 않는다.
- `useNamingConvention`: 함수 안의 `const` 에도 `CONSTANT_CASE` 를 받는다. 객체와 타입의 키는 보지 않는다. MCP 도구, Tiptap, DOM 이 정한 이름이 많다. MCP 도구를 내보내는 파일에서는
  도구의 이름인 `snake_case` 를 받는다.
- `noConsole`: `console.error` 와 `console.warn` 은 받는다. 실패를 남기는 곳이다.
- `noIncrementDecrement`: `for` 의 끝에 오는 `i++` 은 받는다.
- `noExcessiveClassesPerFile`: 한 파일에 셋까지. 함께 던지는 오류나 step 과 그 짝은 한곳에 둔다.
- `useBaseline`: `accent-color`, `user-select`, `box-decoration-break`, `::selection` 은 받는다. 모르는 브라우저에서는 꾸밈만 빠진다.
- `useUniqueElementIds`: `<ShortcutHint id>` 는 받는다. 단축키의 이름이지 DOM 의 id 가 아니다.
- `useIterableCallbackReturn`: `forEach` 에 넘긴 함수가 값을 돌려주는 것도 막는다.
- `useConsistentTestIt`: 단위 테스트는 `it`, 브라우저 테스트는 `test`. 지금까지 쓴 대로다.

### nursery

아직 다듬는 중인 규칙은 실수를 잡는 것만 골랐다. 기다리지 않은 Promise, 늘 참인 비교, 쿼리 안의 지금 시각(ADR-0025), 인자 검사가 없는
Convex 함수, 서로 다투는 Tailwind 클래스 같은 것이다. 목록은 `biome.json` 의 `nursery` 에 있다. 모양만 정하는 것, 이 레포의 방식과
반대인 것(`noNull`, `useExplicitType`), 스키마를 바꿔야 하는 것(`noConvexDuplicateIndexes`)은 켜지 않았다.

### import

- `organizeImports` 가 순서를 정하고 `pnpm format` 이 고친다. 어긋나면 `pnpm format:check` 와 CI 가 실패한다.
- 이름 없이 부르기만 하는 import(CSS, 폴리필)는 옮기지 않는다. `__root.tsx` 의 글꼴과 `globals.css` 의 차례가 화면을 정한다.
- 파일의 확장자를 적는다(`useImportExtensions`). `backup/` 과 `release/` 는 Node 가 바로 돌려 이미 그래야 했다. Convex 가 만든 것은
  `.js` 로 적는다(`_generated/api.js`). 그 폴더에 있는 것은 `.js` 와 `.d.ts` 다. `convex/tsconfig.json` 은 `.ts` 를 받는다.

## 받아들이는 대가

- `if` 의 본문마다 중괄호가 있어 파일이 길어졌다.
- Biome 을 올리면 새 규칙이 걸릴 수 있다. 버전을 고정했으므로(2.6.11) 올리는 PR 에서 함께 고치거나 위의 표에 적는다.
- `src/lib/known.ts` 는 있어야 할 값이 없으면 던진다. 전에는 `!` 로 넘어가 뒤에서 터지던 곳이다.
