# ZK-Note — 아키텍처 설계

> 생성일: 2026-04-26  
> 기반: REQUIREMENTS.md

---

## 1. 시스템 개요

```
┌─────────────────────────────────────────────────────────────┐
│  클라이언트 — 동일한 React 코드 (TanStack Start + TipTap)    │
│                                                             │
│  ┌──────────────┐   ┌──────────────┐   ┌──────────────┐     │
│  │  데스크탑     │   │   웹브라우저   │   │   모바일     │     │
│  │  (1순위/MVP) │   │   (2순위)    │   │  (3순위/PWA) │     │
│  │              │   │              │   │              │     │
│  │ ┌──────────┐ │   │              │   │              │     │
│  │ │  Tauri   │ │   │              │   │              │     │
│  │ │  WebView │ │   │              │   │              │     │
│  │ └────┬─────┘ │   │              │   │              │     │
│  │      │ IPC   │   │              │   │              │     │
│  │ ┌────▼─────┐ │   │              │   │              │     │
│  │ │ Tauri 셸 │ │   │              │   │              │     │
│  │ │ (Rust)   │ │   │              │   │              │     │
│  │ │ - 메뉴/창 │ │   │              │   │              │     │
│  │ │ - 단축키  │ │   │              │   │              │     │
│  │ │ - 자동업뎃│ │   │              │   │              │     │
│  │ │ - 향후:   │ │   │              │   │              │     │
│  │ │  터미널/FS│ │   │              │   │              │     │
│  │ └──────────┘ │   │              │   │              │     │
│  └──────────────┘   └──────────────┘   └──────────────┘     │
│                                                             │
│  ┌─────────────────────────────────────────────────────┐    │
│  │  공통 React 앱 (src/)                               │    │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐             │    │
│  │  │  Editor  │ │  Tasks   │ │ Calendar │             │    │
│  │  │ (TipTap) │ │  View    │ │  View    │             │    │
│  │  └────┬─────┘ └────┬─────┘ └────┬─────┘             │    │
│  │       │            │            │                    │    │
│  │  ┌────▼────────────▼────────────▼────┐               │    │
│  │  │  Platform Abstraction Layer       │               │    │
│  │  │  (lib/platform: tauri | web)      │               │    │
│  │  └─────────────────┬─────────────────┘               │    │
│  │  ┌─────────────────▼─────────────────┐               │    │
│  │  │     Convex React Client           │               │    │
│  │  │  (useQuery / useMutation)         │               │    │
│  │  └─────────────────┬─────────────────┘               │    │
│  └────────────────────┼─────────────────────────────────┘    │
└───────────────────────┼──────────────────────────────────────┘
                        │ WebSocket (실시간)
┌───────────────────────▼──────────────────────────────────────┐
│                   Convex Backend (단일 소스)                  │
│                                                              │
│   ┌──────────┐  ┌──────────┐  ┌──────────┐                   │
│   │  notes   │  │  tasks   │  │ folders  │                   │
│   │ queries/ │  │ queries/ │  │ queries/ │                   │
│   │mutations │  │mutations │  │mutations │                   │
│   └────┬─────┘  └────┬─────┘  └────┬─────┘                   │
│   ┌────▼────────────▼──────────────▼────┐                    │
│   │           Convex Database           │                    │
│   │  users / folders / notes / tasks /  │                    │
│   │  attachments                        │                    │
│   └─────────────────────────────────────┘                    │
│   ┌─────────────────────────────────────┐                    │
│   │         Convex File Storage         │                    │
│   │         (이미지, 첨부파일)            │                    │
│   └─────────────────────────────────────┘                    │
└──────────────────────────────────────────────────────────────┘
```

**핵심 설계 원칙**:

- **단일 React 코드베이스**가 데스크탑(Tauri WebView) / 웹브라우저 / 모바일(PWA) 모두에서 동작
- 플랫폼 의존 코드는 `lib/platform/` 추상화 레이어로 격리 — UI 컴포넌트는 플랫폼을 인지하지 않음
- Tauri 셸은 메뉴/단축키/자동업데이트 등 OS 기능만 담당, 앱 로직은 React 쪽에 둠
- 데이터는 모든 플랫폼 공통으로 Convex 클라우드 단일 소스 사용

---

## 2. 프로젝트 디렉토리 구조

```
zk-note/
├── src-tauri/                     # ⭐ Tauri 데스크탑 셸 (Rust)
│   ├── src/
│   │   ├── main.rs                # 엔트리포인트
│   │   ├── lib.rs                 # 플러그인 등록 + OAuth 리스너 커맨드
│   │   ├── oauth_loopback.rs      # 데스크탑 OAuth 루프백 리스너 (ADR-0009)
│   │   ├── theme.rs               # 창 틀의 테마 (ADR-0037)
│   │   ├── navigation_guard.rs    # 메인 WebView 가 앱 밖으로 나가지 못하게 (ADR-0009)
│   │   ├── menu.rs                # 앱 메뉴 정의
│   │   ├── capture/               # 빠른 캡처: 전역 단축키와 작은 창 (ADR-0045)
│   │   ├── notices.rs             # macOS 알림 (ADR-0048)
│   │   └── commands.rs            # IPC 커맨드 (향후 터미널/FS 등)
│   ├── icons/                     # 앱 아이콘 (모든 플랫폼)
│   ├── tauri.conf.json            # Tauri 설정 (윈도우, 권한, 업데이터)
│   ├── Cargo.toml
│   └── build.rs
│
├── api/share.ts                   # Vercel 함수: 서비스 워커가 없을 때 공유한 글을 받는다 (ADR-0056)
│
├── convex/                        # Convex 백엔드 (모든 플랫폼 공유)
│   ├── schema.ts
│   ├── auth.ts                    # Convex Auth 설정 + currentUser (ADR-0007)
│   ├── auth.config.ts             # 배포가 신뢰할 JWT 발급자
│   ├── authRedirect.ts            # 로그인 후 redirect 화이트리스트 (ADR-0009)
│   ├── http.ts                    # /api/auth/* — Google 이 되돌아오는 곳
│   ├── owner.ts                   # 소유자 module — 신원 해석은 여기 하나뿐 (ADR-0002)
│   ├── notes.ts
│   ├── tasks.ts
│   ├── folders.ts
│   └── attachments.ts
│
├── src/                           # ⭐ 모든 플랫폼이 공유하는 React 코드
│   ├── routes/                    # TanStack Start 파일 기반 라우팅
│   │   ├── __root.tsx             # 루트 레이아웃 (auth guard, theme, 플랫폼 감지)
│   │   ├── index.tsx              # / → /daily redirect
│   │   ├── daily.tsx              # 오늘의 Daily Note
│   │   ├── notes/
│   │   │   ├── index.tsx
│   │   │   └── $noteId.tsx
│   │   ├── tasks/
│   │   │   └── index.tsx
│   │   ├── projects/
│   │   │   ├── index.tsx
│   │   │   └── $projectId.tsx
│   │   ├── calendar/
│   │   │   └── index.tsx
│   │   └── auth/
│   │       └── callback.tsx       # 웹 OAuth 콜백 (데스크탑은 별도)
│   │
│   ├── components/
│   │   ├── layout/
│   │   │   ├── AppShell.tsx
│   │   │   ├── Sidebar.tsx
│   │   │   └── RightPanel.tsx
│   │   ├── editor/
│   │   │   ├── NoteEditor.tsx
│   │   │   ├── extensions/
│   │   │   │   ├── TaskNode.tsx
│   │   │   │   ├── WikiLink.tsx
│   │   │   │   ├── SlashCommands.tsx
│   │   │   │   └── index.ts
│   │   │   └── toolbar/
│   │   │       └── EditorToolbar.tsx
│   │   ├── sidebar/
│   │   │   ├── FolderTree.tsx
│   │   │   ├── FolderItem.tsx
│   │   │   └── NoteItem.tsx
│   │   ├── tasks/
│   │   │   ├── TaskList.tsx
│   │   │   ├── TaskItem.tsx
│   │   │   ├── TaskDetail.tsx
│   │   │   └── TaskCreateForm.tsx
│   │   └── calendar/
│   │       ├── CalendarView.tsx
│   │       └── DayPanel.tsx
│   │
│   ├── lib/
│   │   ├── platform/              # ⭐ 플랫폼 추상화 레이어
│   │   │   ├── index.ts           # 인터페이스 + 자동 분기 (런타임 감지)
│   │   │   ├── types.ts           # PlatformAdapter 인터페이스
│   │   │   ├── tauri.ts           # Tauri invoke 기반 구현 (deep link, 메뉴, 단축키, 향후 터미널)
│   │   │   └── web.ts             # 웹/PWA 구현 (브라우저 API 또는 no-op)
│   │   ├── editor/export-note.ts  # 노트 하나를 .md 로. 저장은 platform.saveFile
│   │   ├── editor/markdown.ts     # 노트 문서 → 마크다운 (한 방향)
│   │   └── utils.ts
│   │
│   └── styles/
│       └── globals.css            # Tailwind + 테마 변수
│
├── public/
├── package.json
├── app.config.ts                  # TanStack Start 설정 (SPA 모드 옵션)
└── README.md
```

