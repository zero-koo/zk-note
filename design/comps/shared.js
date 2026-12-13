// 시안 공용 데이터와 조각 렌더러. 제품 코드와 무관한 정적 프로토타입이다.
// 데이터는 합성(synthetic)이며 실제 화면의 데이터 모양(폴더 트리, 데일리 노트,
// 체크박스 태스크와 상세, 노트 링크, 표, 코드블록, 태스크 목록)을 따른다.

// ── 테마/화면 파라미터 ─────────────────────────────────────────
const params = new URLSearchParams(location.search);
const theme = params.get("theme");
if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
const primary = params.get("primary");
if (primary) document.documentElement.dataset.primary = primary;
const screen = params.get("screen") === "tasks" ? "tasks" : "note";
document.documentElement.dataset.screen = screen;

// ── 아이콘 (Lucide, ISC) ──────────────────────────────────────
const ICONS = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  checks: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8M13 12h8M13 18h8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  panelRight: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>',
  panelLeft: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  text: '<path d="M15 12H3M17 18H3M21 6H3"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  table: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M12 3v18"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  sigma: '<path d="M18 7V4H6l6 8-6 8h12v-3"/>',
  square: '<rect x="3" y="3" width="18" height="18" rx="2"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  filter: '<path d="M22 3H2l8 9.5V19l4 2v-8.5z"/>',
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
  arrowUpRight: '<path d="M7 17 17 7M7 7h10v10"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
};
export function icon(name, cls = "ico") {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

// ── 데이터 ─────────────────────────────────────────────────
export const TODAY = { iso: "2026-12-14", label: "12월 14일 월요일", short: "12.14 월" };

export const DAILY = [
  { iso: "2026-12-14", label: "12월 14일 월", today: true, tasks: [1, 4] },
  { iso: "2026-12-13", label: "12월 13일 일", tasks: [0, 0] },
  { iso: "2026-12-12", label: "12월 12일 토", tasks: [2, 3] },
  { iso: "2026-12-11", label: "12월 11일 금", tasks: [5, 5] },
  { iso: "2026-12-10", label: "12월 10일 목", tasks: [3, 4] },
];

export const TREE = [
  { kind: "folder", name: "zk-note 개발", open: true, children: [
    { kind: "note", name: "에디터 JSON 저장 전환" },
    { kind: "note", name: "Convex 스키마 메모" },
    { kind: "note", name: "Tauri 업데이터 배포" },
    { kind: "folder", name: "회의록", open: true, children: [
      { kind: "note", name: "주간 회의 12-08" },
      { kind: "note", name: "주간 회의 12-01" },
    ]},
  ]},
  { kind: "folder", name: "공부", open: true, children: [
    { kind: "note", name: "ProseMirror 스키마" },
    { kind: "note", name: "Rust 소유권 정리" },
  ]},
  { kind: "folder", name: "개인", open: false, children: [] , count: 6},
  { kind: "note", name: "아이디어 메모" },
  { kind: "note", name: "읽을 책" },
];

// 노트 목록 열(REQUIREMENTS §7 구성용)
export const NOTE_LIST = [
  { title: "12월 14일 월요일", daily: true, today: true, when: "지금", snippet: "에디터 JSON 저장 PR 리뷰 반영 · 주간 회의 안건 정리 · Tauri 업데이터 서명 키 교체", tasks: [1, 4] },
  { title: "에디터 JSON 저장 전환", when: "10:42", snippet: "content 문자열을 ProseMirror JSON 하나로 바꾼다. 백필은 1,284개 노트, 100개씩 페이지로…", folder: "zk-note 개발" },
  { title: "주간 회의 12-08", when: "12.08", snippet: "검색은 Phase 2 로 미룬다. 백링크 패널은 노트 링크 id 가 정착한 뒤에…", folder: "회의록", tasks: [2, 2] },
  { title: "12월 12일 토요일", daily: true, when: "12.12", snippet: "12월 회고 쓰기 · 운동 기록 정리 · 장보기", tasks: [2, 3] },
  { title: "ProseMirror 스키마", when: "12.11", snippet: "노드 스펙의 content 표현식, marks 는 노드 바깥의 서식이다. taskItem 은 attrs 로 taskId 를…", folder: "공부" },
  { title: "Tauri 업데이터 배포", when: "12.09", snippet: "서명 키는 GitHub Secrets 에만. latest.json 은 릴리스 에셋으로 올린다.", folder: "zk-note 개발", tasks: [0, 1] },
  { title: "Convex 스키마 메모", when: "12.04", snippet: "by_owner 인덱스를 모든 테이블에. 소유자 검사는 owner 모듈 하나로…", folder: "zk-note 개발" },
];

export const BACKLINKS = [
  { title: "주간 회의 12-08", snippet: "…다음 주까지 <b>12월 14일</b> 데일리에 정리한 안건으로 진행" },
  { title: "에디터 JSON 저장 전환", snippet: "백필 진행 상황은 <b>12월 14일</b> 메모 표에 기록" },
];
export const OUTLINE = [
  { level: 2, text: "오늘 할 일" },
  { level: 2, text: "메모" },
  { level: 3, text: "마이그레이션 단계" },
  { level: 3, text: "백필 함수" },
];

// 태스크: status todo | in_progress | done
export const TASKS = [
  { group: "지난 기한", items: [
    { title: "12월 회고 쓰기", status: "todo", due: "12.12 토", overdue: true, note: "12월 12일 토", daily: true },
  ]},
  { group: "오늘", items: [
    { title: "에디터 JSON 저장 PR 리뷰 반영", status: "in_progress", due: "오늘", note: "12월 14일 월", daily: true, detail: true, open: true },
    { title: "Tauri 업데이터 서명 키 교체", status: "todo", due: "오늘", note: "12월 14일 월", daily: true, detail: true },
    { title: "읽을 책 목록에서 다음 책 고르기", status: "todo", due: "오늘", note: "12월 14일 월", daily: true },
    { title: "주간 회의 안건 정리", status: "done", due: "오늘", note: "12월 14일 월", daily: true },
  ]},
  { group: "이번 주", items: [
    { title: "백링크 패널 설계 초안", status: "todo", due: "12.16 수", note: "주간 회의 12-08", detail: true },
    { title: "검색 인덱스 비용 확인", status: "todo", due: "12.18 금", note: "주간 회의 12-08" },
  ]},
  { group: "날짜 없음", items: [
    { title: "D2Coding 폰트 라이선스 확인", status: "todo", note: null },
    { title: "운동 기록 템플릿 만들기", status: "todo", note: "운동 기록" },
  ]},
];

// ── 조각 렌더러 ─────────────────────────────────────────────
export function checkbox(status, size = "") {
  const label = status === "done" ? "완료" : status === "in_progress" ? "진행 중" : "할 일";
  return `<span class="cb ${size}" data-status="${status}" role="checkbox" aria-checked="${status === "done" ? "true" : status === "in_progress" ? "mixed" : "false"}" aria-label="${label}">${
    status === "done" ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ""
  }</span>`;
}

export function renderTree(nodes, active = null, depth = 0) {
  return `<ul class="tree" role="${depth ? "group" : "tree"}">${nodes.map((n) => {
    if (n.kind === "folder") {
      return `<li role="treeitem" aria-expanded="${n.open}"><div class="row folder" style="--d:${depth}">${icon(n.open ? "chevronDown" : "chevronRight", "ico chev")}<span class="name">${n.name}</span>${n.count ? `<span class="count">${n.count}</span>` : ""}</div>${n.open ? renderTree(n.children, active, depth + 1) : ""}</li>`;
    }
    return `<li role="treeitem"><div class="row note${n.name === active ? " active" : ""}" style="--d:${depth}">${icon("file", "ico")}<span class="name">${n.name}</span></div></li>`;
  }).join("")}</ul>`;
}

export function renderDaily(limit = 5) {
  return `<ul class="daily">${DAILY.slice(0, limit).map((d) => `<li><a class="row${d.today ? " active today" : ""}" href="#">${icon("calendar", "ico")}<span class="name">${d.label}</span>${d.tasks[1] ? `<span class="tcount" title="태스크 ${d.tasks[0]}/${d.tasks[1]} 완료">${d.tasks[0]}/${d.tasks[1]}</span>` : ""}</a></li>`).join("")}</ul>`;
}

const wl = (t, state = "linked") => `<a class="wiki-link" data-link-state="${state}" href="#">${t}</a>`;

export function renderNoteBody({ slash = true } = {}) {
  return `
<h2 id="h-today">오늘 할 일</h2>
<ul class="tasklist">
  <li class="task" data-status="in_progress" data-open>
    <button class="fold" aria-label="상세 접기">${icon("chevronDown", "ico")}</button>${checkbox("in_progress")}
    <div class="tbody"><p class="ttitle">에디터 JSON 저장 PR 리뷰 반영 <span class="due">오늘</span></p>
      <div class="detail">
        <p>CodeRabbit 코멘트 3개 남음. <code>serialize()</code> 에서 빈 문단이 사라지는 문제부터.</p>
        <ul class="tasklist sub">
          <li class="task" data-status="done">${checkbox("done", "sm")}<div class="tbody"><p class="ttitle">충돌 사본 제목 규칙 맞추기</p></div></li>
          <li class="task" data-status="todo">${checkbox("todo", "sm")}<div class="tbody"><p class="ttitle">빈 문단 왕복 테스트 추가</p></div></li>
        </ul>
      </div>
    </div>
  </li>
  <li class="task" data-status="done">
    <button class="fold empty" aria-label="상세 펼치기">${icon("chevronRight", "ico")}</button>${checkbox("done")}
    <div class="tbody"><p class="ttitle">주간 회의 안건 정리 → ${wl("주간 회의 12-08")}</p></div>
  </li>
  <li class="task" data-status="todo">
    <button class="fold has" aria-label="상세 펼치기">${icon("chevronRight", "ico")}</button>${checkbox("todo")}
    <div class="tbody"><p class="ttitle">Tauri 업데이터 서명 키 교체 <span class="due">오늘</span> <span class="hasdetail" title="상세 있음">${icon("text", "ico")}</span></p></div>
  </li>
  <li class="task" data-status="todo">
    <button class="fold empty" aria-label="상세 펼치기">${icon("chevronRight", "ico")}</button>${checkbox("todo")}
    <div class="tbody"><p class="ttitle">${wl("읽을 책")} 목록에서 다음 책 고르기</p></div>
  </li>
</ul>
${slash ? `<div class="slash-wrap"><p class="caret-line"><span class="slash-typed">/</span><span class="caret"></span></p>
<div class="slash" role="listbox" aria-label="블록 삽입">
  <div class="slash-h">블록 삽입</div>
  <div class="opt sel" role="option" aria-selected="true">${icon("square", "ico")}<span>태스크</span><kbd>[ ]</kbd></div>
  <div class="opt" role="option">${icon("calendar", "ico")}<span>데일리 노트 링크</span><kbd>@</kbd></div>
  <div class="opt" role="option">${icon("link", "ico")}<span>노트 링크</span><kbd>[[</kbd></div>
  <div class="opt" role="option">${icon("code", "ico")}<span>코드블록</span><kbd>\`\`\`</kbd></div>
  <div class="opt" role="option">${icon("table", "ico")}<span>표</span></div>
  <div class="opt" role="option">${icon("sigma", "ico")}<span>수식</span><kbd>$$</kbd></div>
</div></div>` : ""}

<h2 id="h-memo">메모</h2>
<p>스키마 변경은 ${wl("ProseMirror 스키마")} 에 정리한 노드 스펙을 그대로 따른다. 검색은 아직 설계 전이라 ${wl("검색 설계", "unlinked")} 노트를 따로 만들 것.</p>
<h3 id="h-steps">마이그레이션 단계</h3>
<table>
  <thead><tr><th>단계</th><th>대상</th><th class="num">진행</th><th>상태</th></tr></thead>
  <tbody>
    <tr><td>1. body 필드 추가</td><td><code>notes</code></td><td class="num">—</td><td><span class="pill ok">완료</span></td></tr>
    <tr><td>2. 백필</td><td>노트 1,284개</td><td class="num">812 / 1,284</td><td><span class="pill run">진행 중</span></td></tr>
    <tr><td>3. content 필드 제거</td><td><code>notes</code></td><td class="num">—</td><td><span class="pill wait">대기</span></td></tr>
  </tbody>
</table>
<h3 id="h-fn">백필 함수</h3>
<pre class="codeblock"><span class="lang">ts</span><code><span class="k">export const</span> <span class="f">backfillBody</span> = internalMutation({
  args: { cursor: v.<span class="f">optional</span>(v.<span class="f">string</span>()) },
  handler: <span class="k">async</span> (ctx, { cursor }) => {
    <span class="k">const</span> page = <span class="k">await</span> ctx.db.<span class="f">query</span>(<span class="s">"notes"</span>)
      .<span class="f">paginate</span>({ cursor, numItems: <span class="n">100</span> });
    <span class="c">// content(markdown) → body(JSON), 이미 옮긴 노트는 건너뛴다</span>
  },
});</code></pre>
`;
}

export function renderTaskRows({ withNote = true } = {}) {
  return TASKS.map((g) => `
<section class="tgroup${g.group === "지난 기한" ? " overdue" : ""}">
  <h3 class="tgroup-h"><span>${g.group}</span><span class="cnt">${g.items.length}</span></h3>
  <ul class="trows">${g.items.map((t) => `
    <li class="trow" data-status="${t.status}"${t.open ? " data-open" : ""}>
      <div class="tline">
        <button class="fold${t.detail ? " has" : " empty"}" aria-label="상세">${icon(t.open ? "chevronDown" : "chevronRight", "ico")}</button>
        ${checkbox(t.status)}
        <span class="ttl">${t.title}</span>
        ${withNote ? (t.note ? `<a class="src${t.daily ? " daily" : ""}" href="#">${icon(t.daily ? "calendar" : "file", "ico")}${t.note}</a>` : `<span class="src none">노트 없음</span>`) : ""}
        ${t.due ? `<span class="due${t.overdue ? " late" : ""}${t.due === "오늘" ? " today" : ""}">${t.due}</span>` : `<span class="due none"></span>`}
      </div>
      ${t.open ? `<div class="detail"><p>CodeRabbit 코멘트 3개 남음. <code>serialize()</code> 에서 빈 문단이 사라지는 문제부터.</p><ul class="tasklist sub"><li class="task" data-status="done">${checkbox("done", "sm")}<div class="tbody"><p class="ttitle">충돌 사본 제목 규칙 맞추기</p></div></li><li class="task" data-status="todo">${checkbox("todo", "sm")}<div class="tbody"><p class="ttitle">빈 문단 왕복 테스트 추가</p></div></li></ul></div>` : ""}
    </li>`).join("")}
  </ul>
</section>`).join("") + `
<section class="tgroup done-group"><h3 class="tgroup-h">${icon("chevronRight", "ico")}<span>완료</span><span class="cnt">12</span></h3></section>`;
}

export function fill(map) {
  for (const [slot, html] of Object.entries(map)) {
    document.querySelectorAll(`[data-slot="${slot}"]`).forEach((el) => (el.innerHTML = html));
  }
  document.querySelectorAll("[data-icon]").forEach((el) => {
    el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
  });
  scrollToParam();
}

// ?at=<heading id> — 스크린샷용: 본문을 그 제목까지 내린다
export function scrollToParam() {
  const at = params.get("at");
  if (!at) return;
  document.querySelector(".slash-wrap")?.remove();
  document.getElementById(at)?.scrollIntoView({ block: "start" });
}
