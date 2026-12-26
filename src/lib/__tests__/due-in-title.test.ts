import { describe, expect, it } from "vitest";
import { dueIn, dueWords, stillAsTyped } from "../due-in-title.ts";

/** A Saturday, days before the year is over. */
const TODAY = "2026-12-26";

const read = (text: string, today = TODAY) => {
  const found = dueIn(text, today);
  return found && [found.title, found.dueDate];
};

describe("dueIn", () => {
  it.each([
    ["오늘 회의", "회의", "2026-12-26"],
    ["내일 회의", "회의", "2026-12-27"],
    ["모레 회의", "회의", "2026-12-28"],
    ["내일 모레 회의", "회의", "2026-12-28"],
    ["내일모레 회의", "회의", "2026-12-28"],
    ["글피 회의", "회의", "2026-12-29"],
    ["3일 뒤 회의", "회의", "2026-12-29"],
    ["10일 후에 회의", "회의", "2027-01-05"],
    ["2주 뒤 회의", "회의", "2027-01-09"],
    ["12월 30일 회의", "회의", "2026-12-30"],
    ["12월30일까지 보고서", "보고서", "2026-12-30"],
    ["12/30 회의", "회의", "2026-12-30"],
    ["12월 30일 (수) 회의", "회의", "2026-12-30"],
    ["12월 30일 수요일까지 회의", "회의", "2026-12-30"],
    ["12/30(수) 회의", "회의", "2026-12-30"],
    ["2027년 3월 2일 회의", "회의", "2027-03-02"],
    ["내년 12월 30일 회의", "회의", "2027-12-30"],
  ])("reads 「%s」 as %s due %s", (text, title, dueDate) => {
    expect(read(text)).toEqual([title, dueDate]);
  });

  it("finds the day wherever it stands, and leaves the rest as it was written", () => {
    expect(read("팀장님께 내일까지 자료  보내기")).toEqual(["팀장님께 자료  보내기", "2026-12-27"]);
    expect(read("보고서 금요일까지")).toEqual(["보고서", "2027-01-01"]);
  });

  it("takes a day of the week as the next one after today", () => {
    expect(read("일요일 회의")).toEqual(["회의", "2026-12-27"]);
    expect(read("금요일 회의")).toEqual(["회의", "2027-01-01"]);
    expect(read("토요일 회의")).toEqual(["회의", "2027-01-02"]);
    expect(read("이번 금요일 회의")).toEqual(["회의", "2027-01-01"]);
  });

  it("counts weeks from Monday, as the 태스크 list does", () => {
    expect(read("이번 주 일요일 회의")).toEqual(["회의", "2026-12-27"]);
    expect(read("다음 주 월요일 회의")).toEqual(["회의", "2026-12-28"]);
    expect(read("다음주 일요일 회의")).toEqual(["회의", "2027-01-03"]);
    expect(read("다다음 주 월요일 회의")).toEqual(["회의", "2027-01-04"]);
    // On a Sunday the next week begins tomorrow.
    expect(read("다음 주 월요일 회의", "2026-12-27")).toEqual(["회의", "2026-12-28"]);
    expect(read("다음 주 월요일 회의", "2026-12-28")).toEqual(["회의", "2027-01-04"]);
  });

  it("takes a date gone by as next year's", () => {
    expect(read("1월 2일 회의")).toEqual(["회의", "2027-01-02"]);
    expect(read("12/25 회의")).toEqual(["회의", "2027-12-25"]);
    expect(read("12월 26일 회의")).toEqual(["회의", "2026-12-26"]);
    expect(read("내일 회의", "2026-12-31")).toEqual(["회의", "2027-01-01"]);
    expect(read("2월 29일 회의", "2027-03-01")).toEqual(["회의", "2028-02-29"]);
  });

  it.each([
    "오늘의집 주문 취소",
    "내일로 미루기",
    "월요일병 고치기",
    "금 시세 보기",
    "24/7 지원",
    "13월 1일 회의",
    "2월 30일 회의",
    "2월 29일 회의",
    "10/12/30 정리",
    "이번 주 월요일 회의록",
    "2025년 12월 30일 회의록",
    "지난 금요일 회의록",
    "지난주 금요일 회의록",
    "다음 월요일 회의",
    "작년 12월 30일 일기",
    "매주 월요일 회의",
    "매 주 월요일 회의",
    "격주로 월요일 회의",
    "25년 12월 30일 회고",
    "0099년 1월 1일 회의",
    "월요일부터 금요일까지 휴가",
    "매달 12월 30일 정산",
    "둘째 주 목요일 모임",
    "3일 전 메일 찾기",
    "내일 이후 할 일",
    "12월 30일 ~ 1월 2일 여행",
    "12월 30일 - 1월 2일 여행",
    "회의",
    "",
  ])("finds no day in 「%s」", (text) => {
    expect(read(text)).toBeUndefined();
  });

  it("leaves a title that is only a day as it is", () => {
    expect(read("내일")).toBeUndefined();
    expect(read(" 12월 30일 ")).toBeUndefined();
  });

  it("takes the first of several, and passes over those wanted as typed", () => {
    expect(read("오늘 회의 내일 공유")).toEqual(["회의 내일 공유", "2026-12-26"]);
    expect(dueIn("월요일 회의록 정리", TODAY, ["월요일"])).toBeUndefined();
    expect(dueIn("월요일 회의록 내일 정리", TODAY, ["월요일"])?.dueDate).toBe("2026-12-27");
    expect(dueWords("오늘 회의 내일까지 공유", TODAY)).toEqual(["오늘", "내일까지"]);
    expect(dueWords("12월 30일 수요일 회의", TODAY)).toEqual(["12월 30일 수요일"]);
  });

  it.each([
    ["내일 오후 3시 회의", "회의", "2026-12-27", "15:00"],
    ["금요일 15:30 회의", "회의", "2027-01-01", "15:30"],
    ["회의 내일 오전 9시 30분까지", "회의", "2026-12-27", "09:30"],
    ["12월 30일 (수) 저녁 7시에 모임", "모임", "2026-12-30", "19:00"],
    ["내일 오후3시반 회의", "회의", "2026-12-27", "15:30"],
    ["내일 정오 점심", "점심", "2026-12-27", "12:00"],
    ["내일 오전 12시 배포", "배포", "2026-12-27", "00:00"],
    ["내일 오후 12시 점심", "점심", "2026-12-27", "12:00"],
    ["내일 밤 11시 배포", "배포", "2026-12-27", "23:00"],
    ["내일 21시 배포", "배포", "2026-12-27", "21:00"],
    ["내일 0시 배포", "배포", "2026-12-27", "00:00"],
    ["내일 오후 15시 회의", "회의", "2026-12-27", "15:00"],
    // Without its half of the day, the hour most are awake at.
    ["내일 3시 회의", "회의", "2026-12-27", "15:00"],
    ["내일 9시 회의", "회의", "2026-12-27", "09:00"],
    ["내일 12시 점심", "점심", "2026-12-27", "12:00"],
    ["내일 03:30 배포", "배포", "2026-12-27", "03:30"],
  ])("reads 「%s」 as %s due %s at %s", (text, title, dueDate, dueTime) => {
    expect(dueIn(text, TODAY)).toMatchObject({ title, dueDate, dueTime });
  });

  it.each([
    ["내일 회의 오후 3시", "회의 오후 3시"],
    ["내일까지 3시 회의록 정리", "3시 회의록 정리"],
    ["내일 3시간 공부", "3시간 공부"],
    ["내일 3시 ~ 5시 회의", "3시 ~ 5시 회의"],
    ["내일 3시 이후 방문", "3시 이후 방문"],
    ["내일 25시 편의점", "25시 편의점"],
    ["내일 오전 15시 회의", "오전 15시 회의"],
    ["내일 오전 13:30 회의", "오전 13:30 회의"],
    ["내일 오후 25시 회의", "오후 25시 회의"],
    ["내일 10:75 확인", "10:75 확인"],
    ["내일 밤 12시 배포", "밤 12시 배포"],
    ["내일 오후 회의", "오후 회의"],
  ])("reads only the day of 「%s」", (text, title) => {
    const found = dueIn(text, TODAY);
    expect(found).toMatchObject({ title, dueDate: "2026-12-27" });
    expect(found?.dueTime).toBeUndefined();
  });

  it("finds nothing in a time without a day, nor where a title would be left empty", () => {
    expect(dueIn("오후 3시 회의", TODAY)).toBeUndefined();
    expect(dueIn("내일 오후 3시", TODAY)).toBeUndefined();
  });

  it("goes on leaving a day taken back as typed when a time is typed after it", () => {
    expect(dueWords("내일 오후 3시 회의", TODAY)).toEqual(["내일"]);
    expect(dueIn("내일 오후 3시 회의", TODAY, ["내일"])).toBeUndefined();
    expect(stillAsTyped(["내일"], "내일 오후 3시 회의", TODAY)).toEqual(["내일"]);
  });

  it("says where the word ends", () => {
    expect(dueIn("회의 내일까지 준비", TODAY)).toMatchObject({ word: "내일까지", end: 7 });
    expect(dueIn("회의 내일 오후 3시에 준비", TODAY)).toMatchObject({ word: "내일 오후 3시에", end: 12 });
  });
});
