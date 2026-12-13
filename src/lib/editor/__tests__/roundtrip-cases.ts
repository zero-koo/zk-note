/**
 * The 16 cases ADR-0003 measured, carried over verbatim from the prototype
 * (commit 55bb32a). They are the durable asset of that decision: each one is
 * something that could not be settled on paper. Ordinary paragraphs are
 * deliberately absent.
 */

export interface Case {
  name: string;
  /** 이게 왜 어려운 경우인지. */
  why: string;
  markdown: string;
}

export const CASES: Case[] = [
  {
    name: "태스크 + id 주석",
    why: "§10 의 핵심 장치. 주석이 살아 돌아와야 노트 체크박스와 태스크 DB 가 이어진다",
    markdown: "- [ ] 장보기 <!-- task:abc123 -->",
  },
  {
    name: "체크된 태스크",
    why: "체크 상태와 id 가 함께 보존되는가",
    markdown: "- [x] 끝난 일 <!-- task:done42 -->",
  },
  {
    name: "태스크 여러 개",
    why: "id 가 섞이거나 첫 항목에만 붙지 않는가",
    markdown: [
      "- [ ] 첫째 <!-- task:t1 -->",
      "- [x] 둘째 <!-- task:t2 -->",
      "- [ ] 셋째 <!-- task:t3 -->",
    ].join("\n"),
  },
  {
    name: "위키링크 (한글)",
    why: "[[노트이름]] 이 링크로 파싱됐다가 원문으로 복원되는가",
    markdown: "어제 쓴 [[회의록]] 을 보자.",
  },
  {
    name: "위키링크 (공백·특수문자)",
    why: "공백이 들어간 제목에서 규칙이 깨지지 않는가",
    markdown: "[[2026년 8월 회고]] 참고.",
  },
  {
    name: "위키링크 여러 개 한 줄",
    why: "인라인 규칙이 첫 개만 먹고 마는 흔한 실패",
    markdown: "[[가]] 와 [[나]] 를 비교.",
  },
  {
    name: "링크 아닌 대괄호",
    why: "오탐. 배열 표기가 링크로 잡아먹히면 안 된다",
    markdown: "코드에서 `arr[[0]]` 같은 표기.",
  },
  {
    name: "코드블록 안의 태스크 주석",
    why: "오탐. 코드 안의 문자열이 태스크로 해석되면 데이터가 오염된다",
    markdown: ["```md", "- [ ] 예시 <!-- task:notreal -->", "```"].join("\n"),
  },
  {
    name: "코드블록 (언어 지정)",
    why: "언어 태그가 보존되는가",
    markdown: ["```ts", "const x: number = 1;", "```"].join("\n"),
  },
  {
    name: "중첩 리스트 안의 태스크",
    why: "들여쓰기가 유지되면서 id 도 남는가",
    markdown: ["- 상위", "  - [ ] 하위 <!-- task:nested1 -->"].join("\n"),
  },
  {
    name: "수식",
    why: "§10 이 약속한 $$ 형태가 문단으로 뭉개지지 않는가",
    markdown: "$$ E = mc^2 $$",
  },
  {
    name: "이미지",
    why: "첨부 URL 이 그대로 남는가",
    markdown: "![스크린샷](https://example.convex.cloud/storage/abc)",
  },
  {
    name: "표",
    why: "StarterKit 에 표가 없으면 통째로 사라진다 — 조용한 데이터 손실",
    markdown: ["| 항목 | 값 |", "| --- | --- |", "| 가 | 1 |"].join("\n"),
  },
  {
    name: "강조 + 인라인 코드",
    why: "가장 흔한 서식. 여기서 새면 나머지는 볼 것도 없다",
    markdown: "**굵게** 와 *기울임* 과 `코드`.",
  },
  {
    name: "인용 + 리스트 혼합",
    why: "블록 중첩에서 구조가 평평해지지 않는가",
    markdown: ["> 인용문", ">", "> - 항목"].join("\n"),
  },
  {
    name: "한글 + 마크다운 특수문자",
    why: "이스케이프가 덧붙어 원문이 오염되지 않는가",
    markdown: "가격은 100_000원이고 * 표시는 각주다.",
  },
];
