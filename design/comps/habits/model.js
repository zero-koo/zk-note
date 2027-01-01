// 습관의 날 세기. 화면과 나눠 두어 README 의 셈 규칙을 그대로 읽을 수 있다.
// 습관 = { id, name, icon, rule, start, done: Set<"YYYY-MM-DD">, stopped? }
// rule = { kind: "daily" } | { kind: "days", days: [1, 3, 5] } | { kind: "weekly", times: 3 }   (요일은 일요일이 0)
export const TODAY = "2026-12-23";
export const DAYS = ["일", "월", "화", "수", "목", "금", "토"];

const at = (date) => new Date(`${date}T00:00:00Z`);
export const add = (date, n) => new Date(at(date).getTime() + n * 86400000).toISOString().slice(0, 10);
export const dow = (date) => at(date).getUTCDay();
export const weekOf = (date) => Array.from({ length: 7 }, (_, i) => add(date, i - dow(date)));

/** 그날의 줄에 나오는가. 주 단위 습관은 날마다 나온다. 그만둔 습관은 그만두기 전의 날에만 나온다. */
export const isOn = (h, date) => date >= h.start && (!h.stopped || date < h.stopped) && (h.rule.kind !== "days" || h.rule.days.includes(dow(date)));
export const goal = (rule) => (rule.kind === "daily" ? 7 : rule.kind === "days" ? rule.days.length : rule.times);
export const inWeek = (h, date) => weekOf(date).filter((d) => h.done.has(d)).length;

export function ruleText(rule) {
  if (rule.kind === "daily") return "매일";
  if (rule.kind === "weekly") return `일주일에 ${rule.times}번`;
  return rule.days.join() === "1,2,3,4,5" ? "월–금" : rule.days.map((d) => DAYS[d]).join("·");
}

/** 이어진 것. 매일은 날, 정한 요일은 그 요일의 횟수, 일주일에 몇 번은 주로 센다. 아직 끝나지 않은 오늘과 이번 주는 끊지 않는다. */
export function streak(h, today = TODAY) {
  let n = 0;
  if (h.rule.kind === "weekly") {
    if (inWeek(h, today) >= h.rule.times) n++;
    for (let d = add(today, -7); inWeek(h, d) >= h.rule.times; d = add(d, -7)) n++;
    return { n, unit: "주" };
  }
  const counts = (d) => h.rule.kind === "daily" || h.rule.days.includes(dow(d));
  if (h.done.has(today) && counts(today)) n++;
  for (let d = add(today, -1); d >= h.start; d = add(d, -1)) {
    if (!counts(d)) continue;
    if (!h.done.has(d)) break;
    n++;
  }
  return { n, unit: h.rule.kind === "daily" ? "일" : "번" };
}

// 지어낸 기록. 빠뜨린 날은 오늘부터 며칠 전인지로 적는다.
function make(id, name, icon, rule, start, { missed = [], isDoneToday = false, weeks } = {}) {
  const done = new Set();
  for (let ago = isDoneToday ? 0 : 1, d = add(TODAY, -ago); d >= start; ago++, d = add(TODAY, -ago)) {
    if (weeks) {
      const back = (Date.parse(weekOf(TODAY)[0]) - Date.parse(weekOf(d)[0])) / 604800000;
      if ((weeks[back] ?? weeks.at(-1)).includes(dow(d))) done.add(d);
    } else if (!missed.includes(ago) && (rule.kind === "daily" || rule.days.includes(dow(d)))) done.add(d);
  }
  return { id, name, icon, rule, start, done };
}
const daily = { kind: "daily" };
export const habits = () => [
  make("water", "물 마시기", "droplet", daily, "2026-10-05", { missed: [13, 20, 21, 34, 50], isDoneToday: true }),
  make("stretch", "스트레칭", "stretch", daily, "2026-11-02", { missed: [2, 5, 9, 16, 17, 30] }),
  make("words", "영어 단어", "letters", { kind: "days", days: [1, 2, 3, 4, 5] }, "2026-10-19", { missed: [9, 27], isDoneToday: true }),
  make("run", "달리기", "shoe", { kind: "weekly", times: 3 }, "2026-10-12", {
    weeks: [[1], [0, 2, 5], [1, 3, 6], [0, 2, 4, 6], [1, 4, 6], [2, 5], [1, 3, 5]],
  }),
  make("read", "책 30분 읽기", "book", daily, "2026-11-23", { missed: [1, 4, 8, 11, 12] }),
  make("diary", "일기", "pen", daily, "2026-09-01", { missed: [31], isDoneToday: true }),
  make("phone", "자기 전에 휴대폰을 멀리 두고 불 끄기", "moon", daily, "2026-12-07", { missed: [3, 6, 7, 10] }),
  make("pill", "영양제", "pill", daily, "2026-10-01", { missed: [6, 19], isDoneToday: true }),
  make("guitar", "기타 연습", "music", { kind: "weekly", times: 2 }, "2026-11-08", { weeks: [[1, 2], [0, 6], [3, 6], [6], [2, 6]] }),
];
export const stoppedHabits = () => [{ ...make("early", "아침 7시에 일어나기", "sun", daily, "2026-09-07", { missed: [1, 2, 3, 4, 5, 6, 7, 8] }), stopped: "2026-12-14" }];
