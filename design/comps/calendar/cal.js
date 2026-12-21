// 캘린더 개선 시안 (2026-12-21). 제품 코드와 무관한 정적 프로토타입이며 데이터는 합성이다.
// ?v=now | a | b | c   (now = 지금 화면을 코드대로 옮긴 것)
// ?theme=light | dark   ?d=YYYY-MM-DD (선택한 날, 기본 오늘)   ?sheet=0 (A 모바일 시트 닫기)
import { icon, renderTree, TREE, fill } from "../shared.js";

const params = new URLSearchParams(location.search);
const V = ["now", "a", "b", "c"].includes(params.get("v")) ? params.get("v") : "a";
document.documentElement.dataset.screen = "calendar";
document.documentElement.dataset.v = V;

// ── 날짜 ─────────────────────────────────────────────────────
const TODAY = "2026-12-21";
const SELECTED = params.get("d") ?? TODAY;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const monthOf = (s) => s.slice(0, 7);
const dayNum = (s) => Number(s.slice(8));
const wd = (s) => WEEKDAYS[parse(s).getDay()];
const longLabel = (s) => `${Number(s.slice(5, 7))}월 ${dayNum(s)}일 ${wd(s)}요일`;
const shortLabel = (s) => `${Number(s.slice(5, 7))}월 ${dayNum(s)}일 ${wd(s)}`;
function monthGrid(s) {
  const first = parse(`${monthOf(s)}-01`);
  const start = addDays(iso(first), -first.getDay());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
const weekOf = (s) => { const start = addDays(s, -parse(s).getDay()); return Array.from({ length: 7 }, (_, i) => addDays(start, i)); };

// ── 데이터 ─────────────────────────────────────────────────────
const NOTES = new Set([
  "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09",
  "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21",
]);
const T = (due, status, title, extra = {}) => ({ due, status, title, ...extra });
const TASKS = [
  T("2026-12-01", "done", "Convex 스키마 메모 정리", { src: "Convex 스키마 메모" }),
  T("2026-12-03", "done", "노트 링크 선택기 PR 머지", { num: 52, src: "12월 3일 목", daily: true }),
  T("2026-12-03", "done", "주간 회의 안건 공유", { src: "주간 회의 12-01" }),
  T("2026-12-08", "done", "주간 회의 정리", { src: "주간 회의 12-08" }),
  T("2026-12-08", "canceled", "코드사인 인증서 갱신 문의", { src: "Tauri 업데이터 배포" }),
  T("2026-12-10", "done", "체크박스 상태 메뉴 PR", { num: 59, src: "12월 10일 목", daily: true }),
  T("2026-12-10", "done", "ProseMirror 스키마 읽기", { src: "ProseMirror 스키마" }),
  T("2026-12-10", "done", "태스크 목록 기한 묶음 확인", { num: 59 }),
  T("2026-12-11", "done", "Rust 소유권 2장 정리", { src: "Rust 소유권 정리" }),
  T("2026-12-14", "done", "에디터 JSON 저장 PR 리뷰 반영", { num: 64, src: "12월 14일 월", daily: true }),
  T("2026-12-14", "done", "충돌 사본 제목 규칙 맞추기", { src: "12월 14일 월", daily: true }),
  T("2026-12-15", "todo", "빈 문단 왕복 테스트 추가", { num: 65, src: "에디터 JSON 저장 전환" }),
  T("2026-12-15", "done", "첨부 파일 붙여넣기 확인", { num: 66 }),
  T("2026-12-17", "in_review", "노트 화면 구독 유지 PR", { num: 74, src: "12월 17일 목", daily: true }),
  T("2026-12-18", "done", "본문 체크박스 진행 중 전환", { num: 73 }),
  T("2026-12-18", "done", "데스크탑 prod 배포 확인", { num: 67, src: "Tauri 업데이터 배포" }),
  T("2026-12-21", "in_progress", "캘린더 개선 시안 잡기", { num: 77, src: "12월 21일 월", daily: true }),
  T("2026-12-21", "in_review", "태스크 휴지통 PR 리뷰 반영", { num: 75, src: "12월 21일 월", daily: true }),
  T("2026-12-21", "todo", "업데이터 서명 키 교체", { src: "Tauri 업데이터 배포" }),
  T("2026-12-21", "todo", "주간 회의 안건 정리", { src: "12월 21일 월", daily: true }),
  T("2026-12-21", "done", "어제 메모 태스크로 옮기기", { src: "12월 21일 월", daily: true }),
  T("2026-12-22", "draft", "MCP 토큰 이름을 작성자로 보이기", { num: 72 }),
  T("2026-12-22", "todo", "Rust 소유권 3장 정리", { src: "Rust 소유권 정리" }),
  T("2026-12-23", "todo", "다음 책 고르기", { src: "읽을 책" }),
  T("2026-12-24", "todo", "연말 회고 초안", { src: "아이디어 메모" }),
  T("2026-12-26", "draft", "노트 내보내기 조사", { num: 78 }),
  T("2026-12-28", "todo", "주간 회의 12-28 안건", { src: "회의록" }),
  T("2026-12-28", "todo", "Tauri 업데이터 배포", { num: 68, src: "Tauri 업데이터 배포" }),
  T("2026-12-28", "todo", "업데이터 릴리스 노트", { num: 69 }),
  T("2026-12-28", "draft", "자동 업데이트 롤백 경로", { num: 70 }),
  T("2026-12-31", "todo", "연말 회고 쓰기", { src: "아이디어 메모" }),
  T("2027-01-04", "todo", "새해 목표 정리", { src: "아이디어 메모" }),
];
const NO_DUE = [
  T(null, "in_progress", "검색 팔레트 노트 미리보기", { num: 61 }),
  T(null, "in_review", "다크 모드 코드블록 대비", { num: 63 }),
];
const NOTE_PREVIEW = {
  "2026-12-21": "캘린더 개선 시안 — 모바일에서 날짜를 눌렀을 때 그날 태스크가 안 보이는 문제부터. #75 리뷰 코멘트 2개 남음.",
  "2026-12-17": "구독 유지 PR 올림. gcTime 30초로 시작해서 체감 보고 조정.",
};
const ORDER = { in_review: 0, in_progress: 1, todo: 2, draft: 3, done: 4, canceled: 5 };
const LABEL = { draft: "초안", todo: "할 일", in_progress: "진행 중", in_review: "리뷰 중", done: "완료", canceled: "안 하기로 함" };
const isOpen = (t) => t.status !== "done" && t.status !== "canceled";
const tasksOn = (d) => TASKS.filter((t) => t.due === d).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
const summary = (d) => { const ts = tasksOn(d); return { total: ts.length, left: ts.filter(isOpen).length, note: NOTES.has(d), tasks: ts }; };
const overdue = (d) => d < TODAY && summary(d).left > 0;
const OVERDUE = TASKS.filter((t) => t.due < TODAY && isOpen(t));

// ── 조각 ─────────────────────────────────────────────────────
const MARK = {
  done: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  canceled: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};
const box = (status, size = "") => `<span class="cb ${size}" data-status="${status}" role="checkbox" aria-label="${LABEL[status]}">${MARK[status] ?? ""}</span>`;
const noteMark = () => `<span class="nmark" title="데일리 노트 있음">${icon("file", "ico")}</span>`;

function taskRow(t, { date = false, compact = false } = {}) {
  const sameDay = t.daily && t.src === shortLabel(t.due);
  const src = sameDay && !date ? "<span></span>" : t.src ? `<span class="src">${icon(t.daily ? "calendar" : "file", "ico")}${t.src}</span>` : `<span class="src none">노트 없음</span>`;
  const dueTxt = date && t.due ? `<span class="due${t.due < TODAY && isOpen(t) ? " late" : ""}">${Number(t.due.slice(5, 7))}.${dayNum(t.due)} ${wd(t.due)}</span>` : "";
  return `<li class="drow" data-status="${t.status}">${box(t.status)}<span class="ttl">${t.num ? `<span class="num">#${t.num}</span>` : ""}<span class="tt">${t.title}</span></span>${compact ? "" : src}${dueTxt}</li>`;
}
const newRow = (d) => `<div class="newrow">${icon("plus", "ico")}<span>새 태스크 · ${Number(d.slice(5, 7))}월 ${dayNum(d)}일 기한</span></div>`;
function monthHeader(s, { small = false } = {}) {
  const [y, m] = s.split("-").map(Number);
  return `<header class="mhead${small ? " small" : ""}"><h1>${y}년 ${m}월</h1><button class="btn">오늘</button><button class="iconbtn flip" data-icon="chevronRight" aria-label="이전 달"></button><button class="iconbtn" data-icon="chevronRight" aria-label="다음 달"></button></header>`;
}
const weekdayRow = () => `<div class="wdays">${WEEKDAYS.map((w) => `<span>${w}</span>`).join("")}</div>`;
const cellClass = (d) => ["cell", monthOf(d) !== monthOf(SELECTED) && "out", d === TODAY && "today", d === SELECTED && "sel", overdue(d) && "late"].filter(Boolean).join(" ");
const dateNum = (d) => `<span class="dn">${dayNum(d)}</span>`;

// ── 지금 (CalendarMonth + CalendarPanel 그대로) ─────────────────────
function nowMain() {
  const cells = monthGrid(SELECTED).map((d) => {
    const s = summary(d);
    return `<div class="${cellClass(d)}"><span class="dline">${dateNum(d)}${s.note ? '<span class="dot"></span>' : ""}</span>${s.total ? `<span class="cnt"><span class="desk-txt">남음 </span>${s.left}/${s.total}</span>` : ""}</div>`;
  }).join("");
  return `<div class="cal-inner">${monthHeader(SELECTED)}<div class="grid now">${weekdayRow()}<div class="days">${cells}</div></div><p class="hint desk-only">날짜를 누르면 그날의 데일리 노트가 열립니다. 화살표로 날짜를, PageUp·PageDown 으로 달을 옮깁니다.</p></div>`;
}
function nowPanel() {
  const s = summary(SELECTED);
  return `<section class="pday"><h2 class="ptitle2">${longLabel(SELECTED)}</h2><a class="prow">${icon("calendar", "ico")}<span>데일리 노트 열기</span></a></section>
  <section><h3 class="ph">이날이 기한인 태스크 <span class="n">${s.left}/${s.total}</span></h3><ul class="plist">${s.tasks.map((t) => `<li class="pl" data-status="${t.status}">${box(t.status)}<span class="tt">${t.title}</span></li>`).join("")}</ul></section>`;
}

// ── A · 월간 그리드 다듬기 ─────────────────────────────────────────
function aMain() {
  const cells = monthGrid(SELECTED).map((d) => {
    const s = summary(d);
    const open = s.tasks.filter(isOpen);
    const closed = s.tasks.length - open.length;
    const footer = open.length > 3 || closed > 0;
    const shown = open.slice(0, footer ? 2 : 3);
    const more = open.length - shown.length;
    const foot = [more > 0 && `+${more}개 더`, closed > 0 && (open.length ? `닫힘 ${closed}` : `모두 닫음 ${closed}`)].filter(Boolean).join(" · ");
    return `<div class="${cellClass(d)}" role="gridcell" aria-selected="${d === SELECTED}">
      <span class="dline">${dateNum(d)}${s.note ? noteMark() : ""}</span>
      <ul class="ctasks">${shown.map((t) => `<li data-status="${t.status}">${box(t.status, "xs")}<span>${t.title}</span></li>`).join("")}</ul>
      ${foot ? `<span class="closed">${open.length ? "" : MARK.done}${foot}</span>` : ""}
      <span class="mmarks">${s.tasks.slice(0, 4).map((t) => box(t.status, "xxs")).join("")}</span>
    </div>`;
  }).join("");
  return `<div class="cal-inner">${monthHeader(SELECTED)}<div class="grid a">${weekdayRow()}<div class="days">${cells}</div></div></div>`;
}
function dayDetail(d, { panel = true } = {}) {
  const s = summary(d);
  const preview = NOTE_PREVIEW[d];
  return `<section class="pday">
      <div class="pday-h"><h2 class="ptitle2">${longLabel(d)}</h2>${d === TODAY ? '<span class="chip-today">오늘</span>' : ""}</div>
      <a class="notecard">${icon("calendar", "ico")}<span class="nc-body"><b>${s.note ? "데일리 노트" : "데일리 노트 만들기"}</b>${preview ? `<span class="nc-pre">${preview}</span>` : ""}</span>${icon("chevronRight", "ico chev")}</a>
    </section>
    <section><h3 class="ph">이날이 기한인 태스크 <span class="n">${s.left}/${s.total} 남음</span></h3>
      <ul class="plist">${s.tasks.map((t) => `<li class="pl" data-status="${t.status}">${box(t.status)}<span class="tt">${t.title}</span>${panel && t.num ? `<span class="pnum">#${t.num}</span>` : ""}</li>`).join("")}</ul>
      ${newRow(d)}
    </section>`;
}
const aPanel = () => dayDetail(SELECTED);
function aSheet() {
  if (params.get("sheet") === "0") return "";
  return `<div class="sheet mobile-only" role="dialog" aria-label="${longLabel(SELECTED)}"><span class="grab"></span>${dayDetail(SELECTED, { panel: false })}</div>`;
}

// ── B · 월간 띠 + 날짜 상세 ─────────────────────────────────────────
function bMain() {
  const cells = monthGrid(SELECTED).map((d) => {
    const s = summary(d);
    const marks = s.tasks.slice(0, 5).map((t) => box(t.status, "xxs")).join("");
    return `<div class="${cellClass(d)}" role="gridcell" aria-selected="${d === SELECTED}"><span class="dline">${dateNum(d)}${s.note ? noteMark() : ""}</span><span class="marks">${marks}${s.tasks.length > 5 ? `<span class="plus">+${s.tasks.length - 5}</span>` : ""}</span></div>`;
  }).join("");
  const s = summary(SELECTED);
  const groups = [
    ["남은 태스크", s.tasks.filter(isOpen)],
    ["닫힌 태스크", s.tasks.filter((t) => !isOpen(t))],
  ];
  return `<div class="cal-inner b">${monthHeader(SELECTED)}<div class="grid b">${weekdayRow()}<div class="days">${cells}</div></div>
    <section class="bday" aria-label="${longLabel(SELECTED)}">
      <header class="bday-h"><h2>${longLabel(SELECTED)}</h2>${SELECTED === TODAY ? '<span class="chip-today">오늘</span>' : ""}<button class="btn ghost">${icon("calendar", "ico")}데일리 노트 열기</button></header>
      ${NOTE_PREVIEW[SELECTED] ? `<p class="bpre">${NOTE_PREVIEW[SELECTED]}</p>` : ""}
      ${newRow(SELECTED)}
      ${groups.filter(([, ts]) => ts.length).map(([h, ts]) => `<div class="tgroup"><h3 class="ph">${h} <span class="n">${ts.length}</span></h3><ul class="rows">${ts.map((t) => taskRow(t)).join("")}</ul></div>`).join("")}
    </section></div>`;
}
function sideList(ts, { date = true } = {}) {
  return `<ul class="plist">${ts.map((t) => `<li class="pl" data-status="${t.status}">${box(t.status)}<span class="tt">${t.title}</span>${date && t.due ? `<span class="pdate${t.due < TODAY ? " late" : ""}">${Number(t.due.slice(5, 7))}.${dayNum(t.due)}</span>` : ""}</li>`).join("")}</ul>`;
}
function bPanel() {
  const week = weekOf(TODAY).filter((d) => d > TODAY);
  const upcoming = TASKS.filter((t) => week.includes(t.due) && isOpen(t));
  return `<section><h3 class="ph late">지난 기한 <span class="n">${OVERDUE.length}</span></h3>${sideList(OVERDUE)}</section>
    <section><h3 class="ph">이번 주 남은 기한 <span class="n">${upcoming.length}</span></h3>${sideList(upcoming)}</section>
    <section><h3 class="ph">기한 없이 진행 중 <span class="n">${NO_DUE.length}</span></h3>${sideList(NO_DUE, { date: false })}</section>`;
}

// ── C · 주간 띠 + 일정 목록 ────────────────────────────────────────
function cMain() {
  const week = weekOf(SELECTED);
  const strip = week.map((d) => {
    const s = summary(d);
    return `<div class="${cellClass(d)}" role="gridcell" aria-selected="${d === SELECTED}"><span class="wd">${wd(d)}</span>${dateNum(d)}<span class="marks">${s.tasks.slice(0, 5).map((t) => box(t.status, "xxs")).join("")}${s.tasks.length > 5 ? `<span class="plus">+${s.tasks.length - 5}</span>` : ""}</span>${s.note ? noteMark() : ""}</div>`;
  }).join("");
  const span = Array.from({ length: 14 }, (_, i) => addDays(week[0], i)).filter((d) => d >= TODAY);
  let html = "";
  if (OVERDUE.length) html += `<div class="aday late"><header class="aday-h"><h3>지난 기한</h3><span class="n">${OVERDUE.length}</span></header><ul class="rows">${OVERDUE.map((t) => taskRow(t, { date: true })).join("")}</ul></div>`;
  let empty = [];
  const flush = () => {
    if (!empty.length) return;
    const a = empty[0], b = empty[empty.length - 1];
    html += `<p class="aempty">${a === b ? shortLabel(a) : `${shortLabel(a)} – ${dayNum(b)}일 ${wd(b)}`} · 기한 없음</p>`;
    empty = [];
  };
  for (const d of span) {
    const s = summary(d);
    if (!s.total && d !== TODAY) { empty.push(d); continue; }
    flush();
    html += `<div class="aday${d === TODAY ? " is-today" : ""}"><header class="aday-h"><h3>${shortLabel(d)}</h3>${d === TODAY ? '<span class="chip-today">오늘</span>' : ""}<span class="n">${s.left}/${s.total} 남음</span><a class="nlink">${icon("calendar", "ico")}${s.note ? "데일리 노트" : "노트 만들기"}</a></header><ul class="rows">${s.tasks.map((t) => taskRow(t)).join("")}</ul>${d === TODAY ? newRow(d) : ""}</div>`;
  }
  flush();
  const [y, m] = SELECTED.split("-").map(Number);
  return `<div class="cal-inner c"><header class="mhead"><h1>${m}월 ${dayNum(week[0])}일 – ${dayNum(week[6])}일</h1><button class="btn mobile-only month-btn">${icon("calendar", "ico")}월</button><button class="btn">오늘</button><button class="iconbtn flip" data-icon="chevronRight" aria-label="이전 주"></button><button class="iconbtn" data-icon="chevronRight" aria-label="다음 주"></button></header>
    <div class="wstrip" role="grid" aria-label="${y}년 ${m}월 주간">${strip}</div>
    <div class="agenda">${html}</div></div>`;
}
function cPanel() {
  const week = weekOf(SELECTED);
  const cells = monthGrid(SELECTED).map((d) => {
    const s = summary(d);
    return `<span class="${cellClass(d)}${week.includes(d) ? " inweek" : ""}">${dayNum(d)}${s.left ? '<i class="pip"></i>' : ""}</span>`;
  }).join("");
  const [y, m] = SELECTED.split("-").map(Number);
  return `<section><div class="mini-h"><h3 class="ph">${y}년 ${m}월</h3><span class="acts"><button class="iconbtn sm flip" data-icon="chevronRight" aria-label="이전 달"></button><button class="iconbtn sm" data-icon="chevronRight" aria-label="다음 달"></button></span></div>
      <div class="mini">${WEEKDAYS.map((w) => `<span class="mw">${w}</span>`).join("")}${cells}</div></section>
    <section><h3 class="ph">기한 없이 진행 중 <span class="n">${NO_DUE.length}</span></h3>${sideList(NO_DUE, { date: false })}</section>`;
}

// ── 사이드바·탭 ───────────────────────────────────────────────────
const DAILY = ["2026-12-21", "2026-12-18", "2026-12-17", "2026-12-16"].map((d) => {
  const s = summary(d);
  return `<li><a class="row" href="#">${icon("calendar", "ico")}<span class="name">${shortLabel(d)}</span>${s.total ? `<span class="tcount">${s.total - s.left}/${s.total}</span>` : ""}</a></li>`;
});
const TABS = [["home", "오늘"], ["folder", "노트"], ["checks", "태스크"], ["search", "검색"]];

const VIEWS = { now: [nowMain, nowPanel], a: [aMain, aPanel], b: [bMain, bPanel], c: [cMain, cPanel] };
const [main, panel] = VIEWS[V];
document.getElementById("main").innerHTML = main();
document.getElementById("panel").innerHTML = panel();
document.getElementById("sheet").innerHTML = V === "a" ? aSheet() : "";
fill({
  daily: `<ul class="daily">${DAILY.join("")}</ul>`,
  tree: renderTree(TREE),
  tabbar: TABS.map(([i, l]) => `<a href="#" data-icon="${i}"><span>${l}</span></a>`).join(""),
});
