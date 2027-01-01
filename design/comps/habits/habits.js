import { add, DAYS, dow, goal, habits, inWeek, isOn, ruleText, stoppedHabits, streak, TODAY, weekOf } from "./model.js";

// src/components/layout/icons.tsx 의 것과, 나 안에서 고르는 습관 아이콘(Lucide, ISC)
const P = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  right: '<path d="m9 18 6-6-6-6"/>', down: '<path d="m6 9 6 6 6-6"/>', left: '<path d="m15 18-6-6 6-6"/>', up: '<path d="m18 15-6-6-6 6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  checks: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8M13 12h8M13 18h8"/>',
  panelRight: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>', panelLeft: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  layers: '<path d="M12.8 2.2a2 2 0 0 0-1.6 0L2.6 6.1a1 1 0 0 0 0 1.8l8.6 3.9a2 2 0 0 0 1.6 0l8.6-3.9a1 1 0 0 0 0-1.8Z"/><path d="m22 12.6-9.2 4.2a2 2 0 0 1-1.6 0L2 12.6M22 17.6l-9.2 4.2a2 2 0 0 1-1.6 0L2 17.6"/>',
  graph: '<circle cx="6" cy="7" r="2.5"/><circle cx="18" cy="9" r="2.5"/><circle cx="10" cy="18" r="2.5"/><path d="m8.4 7.4 7.1 1.2M7 9.4l2.2 6.2M16.3 11l-4.6 5.2"/>',
  star: '<path d="m12 2.8 2.9 5.8 6.4.9-4.6 4.5 1.1 6.4-5.8-3-5.7 3 1.1-6.4L2.7 9.5l6.4-.9Z"/>',
  filter: '<path d="M3 6h18M7 12h10M10 18h4"/>', history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2"/>',
  tag: '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r="1"/>',
  download: '<path d="M12 15V3M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  droplet: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5S12.5 5 12 2.5C11.5 5 10 7.9 8 9.5S5 13 5 15a7 7 0 0 0 7 7z"/>',
  stretch: '<circle cx="12" cy="4.5" r="2"/><path d="M4 9.5c5 1.5 11 1.5 16 0M12 10.7V15M12 15l-4 6.5M12 15l4 6.5"/>',
  letters: '<path d="m3 18 5.5-13L14 18M5 13.5h7"/><circle cx="18" cy="15" r="3"/><path d="M21 12v6"/>',
  shoe: '<path d="M22 12h-4l-3 8L9 4l-3 8H2"/>',
  book: '<path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  pen: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7ZM8.5 8.5l7 7"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
  heart: '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/>',
};
const icon = (name, size = 16, width = 1.75) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const q = new URLSearchParams(location.search);
// scene: today | list | record | add | edit    add 와 edit 는 그 아래 화면 위에 뜬다.
const S = {
  v: q.get("v") ?? "a", scene: q.get("scene") ?? "today", n: Number(q.get("n") ?? 5), d: q.get("d") ?? TODAY, id: q.get("id") ?? "run",
  theme: q.get("theme") ?? "", bar: q.get("bar") !== "0", menu: q.get("menu") === "1", all: q.get("all") === "1", month: q.get("month") ?? TODAY.slice(0, 7),
};
const FIRST = { 2: ["water", "read"], 5: ["water", "stretch", "words", "run", "read"] };
let H, stopped, form, showsStopped;
function reset() {
  H = S.n === 0 ? [] : habits().filter((h) => S.n === 9 || FIRST[S.n].includes(h.id));
  stopped = S.n === 0 ? [] : stoppedHabits();
  showsStopped = false;
  if (S.n > 0 && !H.some((h) => h.id === S.id)) S.id = H[0].id;
  if (S.n === 0 && ["record", "edit"].includes(S.scene)) S.scene = "list";
  openForm();
}
const habit = (id) => [...H, ...stopped].find((h) => h.id === id);
function openForm() {
  const h = S.scene === "edit" ? habit(S.id) : null;
  form = { name: h?.name ?? "", rule: structuredClone(h?.rule ?? { kind: "daily" }), icon: h?.icon ?? "heart", days: [1, 3, 5], times: 3 };
  if (form.rule.kind === "days") form.days = form.rule.days;
  if (form.rule.kind === "weekly") form.times = form.rule.times;
}