### 디렉토리 설계 원칙

- **`src-tauri/`** 는 Tauri 셸 전용. React 코드를 직접 import하지 않음. IPC 커맨드만 노출.
- **`src/`** 는 데스크탑 / 웹 / 모바일이 100% 공유.
- 플랫폼 분기는 오로지 **`src/lib/platform/`** 안에서만 일어남. 다른 곳에서 `window.__TAURI__` 등을 직접 참조하지 않음.
- 라우트와 컴포넌트는 `usePlatform()` 훅을 통해서만 OS 기능에 접근.

---

## 3. Convex 데이터베이스 스키마

스키마 원본은 `convex/schema.ts` 하나다. 필드 목록을 여기에 복제하면 반드시 어긋나므로,
이 문서는 테이블의 **역할과 불변식**만 기록한다.

| 테이블 | 담는 것 | 소유자 |
|---|---|---|
| `users` | 로그인한 사용자. 문서의 `_id` 가 곧 신원이다 (ADR-0007) | — (사용자 본인) |
| `authSessions` 외 auth 테이블 | Convex Auth 가 소유하는 세션·계정·토큰 (ADR-0007). Google `sub` 은 `authAccounts` 에 있다 | — (라이브러리) |
| `folders` | 노트를 담는 그릇. `parentId` 로 중첩된다 | `userId` |
| `notes` | 글 한 편의 메타데이터(제목·폴더·태그·링크). 본문은 `noteBodies` (ADR-0014) | `userId` |
| `noteBodies` | 노트 하나의 본문. ProseMirror JSON 문자열, 저장 버전, 검색용 평문 (ADR-0014. #34 의 하위 티켓이 만든다) | `userId` |
| `noteVersions` | 노트의 지난 기록. 바뀐 본문의 버전, 저장한 시각, 쓴 쪽. 30일 뒤 지운다 (ADR-0052) | `userId` |
| `noteVersionBodies` | 지난 기록 하나의 문서. 목록이 읽지 않게 떼어 둔다 (ADR-0052) | `noteVersions` 를 통해 |
| `noteTags` | 노트와 그 본문에 적힌 태그의 쌍. 저장할 때마다 본문에 맞춘다 (ADR-0038) | `userId` |
| `noteTemplates` | 템플릿. 이름, 본문(태스크와 첨부를 가리키지 않는다), 새 데일리 노트에 쓰는지 (ADR-0046) | `userId` |
| `agentEdits` | 에이전트가 노트 본문을 고칠 때마다 고치기 전 본문. 30일 뒤 지운다 (ADR-0030) | `userId` |
| `agentNoteChanges` | 에이전트가 노트의 제목, 태그 이름, 휴지통을 바꾼 기록과 전의 값. 30일 뒤 지운다 (ADR-0040) | `userId` |
| `fileGrants` | 에이전트가 첨부를 주고받는 주소 하나의 허가. 주소에 든 비밀 값은 해시만 두고, 만료되면 지운다 (ADR-0041) | `userId` |
| `tasks` | 노트와 별개로 존재하는 할 일. `linkedNoteId` 로 노트를 가리킬 수 있다 | `userId` |
| `taskChanges` | 태스크마다 마지막으로 바뀐 커밋의 시각. 앱이 바뀐 것만 읽게 한다. 지운 태스크의 것도 남는다 (ADR-0059) | `userId` |
| `taskEpochs` | 바뀌면 앱이 태스크를 모두 다시 읽는 번호 (ADR-0059) | `userId` |
| `habits` | 습관. 이름, 아이콘, 횟수의 이력, 한 동안. 그만둬도 남는다 (ADR-0061) | `userId` |
| `habitChecks` | 습관을 한 날. 습관과 날짜마다 하나이거나 없다 (ADR-0061) | `userId` |
| `chats` | 봇과의 대화 하나. 제목, 마지막으로 말한 시각, 끝난 답과 그것을 본 시각, 봇이 지금 하는 일 (ADR-0027, 0028) | `userId` |
| `chatMessages` | 대화에서 오간 말. 쓴 이와 답을 받았는지 (ADR-0027) | `userId` |
| `googleConnections` | 구글 연결 하나. 잠근 갱신 토큰과 마지막 문제 (ADR-0049) | `userId` |
| `googleRequests` | 맺는 중인 구글 연결. 비밀은 해시만 두고 10분 뒤 지운다 (ADR-0049) | `userId` |
| `googleCalendars` | 연결한 구글 계정의 캘린더와, 보일지 고른 것 (ADR-0049) | `userId` |
| `googlePages` | 캘린더 화면 한 장(여섯 주)의 구글 일정. 볼 때 통째로 바꾸고, 한 달 넘게 안 본 것은 다른 장을 받을 때 지운다 (ADR-0049) | 연결의 소유자 |
| `attachments` | 노트에 딸린 파일. 실제 바이트는 Convex File Storage | `userId` |

불변식:

- **모든 문서는 정확히 한 명의 소유자를 가진다.** `users` 를 뺀 네 테이블 전부에
  `userId` 가 있고, 백엔드 함수는 소유자 module 을 통과해야만 이 문서들에 닿는다
  (ADR-0002).
- 저장된 파일에는 소유자 필드가 없다. 그 파일을 가리키는 `attachments` 레코드가
  소유자를 정하므로, 이미 남이 claim 한 `storageId` 는 거절한다(`by_storage` 인덱스).
- 데일리 노트는 날짜가 정체성이라 만들어진 뒤 `dailyNoteDate` 가 바뀌지 않는다.

> **`notes.content` 는 없어진다 (ADR-0014, 2026-12-14)**: ADR-0003 의 마크다운 원본은 대체됐다. 노트 본문은 `noteBodies` 의 JSON 문서이고, 검색은 그 평문(`text`)을 본다. 마크다운은 `.md` 내보내기와 에이전트의 도구(ADR-0035)에서만 만든다. `content` 와 마크다운 파싱 경로는 #38 에서 지웠다.

---

## 4. 핵심 데이터 흐름

### 4.1 노트 편집 → 저장 흐름

> **바뀜 (ADR-0014)**: 아래 그림의 마크다운 직렬화 단계는 없어진다. 에디터의 문서를 JSON 으로 보내고(태스크 체크박스는 id 만 남기고 걷어낸 채), 저장은 기준 버전이 서버와 같을 때만 쓴다. 다르면 충돌 사본을 만든다.

```
사용자 타이핑
    │
    ▼
TipTap Editor (ProseMirror JSON - 메모리)
    │
    │ onChange (debounce 500ms)
    ▼
markdownSerializer(editorContent)
    │
    │ 마크다운 문자열
    ▼
useMutation("notes:update") → Convex DB 저장
    │
    │ Convex 실시간 반영
    ▼
다른 탭/기기의 useQuery 자동 업데이트
```

### 4.2 Daily Note 태스크 생성 흐름

```
Daily Note에서 "- [ ] 할일 작성"
    │
    ▼
TipTap TaskNode Extension 감지
    │
    ▼ (taskId가 없는 경우)
useMutation("tasks:create") 호출
  → { title, linkedDate: today, linkedNoteId }
    │
    ▼
반환된 taskId를 TaskNode 속성에 저장
    │
    ▼
노트 저장 시 마크다운으로 직렬화:
  "- [ ] 할일 작성" (표준 마크다운)
  + 노트 content에 taskId 메타 주석 (HTML comment): <!-- task:taskId -->
```

> **설계 결정**: 마크다운 호환성 유지를 위해 태스크는 `- [ ] 제목`으로 직렬화. taskId는 HTML 주석으로 보존하여 재로드 시 Convex 태스크와 연결.
>
> **구현 (#9, ADR-0012)**: 태스크가 원본이고 id 가 붙은 체크박스는 태스크의 뷰다. 노트를 연 에디터가 체크박스의 제목·완료·하위 내용(`tasks.detail`)을 태스크와 맞추고(`src/lib/editor/task-sync.ts`), 마크다운의 체크박스 줄은 저장용 스냅숏이다. 태스크는 타이핑을 멈춘 뒤 만들어지고, 빈 체크박스는 태스크가 아니다. 체크박스 줄이나 노트를 지워도 태스크는 남는다. 다른 곳의 변경은 열린 노트에 바로, 닫힌 노트에는 다음에 열 때 반영된다.

### 4.3 태스크 상태 동기화 흐름

```
체크박스 클릭 (어디서든: 노트 뷰 / 태스크 뷰)
    │
    ▼
useTaskEdits().toggle(task) → 보낼 편집(outbox)에 담고 화면은 바로 바뀜 (ADR-0026)
    │
    ▼
useMutation("taskEdits:apply", { key, taskId, change })
    │
    ▼
Convex DB 업데이트
    │
    ├── 노트 에디터의 TaskNode → useQuery로 상태 반영
    └── 태스크 뷰의 TaskItem → useQuery로 상태 반영
```

---

## 5. TipTap 확장 설계

### 5.1 확장 목록

| 확장                | 용도                          | 출처              |
| ------------------- | ----------------------------- | ----------------- |
| `StarterKit`        | 기본 마크다운 요소 전체       | TipTap 공식       |
| `Markdown`          | ProseMirror ↔ Markdown 직렬화 | `tiptap-markdown` |
| `CodeBlockLowlight` | 신택스 하이라이트             | TipTap 공식       |
| `Mathematics`       | LaTeX/KaTeX 렌더링            | TipTap 공식       |
| `Image`             | 외부 이미지(`src`) 렌더링     | TipTap 공식       |
| **`Attachment`**    | 첨부 블록(첨부 id 만 저장, #10) | **커스텀**      |
| `TaskList`          | `- [ ]` 체크리스트 (베이스)   | TipTap 공식       |
| **`TaskNode`**      | Convex 태스크 DB 연동 토글    | **커스텀**        |
| **`WikiLink`**      | `[[노트이름]]` 양방향 링크    | **커스텀**        |
| **`SlashCommands`** | `/` 커맨드 팔레트             | **커스텀**        |

### 5.2 커스텀 TaskNode 명세

```typescript
// TaskNode: Convex 태스크와 1:1 연결된 에디터 노드
Node.create({
  name: "taskNode",
  group: "block",
  atom: true, // 내부 편집 없음 (React 컴포넌트로 렌더)

  addAttributes() {
    return {
      taskId: { default: null }, // Convex Task ID
      title: { default: "" }, // 초기 제목 (로딩 전 표시용)
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(TaskNodeComponent);
    // TaskNodeComponent: useQuery로 Convex 태스크 실시간 구독
    // 체크박스, 토글(상세 내용), 제목 편집 포함
  },

  // 마크다운 직렬화: "- [ ] 제목 <!-- task:id -->"
  // 마크다운 역직렬화: <!-- task:id --> 감지 → Convex에서 태스크 로드
});
```

### 5.3 커스텀 WikiLink 명세

```typescript
// 실제 구현은 Mark 가 아니라 인라인 atom Node 이고, 직렬화는
// [[노트이름]]<!-- note:id --> 다 (ADR-0011, src/lib/editor/wiki-link.ts).
// 아래는 초기 스케치로 남긴다.
// WikiLink: [[노트 이름]] → 클릭 시 해당 노트로 이동
Mark.create({
  name: "wikiLink",
  addAttributes() {
    return {
      noteTitle: { default: null },
      noteId: { default: null }, // 저장 시 resolve된 ID
    };
  },
  // 렌더: 파란색 링크, hover 시 미리보기 팝오버
  // 마크다운: [[노트이름]] 그대로 직렬화 (표준 wikilink 포맷)
});
```

---

## 5.4 플랫폼 추상화 레이어

데스크탑(Tauri)과 웹/모바일이 동일한 React 코드를 공유하기 위한 핵심 메커니즘.

### 인터페이스 정의

인터페이스 원본은 `src/lib/platform/types.ts` 하나다. 여기에 옮겨 적지 않는다 —
사본은 코드보다 먼저 낡는다. 지켜야 할 성질만 남긴다:

- 모든 멤버는 **필수**이며 `tauri`·`web` 양쪽에 실제 구현이 있다. 호출부는
  `platform.method?.()` 로 방어하지 않는다. 한쪽에만 있는 기능은 다른 쪽에서 `null` 이다(`capture`, ADR-0045).
- 이 경계를 사이에 두고 **실제로 달라지는 것만** 멤버가 된다. 구현이나 호출부가 없던
  시그니처(메뉴 핸들러·내장 터미널, 그리고 양쪽 다 throw 하던
  `startOAuthFlow`, 웹 구현이 없던 `setWindowTitle`)는 모두 제거했다. 두 번째 어댑터가
  생기는 시점에 다시 넣는다.
- **OAuth 는 돌아왔다 (#4, 2026-08-16).** ADR-0004 가 "웹과 갈라지는 곳은 브라우저가 어디로
  돌아오는가와 `?code=` 를 누가 줍는가 두 군데뿐"이라고 적은 그 두 곳이 `beginOAuthFlow()` 뒤에
  있다. 커스텀 스킴 딥링크는 쓰지 않는다.
- **#5 에서 두 단계가 됐다 (2026-12-13, ADR-0009).** `beginOAuthFlow()` 가
  `{ redirectTo, finish(url), cancel() }` 을 돌려준다. 처음의 `startOAuthFlow(url)` 한 호출로는
  부족했다 — 돌아올 주소가 `signIn` **전에** 필요한데, 데스크탑에서 그 주소는 리스너를 열어야
  생기는 포트다. 웹은 `redirectTo` 가 `/auth/callback`, `finish` 가 `null` 이다 — 라이브러리가
  이미 탭을 옮겼고 코드는 URL 로 돌아오므로 **호출부가 할 일이 없다는 완결된 답**이다. 이로써 이 interface 의 모든 멤버가
  양쪽에 실제 구현을 갖는다.

### 런타임 분기

`src/lib/platform/index.tsx` 의 `getPlatform()` 이 `window.__TAURI__` 유무로 어댑터를
골라 한 번만 만들고 캐시한다. 생성이 실패하면 진행 중이던 약속을 비워 다음 호출이 다시
시도한다 — 그 재시도 동작은 `__tests__/index.test.ts` 가 고정한다.

### 사용 예 (UI 컴포넌트는 플랫폼을 인지하지 않음)

```typescript
const platform = usePlatform();
await platform.saveFile("note.md", new Blob([markdown]));
// → 데스크탑: OS save dialog
// → 웹/PWA: anchor 다운로드
```

### 빌드 산출물

| 타겟     | 빌드 도구                     | 산출물                                                |
| -------- | ----------------------------- | ----------------------------------------------------- |
| 데스크탑 | `tauri build`                 | `.app` (macOS), `.msi` (Windows), `.AppImage` (Linux) |
| 웹       | `pnpm build` (Start SPA 모드) | `dist/client` 정적 파일. Vercel 이 올린다 (§8.2.3)    |
| 모바일   | 웹과 같은 빌드                | 홈 화면에 설치한 웹 앱(ADR-0031, `docs/pwa.md`)       |

---

## 6. 라우트 설계

```
/                   → /daily (redirect)
/daily              → 오늘의 Daily Note (자동 생성)
/notes              → 노트 목록 (휴대폰에서는 데일리 노트와 태그도)
/tags?tag=여행       → 태그와 그 하위 태그가 있는 노트 (ADR-0038)
/notes/:noteId      → 노트 에디터
/tasks              → 태스크 뷰
  ?view=list        → 리스트 뷰 (기본)
  ?view=calendar    → 캘린더 뷰
  ?date=YYYY-MM-DD  → 특정 날짜 필터
/calendar           → 캘린더(월간·주간)
/habits             → 습관의 이번 주와 이어진 기록 (ADR-0061)
/habits/:habitId    → 습관 하나의 기록
/chat               → /daily 로 가면서 옆에 대화 목록을 연다 (전에 쓰던 주소)
/chat/:chatId       → /daily 로 가면서 옆에 그 대화를 연다 (전에 쓰던 주소)
/auth/callback      → Google OAuth 콜백 처리
```

---

## 7. UI 레이아웃 구조

시각 기준은 루트 `DESIGN.md`, 기준 시안은 `design/comps/d-final/` (2026-12-14 오너 결정).

```
┌──────────┬──────────────────────────────┬───────────────┐
│  Sidebar │  브레드크럼 줄: 상위 / 현재    │  Right Panel  │
│          │  저장 상태 · 검색(⌘K) · 패널토글│               │
│  - 오늘  ├──────────────────────────────┤  - 이 노트의  │
│  - 습관  │                              │    태스크     │
│  - 태스크│        Editor / View         │    (진행 막대)│
│  - 캘린더│  [노트 에디터 | 태스크 뷰   │  - 백링크     │
│  - 데일리│   | 캘린더 뷰]              │  - 아웃라인   │
│    노트  │                              │  (탭 없이     │
│  - 태그  │                              │   세로로 쌓음)│
│  - 노트  │                              │               │
│  - 계정  │       [flex: 1]              │  [272px]      │
│  [248px] │  본문 최대 700px             │  접이식       │
│  접이식  │                              │               │
└──────────┴──────────────────────────────┴───────────────┘
```

- 전체 폭 상단 바(GNB)는 두지 않는다. 저장 상태·검색(⌘K)·우측 패널 토글은 에디터 위 브레드크럼 줄에, 사용자 메뉴는 사이드바 맨 아래 계정 줄에 있다.
- 테마는 설정에서 고른다: 라이트, 다크, 기기 설정(처음 값). `<html>` 의 `color-scheme` 하나로 바뀐다(ADR-0037).

**모바일 반응형** (760px 이하): 사이드바/우측 패널 숨김, 하단 탭 네비게이션(오늘·노트·태스크·캘린더·프로젝트). 검색과 계정 메뉴는 위의 브레드크럼 줄에 있다. 백링크는 노트 끝으로 내려온다.

---

## 8. 인증 흐름

> **결정됨 (2026-08-16, ADR-0007): 세션은 `@convex-dev/auth` 가 소유한다.**
> `convex/auth.ts` 의 Option A/B 게이트는 이것으로 닫혔다. 웹은 구현 완료(#4),
> 데스크탑은 #5.

### 8.1 공통 흐름

```
앱 진입
  │
  ▼
AuthGate — useConvexAuth() 가 배포가 토큰을 받아들였는지 본다
  │
  ├── 인증됨 → 앱 진입 (여기서부터만 구독이 열린다)
  │
  ├── 확인 중, 이 세션의 저장분 있음 → 마지막으로 본 내용으로 앱 진입. 구독 없음, 노트의 글·제목과 태스크의 값만 고칠 수 있음 (ADR-0026)
  │     └── 확인되면 그 자리에서 구독이 열리고 고칠 수 있다
  │
  ├── 확인 중, 저장분 없음 → "로그인 상태를 확인하는 중…"
  │     └── 3초가 넘으면 → "서버의 답이 늦어지고 있습니다…" 와 로그아웃 버튼
  │
  └── 미인증 → 로그인 화면 (SignInScreen)
        │
        ▼
      Google 버튼 → flow = platform.beginOAuthFlow()   ← 웹/데스크탑이 갈라지는 지점
        │                                  (웹: /auth/callback, 데스크탑: 127.0.0.1:<port>/callback)
        ▼
      signIn("google", { redirectTo: flow.redirectTo })
        │
        ▼
      flow.finish(redirect)
        │
        ▼
      [플랫폼별 분기 — 8.2 / 8.3 참고]
        │
        ▼
      ConvexAuthProvider 가 토큰 쌍을 저장하고 만료 전에 갱신한다
        │
        ▼
      users 레코드는 로그인 처리 중 서버가 이미 만들었다 (upsert 함수 없음)
        │
        ▼
      /daily 로 redirect
```

**세션이 끝나는 때는 둘뿐이다**: 서버가 세션을 거절했거나, 사용자가 로그아웃했을 때.

- 네트워크 오류로는 로그인 화면으로 가지 않는다. `SessionClient`(`src/lib/session-client.ts`)가 1초에서 30초까지
  간격을 늘리며 다시 시도한다. 열려 있던 화면은 그대로 둔다. 연결이 3초 넘게 없으면 화면 위에 한 줄로 알린다
  (`ConnectionNotice`).
- 화면에 돌아오면 기다리던 간격을 끊고 바로 다시 연결한다(`src/lib/return-to-screen.ts`). Android 는 숨은 앱의 네트워크를 막으므로
  숨어 있는 동안에는 소켓을 열지 않는다.
- 로그아웃은 먼저 기기에 남긴 쿼리 결과를 지운다. 그다음 서버 답을 3초까지 기다리고, 답이 없어도 이 기기의 토큰을 지운 뒤 앱을 다시 연다
  (`src/lib/sign-out.ts`). 도중에 앱이 꺼지면 다음에 켤 때 마저 끝낸다.
- 못 보낸 편집(ADR-0015)이 있으면 연결된 동안 3초까지 보내기를 기다리고, 그래도 남으면 취소·남겨 두기·버리기를
  묻는다. 빠른 캡처나 적기에서 저장했지만 노트에 넣지 못한 글(ADR-0045)이 있어도 그 글을 보이고 묻는다. 앱이 스스로 부른 「오늘 노트 열기」는 쓴 글이 아니므로 세지 않는다. 켤 때 뜨는 확인 화면의 로그아웃은 묻지 않고 남긴다. 그때는 누구의 임시 저장인지 아직 열지 않았다.

### 8.2 웹 환경 (브라우저)

표준 OAuth redirect 흐름. `signIn` 이 현재 탭을 Google 로 옮기고 → 배포가
`convex.site/api/auth/callback/google` 에서 코드를 교환한 뒤 → `/auth/callback?code=…` 로
되돌린다. `ConvexAuthProvider` 가 그 `code` 를 세션으로 바꾸고 URL 에서 지운다.
`finish` 는 여기서 `null` 이다 — 브라우저가 이미 다 했다.

### 8.2.1 배포 준비 (레포 밖 작업, 한 번만)

이 세 가지가 없으면 로그인은 코드와 무관하게 실패한다.

1. **Google Cloud** — OAuth 클라이언트를 **Web application** 타입으로 만들고, 승인된
   redirect URI 에 `https://<deployment>.convex.site/api/auth/callback/google` 을 넣는다.
   (Desktop 타입이 아니다 — ADR-0004 가 밝힌 대로 Google 이 보는 구간은 배포 쪽이다.)
2. **`npx @convex-dev/auth`** — JWT_PRIVATE_KEY·JWKS·SITE_URL 을 배포에 써 준다.
   **SITE_URL 값을 확인할 것**: 이 앱의 dev 서버는 3000 번인데(`vite.config.ts`,
   `strictPort: true`) 도구가 Vite 기본값 5173 을 가정할 수 있다. 어긋나면 로그인 후
   되돌아오지 못한다.
3. **`npx convex env set AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`** — 클라이언트 자격증명.
   앱 번들이 아니라 배포에 둔다. `.env.local` 에 넣으면 브라우저로 새어 나간다.

구글 캘린더의 연결은 로그인과 다른 클라이언트를 쓴다. 준비는 `docs/google-calendar.md`.

웹의 마감 알림에는 `PUSH_VAPID_KEY` 도 있어야 한다. 없어도 다른 것은 다 된다(`docs/due-reminder.md`).

### 8.2.2 배포는 둘이다 (2026-12-21)

| | dev `elated-chipmunk-307` | prod `dependable-dragon-182` |
|---|---|---|
| 쓰는 곳 | `pnpm dev`(localhost:3000), 워커 QA | 설치된 데스크탑 앱, Vercel 의 웹 |
| 앱이 URL 을 읽는 곳 | `.env.local` (커밋 안 함) | `.env.production` (커밋함) |
| 함수 배포 | `npx convex dev` | `npx convex deploy` |
| SITE_URL | `http://localhost:3000` | `tauri://localhost`. 웹을 올리면 웹 주소 (§8.2.3) |

- DB 는 나뉜다. dev 에서 만든 노트는 데스크탑 앱에 보이지 않는다.
- Vite 는 `vite build` 때 `.env.production` 을 `.env.local` 보다 위에 둔다. 그래서
  로컬 데스크탑 빌드와 CI 릴리스(`release.yml`)가 둘 다 prod 를 본다. 둘은 같은 `pnpm desktop:build` 로 만든다. `.env.local` 을
  고칠 필요가 없다.
- 로컬에서 설치용 앱을 만들 때는 `pnpm desktop:build` 를 쓴다. updater 서명 키는
  `release.yml` 에만 있으므로 updater 산출물을 끄고 `.app` 하나만 만든다. 결과는
  `src-tauri/target/release/bundle/macos/ZK-Note.app`. 번호가 0.1.2 라 다음 확인 때 채널의 앱으로 바꾸라고 알린다.
- 안드로이드 앱(`android/`, ADR-0057)은 배포된 웹을 띄운다. 오너의 맥에서 `android/release.sh` 로 서명하고 설치한다. 순서는 `android/README.md`.
- SITE_URL 은 웹 로그인이 돌아올 주소다. 데스크탑은 언제나 루프백 절대 주소를 `redirectTo` 로
  보내므로(ADR-0004) SITE_URL 을 바꿔도 로그인이 그대로다 (`convex/authRedirect.test.ts`).
  Google 화면에서 15분을 넘기면 `redirectTo` 쿠키가 만료돼 SITE_URL 로 돌아간다. 데스크탑은 그 전에
  5분 기한으로 기다리기를 멈춘다.
- Google 클라이언트는 dev 와 같은 Web application 클라이언트 하나를 쓴다. 승인된
  redirect URI 에 두 배포의 `/api/auth/callback/google` 이 함께 들어 있어야 한다.

### 8.2.3 웹 배포 (Vercel, #92)

빌드 설정은 `vercel.json` 에 있다. `pnpm build` 결과인 `dist/client` 를 정적으로 올리고, 파일이 없는
경로는 모두 `index.html` 로 보낸다. Convex URL 은 `.env.production` 에서 읽는다.

처음 한 번 하는 일:

1. Vercel 에서 GitHub 레포 `zero-koo/zk-note` 를 가져온다. Production Branch 는 `main`, Root Directory 는
   레포 루트다. 빌드 설정은 `vercel.json` 이 정하므로 화면에서 바꾸지 않는다. 환경변수도 넣지 않는다.
   Vercel 에 `VITE_CONVEX_URL` 을 넣으면 `.env.production` 을 이긴다.
2. 배포가 끝나면 Production 주소를 확인하고, prod 의 SITE_URL 을 그 주소로 바꾼다.
   `npx convex env set --prod SITE_URL https://<웹 주소>`. 그 전에는 웹 로그인이 `tauri://localhost` 로
   돌아가 실패한다.
3. 웹과 데스크탑에서 각각 로그아웃했다가 다시 로그인해 본다.

Google OAuth 클라이언트는 바꾸지 않는다. Google 이 되돌리는 곳은 웹 주소가 아니라 prod 배포의
`/api/auth/callback/google` 이고, 데스크탑 로그인이 이미 그 주소를 쓴다. 다만 Google Cloud 의 OAuth 동의
화면이 「테스트」 상태면 테스트 사용자만 로그인된다. 누구나 가입하게 하려면 「프로덕션」으로 게시한다.

알아 둘 것:

- **함수를 먼저 배포한다.** `main` 에 머지하면 웹은 바로 새 화면으로 바뀌지만 Convex 함수는
  `npx convex deploy` 를 해야 바뀐다. 함수가 바뀐 PR 은 머지 전에 함수를 배포한다. 설치된 데스크탑 앱도 같은
  함수를 쓰므로 옛 화면에서도 도는 변경이어야 한다.
- **SITE_URL 은 주소 하나만 받는다.** 도메인을 바꾸면 SITE_URL 도 바꾼다.
- **`main` 만 배포하고 PR 의 Preview 는 만들지 않는다.** Preview 가 무료 요금제의 배포 한도(하루 100번)를 다 쓰면
  Production 배포까지 막힌다. Preview 에서는 로그인도 되지 않는다.
- **배포할 브랜치는 `vercel.json` 의 `git.deploymentEnabled` 가 정한다.** `*` 는 `feat/x` 처럼 `/` 가 든 이름에 맞지
  않아 `**` 로 끈다. `**` 는 `main` 에도 맞으므로 `"main": true` 를 지우면 Production 배포도 멈춘다.
- **`convex/_generated` 는 커밋한다.** Vercel, `ci.yml` 의 타입 검사, `release.yml` 은 배포가 없어 생성하지 못한다.
  `convex/` 에 파일을 더하거나 지우면 바뀐 `api.d.ts` 를 함께 커밋한다. `npx convex dev` 뿐 아니라 `pnpm e2e` 도 이
  컴퓨터의 백엔드에 올리며 다시 만든다. 뒤처지면 CI 의 「브라우저 테스트」가 실패한다.
- **설치가 `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` 로 멈추면 pnpm 이 오래된 것이다.** 9.15.9 와 10.4.1 은
  `pnpm-workspace.yaml` 의 `overrides` 를 읽지 않아 실패하고, 10.34.10 은 된다. Vercel 은 새 프로젝트에
  10 을 쓴다.

### 8.3 데스크탑 환경 (Tauri)

브라우저 redirect를 그대로 쓸 수 없으므로 콜백을 앱으로 되돌릴 방법이 필요하다.

> **결정됨 (2026-08-14, ADR-0004): 임시 루프백 서버 (`http://127.0.0.1:<port>/callback`).**
> 커스텀 URL 스킴 딥링크는 채택하지 않는다 — Tauri 딥링크는 **macOS에서 런타임 등록이 불가능**하고
> 번들 + `/Applications` 설치를 요구해, macOS 우선 + 서명 생략인 현재 개발 흐름으로는 검증조차 안 된다.
> Google도 데스크탑에 루프백을 권장하며 커스텀 스킴은 "no longer supported"로 쓴다.
> 근거와 미확인 항목은 `docs/adr/0004-desktop-oauth-uses-loopback-callback.md` 및
> `docs/research/tauri-desktop-oauth-callback.md` 참고.

> **구현됨 (2026-12-13, #5, ADR-0009)**: 리스너는 `tauri-plugin-oauth` 대신 자체 구현
> (`src-tauri/src/oauth_loopback.rs`). 선택 근거는 ADR-0009.

흐름:

```
beginOAuthFlow → invoke("start_oauth_listener")
                 → Rust 가 127.0.0.1:0 에 바인드 (OS 가 포트 지정), 5분 기한
  → signIn("google", { redirectTo: "http://127.0.0.1:<port>/callback" })
      └ signIn 이 WebView 를 Google 로 옮기려 함 → navigation guard(Rust)가 거부
  → finish: 시스템 기본 브라우저로 인증 URL 열기 (plugin-opener)
  → 사용자가 브라우저에서 로그인
  → Convex 가 redirect 화이트리스트(convex/authRedirect.ts)를 통과시켜
    http://127.0.0.1:<port>/callback?code=... 로 302
  → Rust 가 code 수신 → 브라우저에 완료 페이지 → 소켓 닫음
    → "oauth-loopback" 이벤트로 프론트에 전달 → 앱 창을 앞으로
  → signIn(undefined, { code }) → 토큰이 Convex 클라이언트에 세팅
```

**반드시 지킬 것 세 가지** (상세는 ADR-0004):

- **WebView 안에서 Google 로그인 화면을 열지 않는다.** WKWebView는 Google이 `disallowed_useragent`로
  거부하며, RFC 8252 §8.12도 embedded user-agent를 금지한다. 반드시 시스템 브라우저를 연다.
- **`callbacks.redirect`를 재정의한다.** Convex Auth 기본 구현은 `SITE_URL` 접두사 매칭이라 임의 포트를
  거부한다. open redirect 표면이므로 화이트리스트로만 쓴다.
- **CSP에 `http:`를 열지 않는다.** 루프백 소켓은 Rust가 소유하고 결과는 이벤트로 오므로 WebView는
  `http://127.0.0.1`로 통신하지 않는다.

**#4 를 구현하며 추가로 드러난 것 두 가지** (상세는 ADR-0007):

- **`signIn` 이 스스로 현재 창을 옮긴다.** `navigator.product !== "ReactNative"` 이면
  `window.location.href` 를 직접 바꾼다(@convex-dev/auth 0.0.95 확인). Tauri WebView 가 여기
  걸리면 `finish` 가 불리기도 전에 WKWebView 안에서 Google 화면이 열린다.
  **어댑터를 채우는 것만으로는 부족하고, 이 분기를 먼저 무력화해야 한다.**
  → #5 는 `src-tauri/src/navigation_guard.rs` 로 메인 WebView 의 외부 `http(s)` 이동을 거부한다.
- **되돌아온 코드를 상환할 때는 provider 를 넘기지 않는다.** 서버 구현이 `provider === null`
  일 때만 `params.code` 를 상환하고, provider 를 주면 새 흐름을 시작한다.

---

## 9. 오프라인 전략

Convex 의 기본 오프라인은 메모리에만 있어 앱을 끄면 사라진다. 공식 오프라인 엔진(`curvilinear`)은 2026-09-24 아카이브됐다(ADR-0014). 그래서 읽은 것과 보낼 것을 기기에 직접 남긴다(ADR-0026).

### 9.1 읽는 길과 보내는 길

```
읽기:  useQuery → 서버의 답, 없으면 기기에 남긴 답 → 못 보낸 편집을 얹음(overlay.ts) → 화면
쓰기:  화면 → outbox 에 담음 → 기기에 바로 적음 → 연결되면 만든 순서로 하나씩, 키를 붙여 보냄
                                                  서버는 키와 결과를 편집과 함께 적고, 같은 키는 다시 적용하지 않음
```

| 무엇 | 어디에 | 상한 |
|---|---|---|
| 못 보낸 편집 (`src/lib/drafts/`) | 데스크탑: 앱 데이터 디렉터리의 파일. 웹: IndexedDB `zk-note` (ADR-0015). 떠나는 순간 못 적은 것은 `localStorage` | 지우지 않는다. 쿼리 결과의 50MB 에 함께 센다 |
| 올리지 못한 첨부 파일 (`DraftStorage.files`) | 데스크탑: 같은 디렉터리의 `.bin` 파일. 웹: IndexedDB `zk-note-uploads` | 하나 20MB. 지우지 않는다. 첨부의 500MB 에 함께 센다 |
| 쿼리 결과 (`src/lib/device-cache.ts`) | IndexedDB `zk-note-cache` | 50MB, 오래 안 본 것부터 지운다 |
| 태스크 목록의 바탕 (`src/lib/synced-tasks.ts`) | IndexedDB `zk-note-tasks` (ADR-0059) | 열린 태스크 전부와 닫힌 것 상태마다 260개. 로그아웃하면 지운다 |
| 본 이미지, 연 파일, 여기서 올린 파일 (`src/lib/attachment-files.ts`) | IndexedDB `zk-note-files` | 500MB |
| 쓰다 만 말 (`src/lib/chat-place.ts`) | `localStorage`, 대화마다 하나 (ADR-0027) | 하나 20,000자. 보내거나 로그아웃하면 지운다 |
| 눌러야 남는 칸에 쓰다 만 글 (`src/lib/unsent-text.ts`) | `localStorage`, 칸마다 하나 (ADR-0026) | 보내거나 로그아웃하면 지운다 |
| 위 두 줄의 사본 (`src/lib/text-backup.ts`) | IndexedDB `zk-note-texts` (ADR-0026) | 비운 것은 빈 글로 하루 남긴다. 로그아웃하면 글을 모두 지운다 |
| 빠른 캡처로 적고 아직 넣지 않은 글 (ADR-0045) | 데스크탑: 앱 데이터 디렉터리의 `captures/<사용자>/<id>.json`, 쓰다 만 글과 단축키는 `capture.json` | 노트나 태스크에 넣거나, 로그아웃할 때 버리면 지운다 |
| 다른 앱에서 공유했고 적기에 아직 없는 글 (`src/lib/shared.ts`) | Cache Storage `zk-note-shared` (ADR-0056) | 적기로 옮겨 디스크에 적히면 지운다 |
| 적기에서 저장했고 아직 넣지 않은 글 (`src/lib/kept-captures.ts`) | IndexedDB `zk-note-captures`, 하나씩 (ADR-0056) | 노트나 태스크에 넣거나, 로그아웃할 때 버리면 지운다 |
| 안드로이드의 작은 창에서 저장했고 아직 넣지 않은 글 (ADR-0057) | 앱의 파일. 웹은 받은 글의 id 만 IndexedDB `zk-note-android-captures` 에 둔다 | 앱은 웹이 받았다고 답하거나, 로그아웃할 때 버리면 지운다. id 는 지우지 않는다 |
| 로그인 값 (라이브러리, `src/lib/auth-tokens.ts`) | `localStorage` (ADR-0007) | 로그아웃하거나 세션이 끝나면 지운다 |
| 위 줄의 사본 (`src/lib/login-copy.ts`) | 웹: IndexedDB `zk-note-login` (ADR-0058) | 함께 지우고 번호만 남긴다 |
| 마감 알림을 켰는지와 시각 (`src/lib/due-reminder.ts`) | `localStorage` (ADR-0048) | 끄거나 로그아웃하면 지운다. 세션이 만료되기만 하면 남는다 |
| 웹 앱의 파일 | 서비스 워커 (ADR-0031) | |

- **메모리 캐시**: `~/lib/query-cache` 의 `useQuery` 가 화면을 떠난 뒤에도 구독을 5분(최대 200개) 남긴다. 캐시하지 않는 쿼리는 `useUncachedQuery` 로 읽고 이유를 억제 주석에 적는다. 로그아웃하면 모두 끊는다(ADR-0025).
- **outbox 에 담는 것**: 노트의 본문과 제목(`notes.applyBody`·`applyTitle`), 태스크의 제목·상태·기한·완료 조건(`taskEdits.apply`)과 상세(`applyDetail`), 새 노트·데일리 노트·태스크(`notes.applyCreate`, `dailyNotes.open`, `taskEdits.applyCreate`), 새 첨부(`attachments.applyCreate`), 폴더 이동(`notes.applyMove`, 화면에서는 없앴고 옛 앱이 남긴 편집만 보낸다. ADR-0038), 노트의 프로젝트(`noteProjects.apply`, ADR-0043), 휴지통과 복원(`notes.applyTrash`, `taskEdits.applyTrash`), 습관과 체크(`habits.create`·`change`·`setCheck`, ADR-0061). 연결돼 있을 때도 이 길로 간다.
- **기기 id**: 새로 만든 것은 서버가 id 를 줄 때까지 `local-<uuid>` 를 쓴다(`src/lib/drafts/names.ts`). 그 id 를 가리키는 편집은 만드는 편집 뒤에 진짜 id 로 바꾸어 보낸다. 쿼리는 두 id 를 모두 받고, 화면은 다시 그려지지 않는다.
- **첨부**: 파일은 다른 편집과 나란히 하나씩 올라가고, 그 첨부를 보이는 글만 기다린다. 그동안 화면은 기기의 파일을 보인다(`withUnsentFiles`).
- **담지 않는 것**: 20MB 를 넘는 첨부, 태그의 이름 바꾸기와 지우기, 템플릿 고치기, 프로젝트 관리, 태스크의 프로젝트·종류·상위·선행 작업·링크·반복·댓글. 연결 없이 켠 화면에서는 막고 이유를 보인다.

### 9.2 데스크탑과 웹의 차이

데스크탑은 못 보낸 편집을 파일에 두므로 WebKit 이 웹뷰 저장소를 비워도 남는다. 웹은 IndexedDB 뿐이라 브라우저가 공간이 모자랄 때 통째로 비울 수 있다. 못 보낸 채 끊기면 지우지 말라고 요청하지만 거절될 수 있다(ADR-0026).

### 9.3 충돌 해결

- 기본: Last-Write-Wins(`updatedAt` 비교).
- **노트 본문**은 덮어쓰지 않는다. 저장은 기준 버전을 싣고, 서버 버전과 다르면 쓰지 않으며 이 기기의 내용을 충돌 사본으로 남긴다 (ADR-0014). 자동 병합은 없다.
- **태스크 상세**도 덮어쓰지 않는다. `tasks.saveDetail` 이 기준 버전(`detailVersion`)을 보고, 다르면 「○○ 상세 (충돌 사본)」 노트를 만든다 (ADR-0026). 상세를 바꾸는 저장은 모두 버전을 올리므로 옛 앱이나 MCP 의 저장도 알아챈다. 다만 `tasks.update` 로 상세를 보내는 옛 앱과 MCP 는 기준을 보지 않고 쓴다.
- 노트 제목과 태스크의 제목·상태·기한은 먼저 저장된 것을 두고, 내 값으로 바꿀지 묻는다. 완료 조건은 항목별로 합친다 (ADR-0026).
- 태스크의 나머지 필드는 작아 LWW 를 허용한다.

---

## 10. 마크다운 직렬화 전략

> **대체됨 (ADR-0014, 2026-12-14)**: Convex 에는 ProseMirror JSON 을 저장한다. 아래는 마크다운이 원본이던 때의 설계다. 마크다운 직렬화는 이제 `.md` 내보내기(#13)에서 한 방향으로만 쓰고, id 주석은 쓰지 않는다.

**(옛) 핵심 원칙**: Convex에는 항상 표준 마크다운 문자열로 저장.

````
TipTap (ProseMirror JSON)
    ↕ tiptap-markdown 라이브러리
마크다운 문자열 (Convex 저장)

커스텀 노드 직렬화:
  TaskNode   → "- [ ] 제목 <!-- task:abc123 -->"
  WikiLink   → "[[노트이름]]"
  CodeBlock  → "```언어\n코드\n```"
  Math       → "$$ 수식 $$"
  Image      → "![alt](convex-storage-url)"
````

**Export 흐름** (`zk-note#2`, ADR-0024):

```
노트 본문 (JSON) → 태스크·노트 링크·첨부를 지금 값으로 채움 → 마크다운 → platform.saveFile()
```

### 10.1 노트 저장 source of truth — 갈림길 (PoC에서 선결)

노트 동시편집 LWW 유실(§9.3)을 막는 정공법은 Convex 공식 컴포넌트 **`prosemirror-sync`**다. 노트는 ProseMirror 문서 자체이므로, 통짜 문자열을 덮어쓰는 대신 **step 단위 OT + 스냅샷으로 병합**한다(production 유지보수, Apache-2.0, TipTap 확장으로 연결). 단 이를 쓰면 노트 본문이 `notes.content` 마크다운 문자열을 떠나 컴포넌트가 관리하는 스냅샷+steps가 된다 — 아래 둘 중 하나를 의식적으로 택해야 한다.

| | A. 마크다운 = source (현 설계) | B. `prosemirror-sync` = source |
|---|---|---|
| 저장 | `notes.content`에 표준 마크다운 | 컴포넌트 스냅샷+steps, 마크다운은 Export 시 파생 |
| 동시편집 | LWW 통짜 덮어쓰기(유실 위험) | step OT 병합(유실 없음), 향후 실시간 협업 기반 |
| 검색(§3) | `content` 직접 full-text | 스냅샷에서 텍스트 추출해 별도 검색 필드 유지 필요 |
| 단순성 | 높음(이식성·외부 .md 호환 직관적) | 낮음(컴포넌트 데이터 모델에 종속) |
| 제약 | — | 문서 1MB 미만, Yjs 불가, **오프라인 편집 미지원(예정)** |

> **다시 결정됨 (2026-12-14, ADR-0014): 노트 단위 ProseMirror JSON.** 공식 오프라인 엔진(`curvilinear`)이 2026-09-24 아카이브돼 아래 A 의 결정적 근거가 사라졌다. B 의 오프라인 미지원은 여전하다(prosemirror-sync 0.3.0).
>
> **결정됨 (2026-08-14, ADR-0003, 대체됨): A — 마크다운이 원본.** 프로토타입에서 커스텀 노드(TaskNode·WikiLink)를 품은 마크다운 왕복을 16개 케이스로 측정해 **내용 손실 0건**을 확인했다. B의 제약인 오프라인 편집 미지원이 Phase 2 로드맵과 충돌하는 것이 결정적이었다 — 이 선택은 "안전 vs 단순"이 아니라 **동시편집이냐 오프라인이냐**의 교환이었고, 개인용 앱에서 후자를 택했다. 남는 대가(LWW 유실 위험, 저장 시 재포맷)와 구현 시 반드시 지켜야 할 항목은 `docs/adr/0003-markdown-is-the-note-source-of-truth.md` 참고.

---

## 11. 주요 기술 결정 및 근거

| 결정                       | 선택                                               | 근거                                                                                                              |
| -------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **데스크탑 셸**            | **Tauri (vs Electron)**                            | 번들 사이즈 (~3MB → 앱 < 30MB vs Electron 150MB+), 메모리 가벼움, Rust 셸로 향후 OS 통합(터미널 등) 안전하게 확장 |
| **플랫폼 코드 공유**       | **단일 React 코드 + `lib/platform/` 추상화**       | 데스크탑/웹/모바일 ≥ 95% 코드 공유. UI는 플랫폼 무관, 분기는 한 곳에 격리                                         |
| **TanStack Start 모드**    | **SPA 모드 (Tauri) + selective SSR (웹 공유 페이지)** | Start 정식 SPA 모드(`spa.enabled` + prerender)로 Node 서버 없는 Tauri WebView에서 동작(공개 Tauri 2.0+Start 템플릿으로 검증). 웹도 지금은 같은 SPA 빌드를 정적으로 올린다(§8.2.3). 공개 노트 공유 페이지를 만들면 그 라우트만 SSR로 SEO 가능. 노트 공유 미계획 시 TanStack Router+Vite로 대체 가능(이주 비용 낮음) |
| 에디터 내부 포맷           | ProseMirror JSON (메모리·저장), Markdown 은 내보내기 전용 | 마크다운에 구조를 숨겨 싣는 장치(id 주석·스냅숏)를 없앤다 (ADR-0014)                                              |
| 태스크-노트 연결           | 노트에는 태스크 참조(id)만 저장                    | 제목·완료·상세는 태스크만 가진다. 스냅숏이 낡지 않는다 (ADR-0014)                                                 |
| 실시간 동기화              | Convex WebSocket                                   | 별도 구현 없이 실시간 반영                                                                                        |
| 파일 스토리지              | Convex File Storage                                | 백엔드 단일화, 모든 플랫폼 공통                                                                                   |
| 스타일링                   | Tailwind CSS + CSS 변수                            | 다크모드 테마 전환 용이                                                                                           |
| 상태 관리                  | Convex 쿼리를 `~/lib/query-cache` 의 `useQuery` 로 읽음 (기본 캐시, 별도 상태 라이브러리 불필요) | Convex가 서버 상태 관리 대체                                                                                      |
| **데스크탑 자동 업데이트** | **Tauri Updater**                                  | 별도 인프라 없이 정적 manifest로 업데이트 채널 운영 가능                                                          |

---

## 12. 미결 설계 이슈

1. ~~**태스크 마크다운 직렬화**: `<!-- task:id -->` HTML 주석 방식이 모든 마크다운 뷰어에서 안전하게 무시되는지 검증 필요~~ → **해소됨 (2026-12-14, ADR-0014)**: 저장 형식이 JSON 이 됐고 내보내기는 id 주석을 쓰지 않는다
2. ~~**양방향 링크 resolve**: `[[노트이름]]` → noteId 변환 시점 (저장 시 vs 렌더 시)~~ → **해결됨 (2026-12-13, ADR-0011)**: 이름으로 resolve 하지 않는다. 링크는 `[[` 목록에서 고를 때 id 를 얻어 `[[이름]]<!-- note:id -->` 로 저장되고, 이름은 렌더 시 대상의 현재 제목을 따라 저장 때 마크다운에도 반영된다. id 없는 `[[이름]]` 은 제목이 정확히 같은 노트가 하나뿐일 때만 따라가고, 누를 때 id 를 붙인다
3. ~~**Daily Note 템플릿**: 사용자 정의 템플릿 저장 위치 (users.settings vs 별도 템플릿 테이블)~~ → **해결됨 (2026-12-25, ADR-0046)**: 별도 테이블 `noteTemplates`
4. ~~**태스크 상세(detail) 에디터**: 별도 TipTap 인스턴스 vs 간단한 textarea~~ → **해결됨 (2026-12-13, ADR-0013)**: 노트와 같은 확장 세트의 별도 TipTap 인스턴스. 상세는 노트의 서식과 하위 체크박스(별도 태스크, `<!-- task:id -->`)를 담는 마크다운이라(ADR-0012) textarea 로는 원문과 id 주석이 노출된다. 접힘은 태스크의 값(`tasks.detailFolded`)이다
5. **영구 오프라인(Phase 2)**: 직접 IndexedDB 캐시를 만들기보다 Convex 공식 sync 엔진(`curvilinear`) alpha 졸업 시점에 맞춰 채택. MVP는 미동기 버퍼 로컬 보존으로 한정(§9) — **전제가 무너짐 (2026-12-14)**: `curvilinear` 는 2026-09-24 아카이브됐고 Convex 는 공식 오프라인 sync 계획이 없다고 밝혔다(ADR-0014 출처 2·3). 미동기 버퍼(#31)가 오프라인의 전부다
6. ~~**Tauri OAuth 콜백 패턴**~~ → **해결됨 (2026-08-14, ADR-0004)**: 임시 루프백 서버(`http://127.0.0.1:<port>`). Tauri 딥링크가 macOS 런타임 등록 불가라 현 개발 흐름으로 검증 불가능한 것이 결정적. Google·RFC 8252도 데스크탑에 루프백을 권장. 구현체는 자체 구현으로 확정 (2026-12-13, ADR-0009)
7. ~~**Convex × Tauri WebView 연결성**~~ → **해결됨 (2026-08-14, ADR-0001)**: 빌드된 앱의 `tauri://localhost` origin + 현행 CSP에서 WebSocket이 0.7초 만에 연결되고 약 4분간 재연결 0회로 유지됨. Convex는 WS 핸드셰이크에서 Origin을 검사하지 않음. **CSP 수정 불필요.** 측정 방법과 함정은 `docs/adr/0001-convex-websocket-over-tauri-webview.md` 참고
11. ~~**노트 source of truth (A 마크다운 vs B `prosemirror-sync`)**~~ → **해결됨 (2026-08-14, ADR-0003)**: A 채택. 왕복 손실 0건 실측, B의 오프라인 미지원 제약이 로드맵과 충돌. 스키마·검색·Export는 현 설계 유지
8. ~~**Tauri 자동 업데이트 호스팅**~~ → **해결됨 (2026-08-15, ADR-0006)**: **GitHub Releases**. 아티팩트와 manifest 가 같은 릴리스에 함께 올라가 둘이 어긋날 여지가 구조적으로 없는 것이 결정적. 엔드포인트는 버전 무관 고정 URL `releases/latest/download/latest.json`, 릴리스는 `main` 의 CI 가 통과하면 GitHub Actions 가 만든다(2026-12-25. 그 전에는 `v*` 태그 push). Convex Storage 는 채널을 앱 백엔드에 묶어 "독립 인프라" 전제가 깨져 기각
9. **데스크탑 코드 서명**: macOS 공증 / Windows 코드 서명 적용 시점 (개인 사용 단계에서는 생략) — **자가 업데이트만 놓고 보면 공증 없이 동작함이 실측됐다 (2026-08-15, ADR-0006).** updater 가 Rust 파일 I/O 로 번들을 써 quarantine 이 붙지 않아 Gatekeeper 를 구조적으로 지나간다. **다만 브라우저로 받는 첫 설치는 막힌다** — quarantine 이 붙은 미공증 앱은 실행되지 않고 macOS 가 휴지통으로 옮기며, ad-hoc 재서명으로도 풀리지 않는다. 현재는 터미널 설치(`tar` 추출)로 우회 중이며, 이 우회를 그만두고 싶어지는 시점이 곧 공증 도입 시점이다
10. **모바일 PWA 한계** → **잠정 결론 (2026-12-22, `zk-note#6`)**: PWA 를 유지하고 Tauri 모바일은 만들지 않는다. 시뮬레이터와 에뮬레이터에서 설치와 가짜 로그인 서버와의 왕복이 됐다. 설치와 오프라인 실행은 만들었다(2026-12-24, ADR-0031). 찾은 문제는 대부분 Tauri 로 옮겨도 남을 것으로 본다. PWA 로는 iOS 공유 받기, 위젯, 예약 알림이 안 된다. 실제 로그인 완료를 포함한 iPad 와 Galaxy Fold 실기기 확인이 끝나면 확정한다. 확인 목록과 추천을 뒤집을 조건은 `docs/research/mobile-pwa-or-tauri.md`. 위젯이 필요해진 안드로이드는 웹 앱을 감싸는 TWA 로 만든다(2026-12-27, ADR-0057, `docs/research/android-twa.md`)
12. ~~**인증 방식 (A 커스텀 users 테이블 vs B `@convex-dev/auth`)**~~ → **해결됨 (2026-08-16, ADR-0007)**: **B 채택.** 브라우저가 들고 있는 Google ID 토큰은 한 시간짜리이고 갱신 수단이 없어 A 로는 세션이 유지되지 않으며, 제대로 고치는 방법이 곧 이 라이브러리를 손으로 짓는 것이었던 점이 결정적. `users.tokenIdentifier`·`by_token`·`upsertUser` 가 사라지고 신원 해석은 `convex/owner.ts` 하나에 남는다
13. **부트 게이트 공통화** → **닫힘 (2026-08-16, ADR-0008)**: ADR-0005 가 예고한 셋째 게이트(인증)가 실물이 됐고, 셋을 나란히 본 결론은 **합치지 않는다**. 판단 기준이 개수에서 모양으로 바뀌었다 — 넷째가 생기는 것 자체는 신호가 아니다

---

## 13. 다음 단계

1. ~~**Tauri PoC**~~ — 핵심 위험은 해소됨:
   - ~~Convex React Client WebSocket이 Tauri WebView(`tauri://localhost`)에서 실시간 구독을 유지하는가~~ → **유지된다 (2026-08-14, ADR-0001).** CSP 수정 불필요
   - ~~Start SPA 모드 prerender 산출물이 Tauri에서 라우팅 정상 동작 확인~~ → 확인됨. 빌드된 앱에서 SPA 셸이 뜨고 클라이언트 라우팅으로 딥링크 라우트까지 도달함
   - ~~Google OAuth 데스크탑 콜백 패턴 결정 (8.3)~~ → **루프백으로 확정 (2026-08-14, ADR-0004)**
   - **남음** — 인증 토큰이 붙은 뒤에도 WS 동작이 같은지. 이번 측정은 미인증 상태로만 했다(ADR-0001 "뒤집어야 할 신호"). 코드 경로 확인과 사람이 할 측정 절차는 ADR-0009 "인증 이후 Convex 연결"
2. ~~**에디터 PoC**~~ — 완료 (2026-08-14, ADR-0003):
   - ~~노트 source of truth A/B 결정 (§10.1)~~ → **A 채택**
   - ~~`tiptap-markdown`이 커스텀 노드(TaskNode/WikiLink) 직렬화를 지원하는지, 마크다운 라운드트립 검증~~ → 16개 케이스 **내용 손실 0건**. 구현 시 지켜야 할 함정 4가지는 ADR-0003 참고
3. Phase 1 MVP 구현 시작
   - 권장 순서: Tauri 셸 셋업 → 플랫폼 추상화 → Convex 스키마 → 인증 → 에디터 기본 → Daily Note → 태스크 연동 → 자동 업데이트 채널
