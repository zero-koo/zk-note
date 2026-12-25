import { describe, expect, it } from "vitest";
import { dueIn, dueWords } from "../due-in-title.ts";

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

  it("says where the word ends", () => {
    expect(dueIn("회의 내일까지 준비", TODAY)).toMatchObject({ word: "내일까지", end: 7 });
  });
});