const dayTitle = (d) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일 ${DAYS[dow(d)]}요일`;
const said = (h, d) => (h.rule.kind === "weekly" ? `${h.name}, 이번 주 ${h.rule.times}번 중 ${inWeek(h, d)}번` : h.name);
const press = (h, d, cls, inner, style = "") =>
  `<button type="button" class="${cls}" aria-pressed="${h.done.has(d)}" aria-label="${esc(said(h, d))}" title="${esc(h.name)}" data-do="check" data-id="${h.id}" data-day="${d}" data-key="c-${h.id}-${d}" ${style}>${inner}</button>`;
const isMet = (h, d) => h.rule.kind === "weekly" && !h.done.has(d) && inWeek(h, d) >= h.rule.times;

// ── 「오늘」의 습관 줄, 세 안 ──
const ROWS = {
  a: (list, d) => `<div class="chips ${S.all ? "all" : ""}">${list
    .map((h) => press(h, d, `chip ${isMet(h, d) ? "met" : ""}`, `${h.done.has(d) ? icon("check", 14, 2.5) : ""}<span class="t">${esc(h.name)}</span>${h.rule.kind === "weekly" ? `<span class="wk">${inWeek(h, d)}/${h.rule.times}</span>` : ""}`))
    .join("")}</div>`,
  b: (list, d) => `<div class="discs">${list
    .map((h) => press(h, d, `disc ${isMet(h, d) ? "met" : ""}`, `<span class="o">${ring(h, d)}${icon(h.icon, 20)}${h.done.has(d) ? `<i>${icon("check", 12, 3)}</i>` : ""}</span><span class="t">${esc(h.name)}</span>`))
    .join("")}</div>`,
  c: (list, d) => `<div class="week"><div class="wrow h"><span></span><span class="marks">${weekOf(d).map((x) => `<b class="${x === d ? "on" : ""}">${DAYS[dow(x)]}</b>`).join("")}</span><span></span></div>${list
    .map((h) => `<div class="wrow"><button type="button" class="wname" data-do="record" data-id="${h.id}" title="${esc(h.name)} 기록"><span class="t">${esc(h.name)}</span>${h.rule.kind === "weekly" ? `<span class="wk">${inWeek(h, d)}/${h.rule.times}</span>` : ""}</button>${marks(h, d)}${press(h, d, "did", h.done.has(d) ? `${icon("check", 14, 2.5)}함` : d === TODAY ? "오늘" : "이날")}</div>`)
    .join("")}</div>`,
};
const marks = (h, d) => `<span class="marks" aria-hidden="true">${weekOf(d).map((x) => `<i class="${h.done.has(x) ? "y" : x > TODAY || x < h.start || (h.rule.kind === "days" && !h.rule.days.includes(dow(x))) ? "off" : ""}">${h.done.has(x) ? icon("check", 8, 4) : ""}</i>`).join("")}</span>`;
/** 일주일에 몇 번인 습관은 테두리가 그 수만큼 나뉘고, 한 만큼 찬다. */
function ring(h, d) {
  if (h.rule.kind !== "weekly") return "";
  const n = h.rule.times, r = 23, all = 2 * Math.PI * r, gap = 5, part = all / n - gap;
  return `<svg class="ring" width="48" height="48" viewBox="0 0 48 48" fill="none" stroke-width="2">${Array.from({ length: n }, (_, i) => `<circle cx="24" cy="24" r="${r}" class="${i < inWeek(h, d) ? "y" : ""}" stroke-dasharray="${part} ${all - part}" transform="rotate(${-90 + (360 / n) * i} 24 24)"/>`).join("")}</svg>`;
}
function habitRow(d) {
  const list = [...H, ...stopped].filter((h) => isOn(h, d));
  if (H.length === 0 && list.length === 0) return "";
  const n = list.filter((h) => h.done.has(d)).length;
  return `<section class="habits" aria-label="습관"><div class="hh"><h2>습관</h2><span class="n">${list.length === 0 ? (d === TODAY ? "오늘은 없음" : "이날은 없음") : `${d === TODAY ? "" : "이날 "}${n}개 함`}</span>
    ${S.v === "a" ? `<button type="button" class="tbtn more-chips" data-do="all" data-key="all" aria-expanded="${S.all}">${S.all ? "한 줄로" : "모두 펴기"}${icon(S.all ? "up" : "down", 14)}</button>` : ""}
    <button type="button" class="tbtn" data-do="scene" data-to="list" data-key="list">기록${icon("right", 14)}</button></div>${list.length ? ROWS[S.v](list, d) : ""}</section>`;
}

// ── 화면 ──
const TASKS = { [TODAY]: [["캘린더 시안 정리", 1], ["업데이터 서명 키 교체", 0], ["주간 회의 안건 정리", 0]], other: [["읽을 책 목록 옮기기", 1], ["회의록 나눠 보내기", 1]] };
function today() {
  const d = S.d, tasks = TASKS[d] ?? TASKS.other;
  return `<header class="nh"><div class="tl"><h1>${dayTitle(d)}</h1><button type="button" class="ib ${S.menu ? "on" : ""}" data-do="menu" data-key="menu" aria-label="노트 메뉴">${icon("more")}</button>${S.menu ? noteMenu() : ""}</div>
    <div class="meta"><span class="tagd">데일리 노트</span><span>태스크 ${tasks.filter((t) => t[1]).length}/${tasks.length} 완료</span><span>수정 ${d === TODAY ? "09:42" : "12.22 화"}</span></div></header>
    ${habitRow(d)}
    <div class="body"><h2>할 일</h2><ul class="tasks">${tasks.map(([t, y]) => `<li class="${y ? "y" : ""}"><span class="box">${y ? icon("check", 12, 3) : ""}</span><p>${t}</p></li>`).join("")}</ul>
    <p>점심 뒤에 회의 하나. 그 전에 시안을 먼저 끝낸다.</p><h2>메모</h2><ul class="dots"><li>서명 키는 새 것으로 바꾼 뒤 옛 것을 지운다</li><li>회의 안건은 세 개를 넘기지 않는다</li></ul></div>`;
}
const noteMenu = () => `<div class="menu" role="menu">${[["download", "마크다운으로 내보내기"], ["star", "즐겨찾기에 추가"], ["graph", "이어진 노트를 그래프로 보기"], ["history", "지난 기록"]].map(([i, t]) => `<div role="menuitem">${icon(i)}${t}</div>`).join("")}<hr><button type="button" role="menuitem" class="new" data-do="scene" data-to="${H.length ? "list" : "add"}">${icon("repeat")}${H.length ? "습관" : "습관 더하기"}</button><hr><div role="menuitem" class="danger">${icon("trash")}휴지통으로 옮기기</div></div>`;

const streakText = (h) => { const { n, unit } = streak(h); return n ? `${n}${unit}` : "–"; };
function list() {
  const row = (h) => `<button type="button" class="lrow" data-do="record" data-id="${h.id}" data-key="l-${h.id}"><span class="ln"><span class="t">${esc(h.name)}</span><small>${ruleText(h.rule)}</small></span>${marks(h, TODAY)}<span class="ls"><small>이어짐</small>${streakText(h)}</span>${icon("right", 14)}</button>`;
  return `<header class="sh"><h1>습관</h1><p>${H.length ? `${H.length}개 · 누르면 기록이 열립니다` : "날마다, 또는 일주일에 몇 번 할 일을 오늘 화면에서 체크합니다."}</p></header>
    ${H.length ? `<div class="box">${row0()}${H.map(row).join("")}</div>` : `<p class="none">아직 습관이 없습니다. 하나 더하면 오늘 화면의 제목 아래에 나옵니다.</p>`}
    <button type="button" class="newrow" data-do="scene" data-to="add" data-key="add">${icon("plus", 14)}새 습관</button>
    ${stopped.length ? `<button type="button" class="fold" data-do="stopped" aria-expanded="${showsStopped}">${icon(showsStopped ? "down" : "right", 14)}그만둔 습관<span>${stopped.length}</span></button>${showsStopped ? `<div class="box">${stopped.map((h) => `<div class="lrow"><span class="ln"><span class="t">${esc(h.name)}</span><small>${ruleText(h.rule)} · ${Number(h.stopped.slice(5, 7))}월 ${Number(h.stopped.slice(8))}일에 그만둠</small></span><button type="button" class="btn" data-do="resume" data-id="${h.id}">다시 시작</button></div>`).join("")}</div>` : ""}` : ""}`;
}
const row0 = () => `<div class="lrow h" aria-hidden="true"><span class="ln"></span><span class="marks">${DAYS.map((x, i) => `<b class="${i === dow(TODAY) ? "on" : ""}">${x}</b>`).join("")}</span><span class="ls"></span><span style="width:14px"></span></div>`;

function record() {
  const h = habit(S.id), [y, m] = S.month.split("-").map(Number), first = `${S.month}-01`, weeks = [];
  const inMonth = (d) => d.startsWith(S.month);
  for (let w = weekOf(first); w.some(inMonth); w = weekOf(add(w[0], 7))) weeks.push(w);
  const s = streak(h), month = [...h.done].filter(inMonth).length, n = inWeek(h, TODAY), g = goal(h.rule);
  const unit = { 일: "날마다 이어 한 날", 번: "정한 요일에 이어 한 횟수", 주: `${g}번을 채운 주` }[s.unit];
  const cell = (d) => {
    const y = h.done.has(d), off = d > TODAY || d < h.start;
    return `<button type="button" class="day ${inMonth(d) ? "" : "out"} ${d === TODAY ? "now" : ""}" ${off ? "disabled" : ""} aria-pressed="${y}" aria-label="${dayTitle(d)}" data-do="check" data-id="${h.id}" data-day="${d}" data-key="r-${d}"><span>${Number(d.slice(8))}</span><i>${y ? icon("check", 14, 2.5) : ""}</i></button>`;
  };
  return `<button type="button" class="back" data-do="scene" data-to="list">${icon("left", 14)}습관</button>
    <header class="sh rec"><div class="tl"><h1>${esc(h.name)}</h1><button type="button" class="btn" data-do="scene" data-to="edit" data-key="edit">고치기</button></div><p>${ruleText(h.rule)} · ${Number(h.start.slice(5, 7))}월 ${Number(h.start.slice(8))}일부터</p></header>
    <dl class="stats"><div><dt>이번 주</dt><dd>${n}<small>/${g}번</small></dd></div><div><dt>이어짐</dt><dd>${s.n || "–"}<small>${s.n ? s.unit : ""}</small></dd><p>${unit}</p></div><div><dt>${m}월</dt><dd>${month}<small>번</small></dd></div></dl>
    <div class="mh"><h2>${y}년 ${m}월</h2><button type="button" class="ib" data-do="month" data-by="-1" data-key="prev" aria-label="이전 달">${icon("left")}</button><button type="button" class="ib" data-do="month" data-by="1" data-key="next" aria-label="다음 달" ${S.month >= TODAY.slice(0, 7) ? "disabled" : ""}>${icon("right")}</button></div>
    <div class="month"><div class="mw h">${DAYS.map((x) => `<span>${x}</span>`).join("")}<span>주</span></div>${weeks
      .map((w) => { const c = inWeek(h, w[0]), shown = w[0] <= TODAY && w[6] >= h.start; return `<div class="mw">${w.map(cell).join("")}<span class="wc ${c >= g ? "met" : ""}">${shown ? `${c}/${g}` : ""}</span></div>`; })
      .join("")}</div><p class="hint">지난 날을 누르면 한 날로 적거나 지웁니다.</p>`;
}

function dialog() {
  const edit = S.scene === "edit", k = form.rule.kind;
  const seg = (kind, t) => `<button type="button" aria-pressed="${k === kind}" class="${k === kind ? "on" : ""}" data-do="kind" data-kind="${kind}" data-key="k-${kind}">${t}</button>`;
  const more = k === "days"
    ? `<div class="pick" role="group" aria-label="요일">${DAYS.map((x, i) => `<button type="button" aria-pressed="${form.days.includes(i)}" data-do="day" data-i="${i}" data-key="d-${i}">${x}</button>`).join("")}</div>`
    : k === "weekly"
      ? `<div class="pick" role="group" aria-label="일주일에 몇 번">${[1, 2, 3, 4, 5, 6].map((i) => `<button type="button" aria-pressed="${form.times === i}" data-do="times" data-i="${i}" data-key="t-${i}">${i}번</button>`).join("")}</div>`
      : "";
  const help = { daily: "이어진 날을 셉니다.", days: "고른 요일에만 오늘 화면에 나옵니다.", weekly: "아무 날에나 합니다. 횟수를 채운 주가 이어진 것을 셉니다." }[k];
  return `<div class="veil" data-do="close"></div><form class="dlg" role="dialog" aria-label="${edit ? "습관 고치기" : "새 습관"}"><span class="grab"></span><h2>${edit ? "습관 고치기" : "새 습관"}</h2>
    <label class="lb" for="name">이름</label><input id="name" data-key="name" autocomplete="off" placeholder="예: 스트레칭" value="${esc(form.name)}">
    ${S.v === "b" ? `<span class="lb">아이콘</span><div class="pick icons">${["droplet", "stretch", "letters", "shoe", "book", "pen", "moon", "pill", "music", "sun", "heart"].map((i) => `<button type="button" aria-pressed="${form.icon === i}" aria-label="${i}" data-do="icon" data-i="${i}" data-key="i-${i}">${icon(i)}</button>`).join("")}</div>` : ""}
    <span class="lb">횟수</span><div class="seg">${seg("daily", "매일")}${seg("days", "정한 요일")}${seg("weekly", "일주일에 몇 번")}</div>${more}<p class="help">${help}${edit ? " 횟수를 바꾸면 이번 주부터 적용되고, 지난 기록은 그대로입니다." : ""}</p>
    ${edit ? `<div class="stop"><p>그만두면 오늘 화면에서 사라집니다. 기록은 남고, 다시 시작할 수 있습니다.</p><button type="button" class="btn" data-do="stop">그만두기</button></div>` : ""}
    <div class="acts"><button type="button" class="btn" data-do="close">취소</button><button type="submit" class="btn pri" ${form.name.trim() && !(k === "days" && !form.days.length) ? "" : "disabled"}>${edit ? "저장" : "더하기"}</button></div></form>`;
}

// ── 셸 (AppShell, BreadcrumbBar, TabBar, PrimaryNav, DailyNotes 를 코드대로 옮김) ──
const under = () => (S.scene === "edit" ? "record" : S.scene === "add" ? (H.length ? "list" : "today") : S.scene);
function shell() {
  const on = under(), isDay = on === "today", d = S.d;
  const crumbs = isDay ? ["데일리 노트", dayTitle(d)] : on === "list" ? ["", "습관"] : ["습관", habit(S.id).name];
  const row = (i, t, n = "", cur = false, more = "") => `<a class="row ${cur ? "on" : ""}" ${more}>${icon(i)}<span>${t}</span><small>${n}</small></a>`;
  const label = (x) => `${Number(x.slice(5, 7))}월 ${Number(x.slice(8))}일 ${DAYS[dow(x)]}`;
  const days = ["2026-12-23", "2026-12-22", "2026-12-21", "2026-12-18", "2026-12-17"];
  const tasks = TASKS[d] ?? TASKS.other, left = tasks.filter((t) => !t[1]);
  return `<aside class="side"><div class="brand"><img src="../../../src/components/layout/logo.svg" alt="" width="22" height="22"><b>ZK-Note</b><span class="ib">${icon("panelLeft")}</span></div>
      <nav class="pn">${row("home", "오늘", "", isDay && d === TODAY, `data-do="day-note" data-day="${TODAY}"`)}${row("checks", "태스크", 11)}${row("layers", "프로젝트")}${row("calendar", "캘린더")}</nav>
      <nav><div class="sec"><span>데일리 노트</span><span class="ib sm">${icon("plus")}</span></div>${days.map((x, i) => row("calendar", label(x), ["1/3", "2/2", "4/4", "", "0/1"][i], isDay && x === d, `data-do="day-note" data-day="${x}"`)).join("")}${row("right", "12월", 9)}${row("right", "11월", 21)}</nav>
      <nav><a class="row md">${icon("tag")}<span>태그</span>${icon("right", 14)}</a></nav>
      <nav><div class="sec"><span>노트</span><span><span class="ib sm">${icon("filter", 14)}</span><span class="ib sm">${icon("graph", 14)}</span><span class="ib sm">${icon("plus")}</span></span></div>${["Rust 소유권 정리", "아이디어 메모", "업데이터 배포", "읽을 책", "주간 회의"].map((t) => row("file", t)).join("")}</nav>
      <span class="sp"></span><nav>${row("trash", "휴지통", 2)}</nav><div class="me"><i>앨</i><span>앨리스</span><span class="ib sm">${icon("more")}</span></div></aside>
    <div class="main"><header class="top wide"><nav class="cr">${crumbs[0] ? `<span>${crumbs[0]}</span><span>/</span>` : ""}<b>${esc(crumbs[1])}</b></nav><span class="saved">${isDay ? "저장됨" : ""}</span><span class="ib28"></span><span class="search">${icon("search")}<span>검색</span><kbd>⌘K</kbd></span><span class="ib28">${isDay ? `<span class="ib on">${icon("panelRight")}</span>` : ""}</span></header>
      <header class="top phone"><div><b>${esc(crumbs[1])}</b><small>${isDay ? "저장됨" : ""}</small></div><span class="ib lg">${icon("search", 20)}</span><span class="ib lg"><i>앨</i></span></header>
      <div class="mid"><div class="screen"><main>${{ today, list, record }[on]()}${isDay ? `<div class="backl">${icon("right", 12)}이 노트를 가리키는 노트 <small>0</small></div>` : ""}</main></div>
      ${isDay ? `<aside class="panel"><section><h3>이 노트의 태스크 <small>${tasks.length - left.length}/${tasks.length}</small></h3><div class="prog"><i style="flex:${tasks.length - left.length}"></i><i class="r" style="flex:${left.length}"></i></div>${left.map((t) => `<div class="pt"><span class="box sm"></span>${t[0]}</div>`).join("")}</section><section><h3>백링크 <small>0</small></h3><p>아직 이 노트를 가리키는 노트가 없습니다</p></section><section><h3>아웃라인</h3><div class="ol on">할 일</div><div class="ol">메모</div></section></aside>` : ""}</div>
      <nav class="tabs">${[["home", "오늘"], ["file", "노트"], ["checks", "태스크"], ["calendar", "캘린더"], ["layers", "프로젝트"]].map(([i, t], k) => `<a class="${k === 0 ? "on" : ""}" ${k ? "" : `data-do="day-note" data-day="${TODAY}"`}>${icon(i, 20)}${t}</a>`).join("")}</nav></div>
    ${S.scene === "add" || S.scene === "edit" ? dialog() : ""}`;
}
function bar() {
  const g = (t, items) => `<span class="g"><em>${t}</em>${items.map(([set, label, on]) => `<button type="button" class="${on ? "on" : ""}" data-set='${JSON.stringify(set)}'>${label}</button>`).join("")}</span>`;
  const at = (scene, d = TODAY) => S.scene === scene && (scene !== "today" || S.d === d);
  return `${g("안", [["a", "가"], ["b", "나"], ["c", "다"]].map(([v, t]) => [{ v }, t, S.v === v]))}
    ${g("장면", [["today", "오늘"], ["today", "지난 날", "2026-12-22"], ["list", "습관"], ["record", "기록"], ["add", "더하기"], ["edit", "고치기"]].map(([scene, t, d]) => [{ scene, d: d ?? TODAY, menu: false }, t, at(scene, d)]))}
    ${g("습관", [0, 2, 5, 9].map((n) => [{ n }, n ? `${n}개` : "없음", S.n === n]))}${g("테마", [["light", "라이트"], ["dark", "다크"]].map(([theme, t]) => [{ theme }, t, S.theme === theme]))}`;
}

const app = document.getElementById("app"), barEl = document.getElementById("bar");
function render() {
  const keep = [".chips", ".screen", ".dlg"].map((s) => [s, app.querySelector(s)]).map(([s, el]) => [s, el?.scrollLeft, el?.scrollTop]);
  const key = document.activeElement?.dataset?.key;
  document.documentElement.style.colorScheme = S.theme || "light dark";
  app.innerHTML = shell();
  barEl.hidden = !S.bar;
  barEl.innerHTML = bar();
  for (const [s, x, y] of keep) { const el = app.querySelector(s); if (el) { el.scrollLeft = x ?? 0; el.scrollTop = y ?? 0; } }
  if (key) app.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  fit();
  const u = new URLSearchParams({ v: S.v, scene: S.scene, n: S.n });
  if (S.d !== TODAY) u.set("d", S.d);
  if (["record", "edit"].includes(S.scene)) u.set("id", S.id);
  if (S.theme) u.set("theme", S.theme);
  if (S.all) u.set("all", 1);
  if (!S.bar) u.set("bar", 0);
  history.replaceState(null, "", `?${u}`);
}
/** 한 줄에 다 들어가면 펴는 버튼이 없다. */
function fit() {
  const chips = app.querySelector(".chips"), more = app.querySelector(".more-chips");
  if (more) more.hidden = !S.all && chips.scrollWidth <= chips.clientWidth + 1;
}
addEventListener("resize", fit);

const go = (scene) => { const from = S.scene; S.scene = scene; S.menu = false; if (scene === "add" || scene === "edit") openForm(); if (under() !== from) app.querySelector(".screen")?.scrollTo(0, 0); };
const DO = {
  check: ({ id, day }) => { const { done } = habit(id); if (!done.delete(day)) done.add(day); },
  all: () => { S.all = !S.all; }, menu: () => { S.menu = !S.menu; }, stopped: () => { showsStopped = !showsStopped; },
  scene: ({ to }) => go(to), record: ({ id }) => { S.id = id; S.month = TODAY.slice(0, 7); go("record"); },
  "day-note": ({ day }) => { S.d = day; go("today"); },
  month: ({ by }) => { const d = new Date(`${S.month}-15T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + Number(by)); S.month = d.toISOString().slice(0, 7); },
  kind: ({ kind }) => setRule(kind), day: ({ i }) => { const n = Number(i); form.days = form.days.includes(n) ? form.days.filter((x) => x !== n) : [...form.days, n].sort(); setRule("days"); },
  times: ({ i }) => { form.times = Number(i); setRule("weekly"); }, icon: ({ i }) => { form.icon = i; },
  close: () => go(under()),
  stop: () => { const h = habit(S.id); H = H.filter((x) => x !== h); stopped.push({ ...h, stopped: TODAY }); S.id = H[0]?.id; showsStopped = true; go("list"); },
  resume: ({ id }) => { const { stopped: _, ...h } = habit(id); stopped = stopped.filter((x) => x.id !== id); H.push(h); },
};
function setRule(kind) { form.rule = kind === "daily" ? { kind } : kind === "days" ? { kind, days: form.days } : { kind, times: form.times }; }
app.addEventListener("click", (e) => {
  const el = e.target.closest("[data-do]");
  if (!el) { if (S.menu) { S.menu = false; render(); } return; }
  DO[el.dataset.do](el.dataset);
  render();
});
app.addEventListener("input", (e) => { if (e.target.id === "name") { form.name = e.target.value; app.querySelector(".pri").disabled = !form.name.trim(); } });
app.addEventListener("submit", (e) => {
  e.preventDefault();
  const made = { name: form.name.trim(), rule: form.rule, icon: form.icon };
  if (S.scene === "edit") { Object.assign(habit(S.id), made); go("record"); }
  else { H.push({ id: `new-${H.length}-${Date.now()}`, start: TODAY, done: new Set(), ...made }); S.d = TODAY; go("today"); }
  render();
});
addEventListener("keydown", (e) => { if (e.key === "Escape" && (S.menu || under() !== S.scene)) { S.menu = false; go(under()); render(); } });
barEl.addEventListener("click", (e) => {
  const el = e.target.closest("[data-set]");
  if (!el) return;
  const set = JSON.parse(el.dataset.set);
  Object.assign(S, set);
  if ("n" in set) reset();
  if (set.scene) { if (H.length === 0 && ["record", "edit"].includes(S.scene)) S.scene = "list"; else if (!habit(S.id)) S.id = H[0]?.id; openForm(); }
  render();
});
reset();
render();
document.fonts.ready.then(fit);
