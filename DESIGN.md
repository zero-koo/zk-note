---
name: ZK-Note
description: 노트와 태스크가 한 곳에서 맞물리는 개인 노트 앱의 디자인 기준
colors:
  canvas: "#FFFFFF"
  sidebar: "#F7F7F8"
  surface: "#FFFFFF"
  foreground: "#1A1B1F"
  muted: "#5F6169"
  subtle: "#6F717A"
  border: "#ECECEF"
  border-strong: "#DCDDE1"
  hover: "#EFEFF2"
  selected: "#E8E8EC"
  blue: "#2563EB"
  blue-ink: "#1D4FD8"
  blue-wash: "#E8F0FE"
  on-accent: "#FFFFFF"
  warning: "#C2410C"
  success: "#15803D"
  danger: "#DC2626"
  code-bg: "#F4F4F6"
  selection: "#C9DBFD"
  syntax-keyword: "#B4235A"
  syntax-string: "#0F7B6C"
typography:
  title:
    fontFamily: "Pretendard Variable, Pretendard, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  heading:
    fontFamily: "Pretendard Variable, Pretendard, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "-0.015em"
  subheading:
    fontFamily: "Pretendard Variable, Pretendard, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.5
  body:
    fontFamily: "Pretendard Variable, Pretendard, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.7
  ui:
    fontFamily: "Pretendard Variable, Pretendard, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  title-mobile:
    fontFamily: "Pretendard Variable, Pretendard, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  caption:
    fontFamily: "Pretendard Variable, Pretendard, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.4
  label:
    fontFamily: "Pretendard Variable, Pretendard, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.5
  code:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.65
rounded:
  2xs: "2px"
  xs: "3px"
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "10px"
  full: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "7": "28px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
components:
  sidebar:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.foreground}"
    width: "248px"
  sidebar-row:
    textColor: "{colors.foreground}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    height: "28px"
    padding: "0 8px"
  sidebar-row-hover:
    backgroundColor: "{colors.hover}"
  sidebar-row-selected:
    backgroundColor: "{colors.selected}"
  breadcrumb-bar:
    backgroundColor: "{colors.canvas}"
    height: "48px"
    padding: "0 16px 0 20px"
  search-trigger:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.muted}"
    rounded: "{rounded.lg}"
    height: "30px"
    width: "240px"
  editor:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    width: "700px"
    padding: "48px 48px 120px"
  checkbox:
    backgroundColor: "{colors.canvas}"
    rounded: "{rounded.sm}"
    size: "18px"
  checkbox-done:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.on-accent}"
  note-link:
    backgroundColor: "{colors.blue-wash}"
    textColor: "{colors.blue-ink}"
    rounded: "{rounded.xs}"
    padding: "0 3px"
  note-link-unlinked:
    textColor: "{colors.muted}"
  note-link-broken:
    textColor: "{colors.danger}"
  due-chip:
    backgroundColor: "{colors.blue-wash}"
    textColor: "{colors.blue-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "1px 6px"
  task-detail:
    backgroundColor: "{colors.sidebar}"
    rounded: "{rounded.lg}"
    padding: "12px 14px"
  code-block:
    backgroundColor: "{colors.code-bg}"
    typography: "{typography.code}"
    rounded: "{rounded.lg}"
    padding: "14px 16px"
  table-header:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.muted}"
    typography: "{typography.label}"
    padding: "8px 12px"
  right-panel:
    backgroundColor: "{colors.canvas}"
    width: "272px"
    padding: "20px"
  slash-menu:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    width: "248px"
    padding: "6px"
  slash-menu-option-selected:
    backgroundColor: "{colors.hover}"
  segmented:
    backgroundColor: "{colors.sidebar}"
    rounded: "{rounded.lg}"
    padding: "3px"
  segmented-selected:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
  task-list-group:
    backgroundColor: "{colors.canvas}"
    rounded: "{rounded.xl}"
  mobile-tabbar:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.subtle}"
    height: "60px"
---

# Design System: ZK-Note

## Overview

**Creative North Star: "정돈된 작업대"**

ZK-Note 는 하루 종일 켜 두는 업무 도구다. 밝은 사무실에서 데일리 노트에 할 일을 적고, 낮 동안 태스크를 처리하며, 틈틈이 코드·표가 섞인 노트를 쓴다. 화면은 그 일을 방해하지 않는 작업대여야 한다: 중립 회색 면 두 겹(사이드바·패널 / 에디터)과 블루 한 색만으로 위치와 상태를 알려 주고, 나머지는 글이 차지한다. 이 분야의 표준(Linear·Notion 급 정돈)을 의도적으로 택했다 — 배우는 비용이 없고, 오래 봐도 피로하지 않으며, 기능이 늘어도 같은 어휘로 확장된다.

시안 비교(design/comps/, 2026-12-14)에서 오너가 C 기본형의 시각 언어와 A 의 레이아웃을 골랐다: 전체 폭 상단 바(GNB) 없음, 사이드바 + 에디터 + 우측 패널, 우측 패널은 탭 없이 세로로 쌓는다. 다크 모드는 OS 설정을 따르며 별도 토글은 두지 않는다(필요하면 나중에). 기준 시안은 `design/comps/d-final/` 이다. primary 는 처음 인디고였다가 변형 비교(`design/comps/d-final/shots/primary/`) 뒤 블루(#2563EB / #60A5FA)로 정했다 — 경고 오렌지·성공 초록과 겹치지 않고 노트 링크가 링크로 가장 잘 읽힌다.

버린 것: 리소그래프 두 잉크(A 의 색), 북클로스·세리프 다이어리(B), Tailwind 기본 회색 + 파란 accent 를 기능마다 덧댄 지금 화면.

**Key Characteristics:**
- 중립 회색 두 면 + 블루 하나. 블루는 선택·완료·노트 링크·오늘 기한에만 쓴다.
- Pretendard 한 가족, 코드만 JetBrains Mono. 크기 단계는 11 / 12 / 13 / 14 / 15 / 16 / 20 / 26 / 32.
- 촘촘한 밀도: 사이드바 줄 28px, 태스크 줄 40px, 본문 15px.
- 그림자는 떠 있는 것(팝오버·시트·선택된 세그먼트)에만. 나머지 구분은 1px 선과 면 색.
- 라이트가 주 테마, 다크는 같은 토큰의 반대편 값(OS 추종).

## Colors

중립 회색 두 겹 위에 블루 하나를 얹은 Restrained 팔레트. 모든 색은 라이트/다크 쌍이며, 제품에는 `light-dark()` 한 줄로 옮긴다(아래 구현 블록).

### Primary
- **블루** (#2563EB / 다크 #60A5FA): 체크박스 완료 면, 진행 중 표시, 진행 막대, 아바타, 포커스 링. 면으로 쓰는 색.
- **블루 위 글리프** (#FFFFFF / 다크 #0B1220): 블루 면 위의 체크·아바타 글자. 다크에서는 밝은 블루 위라 어두운 색을 쓴다.
- **블루 잉크** (#1D4FD8 / 다크 #93C2FD): 블루 면이 아닌 곳의 글자 — 노트 링크 글자, 기한 "오늘", 모바일 탭 선택. 워시 위 5.8:1 / 7.6:1.
- **블루 워시** (#E8F0FE / 다크 #172B4D): 노트 링크·기한 칩·진행 중 배지·백링크 하이라이트의 바탕.

### Neutral
- **캔버스** (#FFFFFF / #17181C): 에디터·우측 패널·태스크 목록 바탕. 글이 놓이는 면.
- **사이드바** (#F7F7F8 / #131417): 사이드바, 세그먼트 컨트롤 바탕, 태스크 상세 상자, 표 머리, 모바일 탭바.
- **서피스** (#FFFFFF / #1F2025): 떠 있는 것 — 슬래시 메뉴, 선택된 세그먼트.
- **전경** (#1A1B1F / #E8E9EC): 본문과 제목.
- **흐림** (#5F6169 / #A0A2AA): 보조 글자(메타, 표 머리, 브레드크럼, 백링크 미리보기).
- **옅음** (#6F717A / #8A8C95): 아이콘, 개수, 섹션 제목, 완료된 태스크 글자. 사이드바 위에서도 4.5:1.
- **선** (#ECECEF / #26272D), **진한 선** (#DCDDE1 / #33353C): 면 구분과 입력·체크박스 테두리.
- **호버** (#EFEFF2 / #24252B), **선택** (#E8E8EC / #2B2C33): 줄의 상태.
- **코드 바탕** (#F4F4F6 / #212228), **선택 영역** (#C9DBFD / #1E3A6E).

### 상태
- **경고 오렌지** (#C2410C / #F59E6B): 기한 지남(그룹 제목과 날짜 글자)과 태스크 줄의 "막힘" 표시에만.
- **성공 초록** (#15803D / #6EE7A0): 표 안 "완료" 배지.
- **위험 빨강** (#DC2626 / #F87171): 깨진 노트 링크, 오류 문구.
- **문법 강조**: 키워드 #B4235A / #F38BB3, 문자열·숫자 #0F7B6C / #5FD3C0, 함수 = 블루 잉크, 주석 = 옅음.

### Named Rules
**The One Accent Rule.** 블루 말고 다른 색은 상태(경고·성공·위험)와 코드 문법에만 쓴다. 장식용 색, 폴더별 색, 그라데이션은 없다.

**The Same Token Both Sides Rule.** 새 색은 반드시 라이트/다크 쌍으로 추가하고, 다크 값은 "어둡게 만든 라이트"가 아니라 그 바탕에서 같은 대비를 내는 값으로 고른다.

### 구현 (src/styles/globals.css 의 `@theme`)

지금 globals.css 와 같은 방식(`light-dark()` + `color-scheme`)이라 이름과 값만 바꾸면 Tailwind 유틸리티(`bg-canvas`, `text-muted`, `border-border-strong` …)가 생긴다. `:root { color-scheme: light dark; }` 만 두고 `.dark`/`.light` 토글 클래스는 쓰지 않는다(OS 추종).

```css
@theme {
  --color-canvas: light-dark(#FFFFFF, #17181C);
  --color-sidebar: light-dark(#F7F7F8, #131417);
  --color-surface: light-dark(#FFFFFF, #1F2025);
  --color-foreground: light-dark(#1A1B1F, #E8E9EC);
  --color-muted: light-dark(#5F6169, #A0A2AA);
  --color-subtle: light-dark(#6F717A, #8A8C95);
  --color-border: light-dark(#ECECEF, #26272D);
  --color-border-strong: light-dark(#DCDDE1, #33353C);
  --color-hover: light-dark(#EFEFF2, #24252B);
  --color-selected: light-dark(#E8E8EC, #2B2C33);
  --color-accent: light-dark(#2563EB, #60A5FA);
  --color-accent-fg: light-dark(#1D4FD8, #93C2FD);
  --color-accent-subtle: light-dark(#E8F0FE, #172B4D);
  --color-on-accent: light-dark(#FFFFFF, #0B1220);
  --color-warning: light-dark(#C2410C, #F59E6B);
  --color-success: light-dark(#15803D, #6EE7A0);
  --color-danger: light-dark(#DC2626, #F87171);
  --color-code-bg: light-dark(#F4F4F6, #212228);
  --color-selection: light-dark(#C9DBFD, #1E3A6E);
  --color-syntax-keyword: light-dark(#B4235A, #F38BB3);
  --color-syntax-string: light-dark(#0F7B6C, #5FD3C0);

  --font-sans: "Pretendard Variable", Pretendard, system-ui, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;

  --radius-2xs: 2px; --radius-xs: 3px; --radius-sm: 4px; --radius-md: 6px; --radius-lg: 8px; --radius-xl: 10px;
  --shadow-segment: 0 1px 2px rgb(0 0 0 / .08);
  --shadow-popover: 0 16px 40px -12px rgb(15 15 30 / .25), 0 2px 6px rgb(15 15 30 / .06);
  --shadow-sheet: 0 -8px 24px -12px rgb(15 15 30 / .18), 0 -2px 6px rgb(15 15 30 / .06);
}
:root { --sidebar-width: 248px; --panel-width: 272px; --editor-measure: 700px; --tabbar-height: 60px; --sheet-max-height: 46dvh; color-scheme: light dark; }
```

간격은 Tailwind 기본 4px 단위(`p-1`=4px … `p-12`=48px)를 그대로 쓴다. 지금 globals.css 의 `--color-accent`·`--color-surface`·`--color-sidebar` 등은 이름이 같으므로 값만 바뀐다. `surface-subtle`/`surface-muted` 는 `sidebar`/`hover` 로, `accent-hover` 는 지운다(호버는 면 색으로 표시).

## Typography

**UI·본문 글꼴:** Pretendard Variable (fallback system-ui). 한글과 라틴의 굵기·폭이 고르고, 한 가족으로 제목부터 라벨까지 해결한다.
**코드 글꼴:** JetBrains Mono. 코드블록과 인라인 코드에만 쓰고 "기술적 느낌" 장식으로 쓰지 않는다.

### Hierarchy
- **Title** (700, 32px, 1.25, -0.025em): 노트 제목, 화면 제목("태스크"). 모바일은 **Title Mobile** 26px.
- **Heading** (700, 20px, 1.4, -0.015em): 본문 h2. 위 36px, 아래 14px.
- **Subheading** (600, 16px, 1.5): 본문 h3. 위 28px.
- **Body** (400, 15px, 1.7): 노트 본문. 줄 길이 최대 700px(한글 약 45자, 라틴 약 80자).
- **UI** (400–600, 14px, 1.5): 사이드바 줄, 태스크 줄 제목, 표, 메뉴.
- **Small** (400, 13px): 브레드크럼, 메타, 우측 패널 목록, 백링크 미리보기.
- **Caption** (500, 11px): 개수, kbd, 언어 표시, 모바일 탭 라벨, "준비 중".
- **Label** (600, 12px): 섹션 제목(데일리 노트·노트·백링크), 표 머리, 기한 칩, 배지. 대문자 변환·자간 확대 없음.
- **Code** (400, 13px, 1.65): 코드블록. 인라인 코드는 본문의 0.86em.

**The Fixed Scale Rule.** 크기는 위 단계만 쓰고 fluid(clamp) 크기는 쓰지 않는다. 숫자(개수·날짜·진행)는 `tabular-nums`.

## Layout

**구성 (ARCHITECTURE §7):** 사이드바 248px | 에디터(flex 1) | 우측 패널 272px. 전체 폭 상단 바(GNB)는 없다. 에디터 위 48px 브레드크럼 줄이 화면 제목, 검색 ⌘K(240px), 저장 상태, 우측 패널 토글을 가진다. 사이드바와 우측 패널은 각각 접을 수 있다(사이드바 머리의 토글, 브레드크럼 줄의 토글).

- **사이드바** 위에서부터: 브랜드 줄(48px, 접기 버튼) → 주요 화면(오늘·태스크·프로젝트·캘린더) → 데일리 노트(최근 4~5개, 태스크 완료 수) → 노트(폴더 트리, 스크롤) → 계정 줄.
- **에디터:** 본문 최대 700px 가운데 정렬, 안쪽 여백 48px(위) 48px(좌우) 120px(아래). 태스크 접기 버튼은 체크박스 왼쪽 28px 여백에 걸린다.
- **우측 패널:** 탭 없이 세로로 쌓는다 — 이 노트의 태스크(진행 막대 + 남은 태스크) → 백링크 → 아웃라인. 섹션 간 28px.
- **태스크 목록 화면:** 우측 패널 없이 목록이 700px 폭. 제목 줄 = "태스크"(32px) + 오른쪽 휴지통 링크, 그 아래 "N개 남음"(13px 흐림). 세그먼트(전체·초안·할 일·진행 중·리뷰 중·완료·안 하기로 함) + 필터 칩(기한·노트·프로젝트·종류), 새 태스크 줄, 기한 묶음(지난 기한·오늘·이번 주·날짜 없음·닫힘 접힘)별 테두리 상자.
- **태스크 화면** (`/tasks/$taskId`, ADR-0018): 태스크 목록과 같은 700px 폭, 우측 패널 없음. 브레드크럼 "태스크 / #번호 제목", 모바일 하단 탭은 태스크.
- **프로젝트 목록·상세** (`/projects`, `/projects/$projectId`, ADR-0022): 태스크 목록과 같은 700px 폭, 우측 패널 없음. 상세 브레드크럼 "프로젝트 / 이름", 모바일 하단 탭은 태스크. 모바일에서는 메뉴(사이드바)의 "프로젝트"로 들어간다.
- **휴지통 화면** (`/tasks/trash`, ADR-0017): 태스크 목록과 같은 700px 폭, 우측 패널 없음. 브레드크럼 "태스크 / 휴지통", 모바일 하단 탭은 태스크.
- **간격 리듬:** 4px 단위. 묶음 안 2–8px, 묶음 사이 24–28px, 제목 위가 아래보다 넓다.
- **반응형:** 760px 이하에서 사이드바·우측 패널을 숨기고 하단 탭(오늘·노트·태스크·검색, 60px)을 띄운다. 브레드크럼 줄은 메뉴 버튼 + 제목 + 검색 아이콘. 백링크는 노트 끝 접이식 줄로 내려오고 슬래시 메뉴는 같은 모양. 태스크 줄과 프로젝트 줄은 화면이 아니라 줄의 폭이 560px 이하면 두 줄(제목·기한 / 출처 노트)로 접힌다(`narrow:`). 사이드바가 열린 태블릿은 목록이 휴대폰만큼 좁다. 1280px 미만에서는 우측 패널을 기본으로 접고, 창을 넓히면 다시 연다(사용자가 직접 여닫았으면 그대로 둔다).

## Elevation & Depth

평평한 면 두 겹(사이드바 #F7F7F8 / 캔버스 #FFFFFF)과 1px 선으로 구조를 나누고, 그림자는 위에 떠 있는 것에만 쓴다.

**Shadow Vocabulary**
- **segment** (`0 1px 2px rgb(0 0 0 / .08)` + `0 0 0 1px` 선 색): 세그먼트 컨트롤의 선택된 칸.
- **popover** (`0 16px 40px -12px rgb(15 15 30 / .25), 0 2px 6px rgb(15 15 30 / .06)`): 슬래시 메뉴, ⌘K 팔레트, 노트 링크 선택기, 드롭다운, 확인 대화상자, 툴팁.
- **sheet** (`0 -8px 24px -12px rgb(15 15 30 / .18), 0 -2px 6px rgb(15 15 30 / .06)`): 아래에서 올라오는 시트. 위로 드리운다.

**The Flat Unless Floating Rule.** 카드·목록·패널에는 그림자를 넣지 않는다. 떠서 다른 내용을 가리는 것만 그림자를 가진다.

## Shapes

- 반경: 2px(진행 막대 칸, 진행 중 체크박스 안 네모), 3px(노트 링크 바탕, 작은 체크박스), 4px(칩·배지·인라인 코드·kbd·체크박스), 6px(줄·아이콘 버튼), 8px(입력·메뉴·코드블록·태스크 상세·세그먼트), 10px(태스크 묶음 상자), 999px(상태 배지 pill·아바타).
- 선: 1px 고정. 체크박스 테두리만 1.5px. 점선(1px dashed)은 "아직 연결되지 않은 노트 링크", 필터 칩(값 없음), 초안 체크박스(1.5px)에만.
- 한쪽 면에만 두는 굵은 막대(left border accent)는 쓰지 않는다.

## Components

### 사이드바 · 폴더 트리
조용한 2차 면. 줄 28px, 좌우 8px, 반경 6px, 깊이마다 14px 들여쓰기. 아이콘 16px(옅음) + 이름(전경) + 오른쪽 개수(옅음, 11px). 상태: 호버 = 호버 면, 현재 화면/노트 = 선택 면 + 600 굵기, 포커스 = 2px 블루 링(offset 2px). 폴더는 셰브런(14px)으로 펼침/접힘. 이름 바꾸기는 줄 안 입력으로, 이동은 드래그와 "이동" 피커 둘 다(키보드 경로 유지). 섹션 제목은 Label + 오른쪽 아이콘 버튼(22px)들.

### 브레드크럼 줄 · 검색 ⌘K
높이 48px, 아래 1px 선. 왼쪽 "상위 / **현재**"(13px). 오른쪽 검색 트리거(240×30, 사이드바 면, 진한 선, 반경 8px, 돋보기 + "검색" + `⌘K` kbd) → 저장 상태(12px 옅음: 저장됨 / 저장 중… / 오프라인) → 우측 패널 토글(28px 아이콘 버튼, 켜짐 = 선택 면). ⌘K 를 누르면 popover 그림자의 팔레트(폭 560px, 화면 위 20%)가 뜬다 — 노트·태스크·명령을 한 목록으로.

### 에디터 본문
제목(Title) 아래 메타 줄: "데일리 노트" 배지(코드 바탕, 4px) + "태스크 1/4 완료" + "수정 10:58". 본문은 Body, 블록 사이 14px.

### 체크박스 (태스크 6상태, ADR-0018)
18px 네모, 반경 4px, 1.5px 진한 선 테두리, 캔버스 바탕. 노트에서 체크박스가 담는 것은 닫힘뿐이라(체크 = 완료·안 하기로 함) 초안·진행 중·리뷰 중·안 하기로 함은 태스크에서 읽어 덧그린다. 모양은 `StatusBox`(목록·화면·메뉴)와 globals.css 의 `li[data-status]`(노트) 두 곳이 같게 그린다.
- **초안:** 진한 선 1.5px 점선, 빈 상자. 아직 착수할 수 없는 일.
- **할 일:** 빈 상자.
- **진행 중:** 블루 테두리 + 가운데 50% 크기 블루 네모(반경 2px).
- **리뷰 중:** 블루 면 + 가운데 40% 크기 캔버스 네모(반경 2px). 진행 중을 뒤집은 모양이라 "거의 끝남"으로 읽힌다.
- **완료:** 블루 면 + 블루 위 글리프 색 체크(2px 선, 라이트 흰색 / 다크 #0B1220). 제목은 옅음 + 취소선.
- **안 하기로 함:** 옅음 면 + 캔버스 색 X. 체크된 상자지만 블루가 아니라 완료와 구분된다. 제목은 완료처럼 옅음 + 취소선.
- **삭제된 태스크** (휴지통, ADR-0017): 노트 본문에만 나온다. 상자는 위 여섯 상태 그대로 50% 불투명도, 줄 글자와 상세는 옅음. 줄 글자 뒤에 "삭제된 태스크" 칩(Label 12px, 흐림 글자, 코드 바탕, 1px 6px, 반경 4px, 왼쪽 8px)을 붙여 터치에서도 보인다. 호버하면 "삭제된 태스크 · 휴지통에서 복원할 수 있습니다"가 뜨고, 체크·상태 메뉴·⌘⇧↵·글자 편집을 받지 않는다(상자 위 커서 not-allowed). 상세가 없으면 상세 토글도 숨긴다.
- 호버: 테두리 블루. 포커스: 블루 링. 하위 태스크는 15px, 우측 패널 요약·선택기·태스크 칩·캘린더 칸은 12px(`size="sm"`).
- **기한 칩:** Label 12px, 1px 6px, 반경 4px. 오늘 = 블루 워시 + 블루 잉크, 지난 기한 = 경고 오렌지 글자, 그 밖은 흐림 글자.
- **상태 메뉴:** 초안 / 할 일 / 진행 중 / 리뷰 중 / 완료 / 안 하기로 함을 고르는 메뉴. 메뉴의 안 하기로 함은 사유 "안 하기로 함"으로 닫는다. 중복으로 닫기는 태스크 화면의 상태 메뉴에만 있다. 각 줄 앞에 그 상태의 체크박스, 고른 상태 끝에 블루 체크. 노트 본문에서는 체크박스를 오른쪽 클릭하거나 길게 눌러 열고, 진행 중 줄 끝에 단축키(⌘⇧↵ / Ctrl+Shift+Enter, 흐림 mono 11px)를 보인다. 커서가 체크박스 줄에 있으면 이 단축키로 진행 중과 할 일을 오간다. 태스크 목록과 우측 패널에서는 줄의 ⋯ 버튼이나 오른쪽 클릭으로 연다.
- **상세 토글:** 체크박스 왼쪽 여백의 셰브런. 상세가 있으면 흐림, 없으면 호버 때만 보인다. 펼친 상세는 사이드바 면 + 1px 선 + 반경 8px 상자(12px 14px), 노트처럼 편집된다.

### 노트 링크
블루 워시 바탕 + 블루 잉크 글자, 좌우 3px, 반경 3px, 밑줄 없음. 호버 = 밑줄. 상태: 연결되지 않음 = 바탕 없이 흐림 글자 + 1px 점선 밑줄, 깨짐 = 위험 빨강 + 취소선.

### 표
UI 14px, 칸마다 1px 선 격자, 칸 여백 8px 12px. 머리 = 사이드바 면 + Label(흐림). 숫자 열 오른쪽 정렬 + tabular-nums. 상태 배지 = pill 12px(완료 성공 초록 14% 바탕, 진행 중 블루 워시, 대기 코드 바탕).

### 코드블록
코드 바탕, 반경 8px, 14px 16px, Code 13px. 오른쪽 위 언어 표시(11px 옅음). 강조는 문법 색 토큰만. 선 없음.

### 우측 패널
캔버스 바탕, 왼쪽 1px 선, 20px 여백, 섹션 간 28px, 섹션 제목 = Label(옅음) + 개수.
- **이 노트의 태스크:** 6px 진행 막대(닫힘 = 블루, 진행 중·리뷰 중 = 블루 45%, 남음 = 선 색, 칸 사이 2px) + 남은 태스크 목록(12px 체크박스 + 13px 제목). 완료한 것은 숨긴다.
- **백링크:** 노트 아이콘 + 제목(13px 600) + 두 줄 미리보기(13px 흐림, 이 노트를 가리키는 부분은 블루 워시 강조). 개수 0이면 "아직 이 노트를 가리키는 노트가 없습니다".
- **아웃라인:** h2/h3 목록, h3 는 14px 더 들여씀. 현재 보고 있는 제목 = 선택 면 + 600.

### 슬래시 메뉴
줄 앞에서 `/` 를 치면 커서 아래 4px 에 뜬다. 폭 248px, 서피스 + 진한 선 + popover 그림자, 반경 8px, 안쪽 6px. 머리 "블록 삽입"(11px 옅음). 항목 32px: 아이콘(흐림) + 이름 + 오른쪽 단축 표기(mono 11px 옅음). 선택 = 호버 면. 순서: 태스크, 데일리 노트 링크, 노트 링크, 코드블록, 표, 수식, 이미지. 입력하면 걸러진다.

### 세그먼트 · 필터 칩
세그먼트: 사이드바 면 3px 안쪽, 칸 28px, 좌우 12px, 선택 칸 = 서피스 + segment 그림자 + 600. 칸 이름은 줄바꿈하지 않는다. 모바일에서는 칸이 한 줄을 나눠 채우고 좌우 8px, 칸이 다 들어가지 않으면(일곱 칸일 때) 줄이 가로로 스크롤된다. 필터 칩: 30px, 1px 점선(값 없음) / 실선 + 값 표시(적용됨).

### 태스크 목록 줄
묶음 제목(Label + 개수, 지난 기한은 경고 오렌지) 아래 1px 선 상자(반경 10px). 줄 40px 격자: 접기 20px · 체크박스 18px · 제목 칸 · 출처 노트 칩(코드 바탕, 아이콘 + 이름, 데일리면 달력 아이콘, 없으면 "노트 없음") · 기한(64px, 오른쪽 정렬) · 열기 22px · ⋯ 22px. 펼친 줄은 상세 상자를 들여 보여 준다. 전체 세그먼트에서 맨 아래 닫힘 묶음(완료 + 안 하기로 함)은 접힌 채 개수만. 완료·안 하기로 함 세그먼트에서는 그 상태의 이름으로 펼쳐 보인다.
- **제목 칸:** 번호가 있으면 `#12`(13px 옅음 tabular-nums, 누르면 태스크 화면) · 제목(14px, 말줄임, 누르면 제목 고치기) · 표시들(사이 8px, 모두 12px):
  - **종류:** 흐림 글자, 1px 진한 선, 반경 4px, 0 5px. "버그".
  - **막힘:** 경고 오렌지 600 + ban 아이콘 14px. 닫히지 않았고 휴지통에도 없는 선행 작업이 하나라도 있을 때, 닫히지 않은 줄에만.
  - **하위 진행:** 옅음 tabular-nums "하위 2/5"(닫힘/전체). 하위 태스크가 있을 때만.
  - **안 하기로 한 사유:** 코드 바탕 + 흐림 글자, 1px 6px, 반경 4px. "안 하기로 함" 또는 "중복". 안 하기로 함 줄에만.
- **하위 태스크 접기:** 상위가 지금 보기(세그먼트·필터)에 있으면 하위는 제 줄을 차지하지 않고 상위 줄의 하위 진행으로만 보인다. 상위가 걸러져 안 보이면 제 줄로 나온다. 하위가 모두 닫혀도 상위는 그대로다(ADR-0018).
- **티켓의 하위 태스크:** 프로젝트를 따라가는 하위(ADR-0018)인데 상위가 지금 보기에 없으면 맨 아래 "티켓의 하위 태스크 N" 묶음에 접힌다(닫힘 묶음과 같은 모양). 기한이 있거나 상위와 다른 노트에서 만든 것은 제 줄로 나온다.
- **세그먼트:** 상태마다 한 칸이다. 초안·리뷰 중·안 하기로 함은 그 상태의 태스크가 있을 때(또는 고른 동안)만 보인다. 완료 세그먼트는 완료만, 안 하기로 함 세그먼트는 안 하기로 함만 담는다(줄의 "안 하기로 함"·"중복" 표시가 사유를 가른다).
- **필터 칩:** 기한 · 노트 · 프로젝트(hash 아이콘, 프로젝트 이름 + "프로젝트 없음". 보관한 것은 빠진다. 하위 태스크는 따라가는 프로젝트로 거른다) · 종류(tag 아이콘, 다섯 종류 + "종류 없음"). 줄이 모자라면 칩 묶음이 다음 줄로 넘어간다.
- **열기:** 줄 끝 ⋯ 앞의 열기 아이콘 버튼(arrowUpRight, ⋯ 와 같이 호버·포커스 때, 터치는 늘)과 줄 메뉴의 "열기"가 태스크 화면을 연다.
- **새 태스크 줄:** 묶음 상자 위 40px, 1px 선 + 반경 8px. 접기 칸을 비우고 체크박스 칸에 + 아이콘(14px 옅음), 입력 14px(자리표시 "새 태스크", 옅음). 포커스 = 상자에 2px 블루 링. Enter 로 만들고 비운다. 고른 세그먼트·필터를 새 태스크에 채운다. 프로젝트 필터가 프로젝트 하나를 고르면 새 태스크는 그 프로젝트에 들어가 번호를 받고, 종류 필터가 고른 종류도 받는다.
- **줄 메뉴:** ⋯ 버튼(호버·포커스 때, 터치는 늘)과 오른쪽 클릭이 같은 메뉴. 상태 여섯, 구분선, "열기", "제목 고치기", 끝에 "휴지통으로 옮기기"(휴지통 아이콘, 위험 빨강).
- **확인 대화상자:** 체크박스를 가진 노트가 있을 때만 묻는다(없으면 바로 옮긴다). 가운데 400px(모바일 좌우 16px), 서피스 + 진한 선 + popover 그림자, 반경 8px, 안쪽 20px, 바탕 가림 없음. 제목 15px 600, 설명 13px 흐림("노트 N곳에 … 30일 뒤에는 완전히 지워집니다"). 오른쪽 아래 버튼 30px: 취소(진한 선) · 휴지통으로 옮기기(위험 빨강 선·글자, 600).

### 태스크 화면
태스크 하나를 이슈처럼 보는 화면(ADR-0018). 700px 한 단, 위에서부터 사이 28px.
- **돌아가기:** 맨 위 "‹ 태스크"(28px, 13px 흐림, 호버 = 호버 면). 모바일 브레드크럼에는 상위가 없어서 이 줄이 돌아가는 길이다.
- **머리:** 체크박스 18px(누르면 닫기·다시 열기) + 제목(Title 32px, 모바일 26px). 제목은 제자리 입력이라 줄이 넘치면 높이가 늘고, Enter·포커스를 잃으면 저장, Esc 는 되돌린다. 아래 메타 줄(13px 흐림, 체크박스 폭만큼 들여씀): `#12` · 프로젝트 이름, 둘 다 없으면 "프로젝트 없음". 휴지통에 있는 태스크면 맨 위에 사이드바 면 상자 "휴지통에 있는 태스크입니다." + 복원.
- **속성:** 줄마다 라벨 칸 96px(13px 흐림) + 값 칸, 줄 높이 32px 이상, 줄 사이 4px. 값은 28px 단추(13px, 반경 6px, 호버 = 호버 면, 비었으면 "없음" 옅음)로 고친다. 모바일은 라벨이 값 위로 올라간다(12px 600).
  - **상태:** 12px 상자 + 상태 이름(안 하기로 함이 중복이면 "중복") + 셰브런. 메뉴 = 여섯 상태, 구분선, "중복으로 닫기…"(태스크 선택기로 원본을 고르면 안 하기로 함·중복으로 닫는다). 옆에 중복 원본 칩, 닫혔으면 "2시간 전 닫음"(12px 옅음, 호버하면 정확한 시각).
  - **프로젝트:** hash 아이콘 + 이름. 선택기 = 보관하지 않은 프로젝트 목록 + "프로젝트에서 빼기" + 맨 끝에 늘 "새 프로젝트 만들기…"(+ 아이콘). 누르면 입력 자리표시가 "새 프로젝트 이름"으로 바뀌고 적은 이름으로 만든다. 처음부터 없는 이름을 적어도 "새 프로젝트 “이름” 만들기"가 나온다. 이미 쓰는 이름이면 13px 위험 빨강으로 알린다. 상위의 프로젝트를 따라가면 이름이 흐림이고 옆에 "상위 태스크의 프로젝트를 따릅니다". 옆에 "옮기면 그 프로젝트의 다음 번호를 받습니다"(12px 옅음).
  - **종류:** tag 아이콘 + 이름. 다섯 종류 라디오 메뉴 + "종류 없음".
  - **상위:** 태스크 칩 + "상위 바꾸기"(없으면 "상위 고르기") + X(상위 풀기). 선택기는 자기와 자기 아래 태스크를 빼고 보인다.
  - **선행 작업:** 태스크 칩 목록, 줄마다 X(빼기). 아래 "+ 선행 작업 추가".
  - **링크:** 줄마다 종류 아이콘(PR·브랜치·커밋은 git 아이콘, 그 밖은 링크) + 이름(600, 주소에서 읽음: "PR #75", "이슈 #71", "브랜치 main", "커밋 6491db0", 그 밖은 호스트) + 제목(흐림) + X. 누르면 앱 밖 브라우저로 연다. "+ 링크 추가"는 제자리 폼(주소 · 제목(선택) · 추가 · 취소, 입력 30px). 주소는 http·https 만 받는다. 그 밖(맨 브랜치 이름 "main" 등)은 폼 아래 12px 위험 빨강으로 "http:// 나 https:// 로 시작하는 주소만 넣을 수 있습니다. 브랜치는 GitHub 의 브랜치 주소로 넣어 주세요." 하고 고칠 때까지 저장하지 않는다.
  - **만든 이:** 이름(14px) + 만든 시각(12px 옅음, "2026년 12월 21일 20:33"). 앱에서 만들었으면 "나", 에이전트가 만들었으면 그 API 토큰 이름(ADR-0020). 고칠 수 없다.
- **태스크 칩:** 28px, 12px 상자 + `#번호`(옅음) + 제목(13px, 닫혔거나 휴지통이면 옅음) + 휴지통이면 "휴지통"(12px 옅음). 누르면 그 태스크 화면.
- **태스크 선택기:** popover 그림자의 Command(폭 380px, 모바일 좌우 16px 안). 입력 "제목이나 #번호로 찾기", 열린 태스크 먼저. 줄 = 12px 상자 · `#번호` · 제목(닫혔으면 옅음) · 오른쪽 프로젝트 이름(12px 옅음).
- **하위 태스크:** 섹션 제목(Label) + "닫힘/전체". 6px 진행 막대(닫힘 = 블루, 남음 = 선 색) 아래 1px 선 상자(반경 10px), 줄 40px = 체크박스 18px + `#번호` + 제목 링크. 없으면 "상세에 체크박스를 적으면 하위 태스크가 됩니다."(13px 옅음).
- **상세:** 태스크 상세 상자(사이드바 면, 1px 선, 반경 8px, 12px 14px)에 노트처럼 편집한다.
- **타임라인:** 오래된 것부터. 상태 변경 = 한 줄(13px 흐림): 12px 상자(바뀐 상태) · 작성자(600 전경) · "상태를 진행 중 → 완료로 바꿈" · 시각. 댓글 = 1px 선 상자(반경 8px, 10px 14px): 작성자(13px 600) · 시각 · 오른쪽 지우기(휴지통 아이콘, 호버 때, 터치는 늘, 앱에서 쓴 댓글에만) / 본문 14px(줄바꿈 유지). 작성자는 비었으면 "나", 아니면 그 이름(#72 의 MCP 토큰 이름). 시각은 "방금 / N분 전 / N시간 전 / N일 전", 일주일이 넘으면 "12월 3일"(다른 해면 연도까지), 호버하면 정확한 시각.
- **댓글 입력:** 1px 선 상자(포커스 = 블루 선), 세 줄 textarea(자리표시 "댓글 남기기"), 오른쪽 아래 단축키 표시(⌘↵ / Ctrl+Enter, 11px 옅음) + "댓글 달기"(28px, 진한 선, 600, 비면 비활성). ⌘↵ 로도 단다.

### 프로젝트
- **목록:** 제목 "프로젝트"(32px) + 설명 13px 흐림. 만들기 폼은 설정의 발급 폼과 같은 모양(입력 30px + "만들기"), 같은 이름이 있으면 아래 13px 위험 빨강. 최근 활동 순으로 1px 선 상자(반경 10px) 하나, 보관한 것은 아래 접힌 "보관한 프로젝트 N" 묶음.
- **줄:** 40px. hash 아이콘 + 이름(14px) · 상태별 수(12px 상자 + 12px 흐림 숫자, 0 은 뺀다) · "N개 열림"(12px 흐림) · 최근 활동(12px 옅음, 호버하면 정확한 시각) · ⋯. 좁으면 두 줄: 이름·열림·⋯ / 상태별 수·최근 활동.
- **메뉴:** 이름 바꾸기 · 보관(보관 해제) · 구분선 · 지우기(위험 빨강). 상세 제목 오른쪽의 ⋯(28px)도 같다. 보관은 묻지 않는다.
- **이름 바꾸기·지우기 창:** 태스크 목록의 확인 대화상자와 같은 모양. 이름 바꾸기 = 입력 30px + 옛 `이름#번호` 로는 찾지 못한다는 설명. 지우기 = 태스크가 남았으면 라디오 셋(14px + 12px 흐림 설명, 라디오는 블루): 다른 프로젝트로 옮기기(고르면 아래 프로젝트 고르기 30px) · 프로젝트 없이 두기 · 함께 휴지통으로 보내기. 고르기 전에는 "프로젝트 지우기"가 비활성. 상한(1000개)을 넘으면 선택지 대신 이유를 알리고 비활성.
- **상세:** "‹ 프로젝트" + 이름(Title) + "열린 태스크 N개". 태스크 목록과 같은 세그먼트·칩(종류, 막힘은 누르면 켜지는 칩)·새 태스크 줄·태스크 줄. 번호 순으로 "열림", 접힌 "닫힘". 번호가 있는 하위 티켓도 접지 않고 제 줄로 나온다. 보관 중이면 맨 위에 휴지통의 태스크와 같은 상자(안내 + 보관 해제)가 있고 새 태스크 줄이 없다.

### 설정
계정 줄의 ⋯ 메뉴 맨 위 "설정"(sliders 아이콘)이 연다. 700px 한 단, 제목 "설정"(32px) 아래 32px.
- **API 토큰:** 섹션 제목 18px 600 + 설명 13px 흐림. 아래 "MCP 주소" 복사 줄(사이드바 면, 반경 6px, 라벨 12px 옅음 · 주소 12px 고정폭 말줄임 · 복사 아이콘 버튼 22px, 누르면 체크).
- **발급 폼:** 입력 30px(자리표시 "이름 (예: 워커)", 40자까지) + "발급"(30px, 진한 선, 비면 비활성). 같은 이름이 있으면 폼 아래 13px 위험 빨강으로 알린다.
- **발급 직후 상자:** 1px 블루 선, 반경 8px, 12px 14px. "「이름」 토큰을 발급했습니다"(14px 600) + "이 화면을 떠나면 다시 볼 수 없습니다…"(13px 흐림), 토큰 복사 줄, Claude Code 명령 복사 줄, 오른쪽 아래 "다 복사했습니다"(닫기). 토큰은 이 상자에만 한 번 보인다.
- **목록:** 1px 선 상자(반경 10px), 줄 40px = 이름(14px, 말줄임) · "YYYY. M. D. 발급"(12px 옅음) · 폐기(30px, 위험 빨강 선·글자). 비면 "발급한 토큰이 없습니다."(14px 흐림).
- **폐기 확인:** 태스크 목록의 확인 대화상자와 같은 모양. 제목 "「이름」 토큰을 폐기할까요?", 설명 "이 토큰을 쓰는 에이전트는 바로 거절됩니다…", 취소 · 폐기(위험 빨강, 600).

### 휴지통
제목 줄의 휴지통 링크: 28px, 휴지통 아이콘(14px 옅음) + "휴지통"(13px 흐림) + 개수(비면 없음). 호버 = 호버 면 + 전경 글자.
- **화면:** 제목 "휴지통"(32px) + "지운 태스크는 30일 동안 여기 있다가 완전히 지워집니다."(13px 흐림). 최근에 지운 것부터, 1px 선 상자(반경 10px) 하나. 비면 "휴지통이 비어 있습니다."(14px 흐림).
- **줄:** 40px 격자: 상태 상자 18px(누를 수 없음) · 제목(14px 흐림, 말줄임) · "N일 뒤 완전 삭제"(12px 옅음, tabular-nums, 하루 안이면 "곧 완전 삭제") · 복원(28px, 진한 선, 13px). 복원하면 줄이 바로 빠지고 노트의 체크박스도 바로 돌아온다.
- **모바일:** 줄이 두 줄로 접힌다. 윗줄 상태 상자 · 제목(줄바꿈) · 복원, 아랫줄 제목 아래 남은 날짜.

### 캘린더
월간 뷰(issue #51, #81). 기준 시안은 `design/comps/calendar/` 의 A. 제목 줄 = "2026년 12월"(Heading 20px) + 오른쪽 "오늘"(28px, 진한 선, 반경 6px, 13px) · 이전/다음 달 아이콘 버튼. 격자는 1px 선 상자(반경 10px), 일요일부터 6주 42칸으로 달마다 높이가 같다. 요일 머리 = 사이드바 면 + Label(흐림). 본문 폭 제한 없이 가운데 면을 채운다(여백 24px 32px 32px, 모바일 16px 12px 24px).
- **날짜:** 13px tabular-nums, 이번 달 = 전경 500, 앞뒤 달 = 옅음. 오늘 = 22px 블루 원 안에 블루 위 글리프 색 700. 지난 날에 남은 태스크가 있으면 경고 오렌지 700. 데일리 노트가 있으면 `file` 아이콘 13px(옅음, 모바일 11px).
- **제목이 보이는 칸:** 칸 너비 88px(격자 616px) 이상이고 모바일이 아닐 때. 줄 높이는 104px 이상이고 남는 높이를 여섯 주가 나눈다. 안쪽 6px 8px 8px. 열린 태스크를 리뷰 중 · 진행 중 · 할 일 · 초안 순으로 세 줄까지(12px 상자 + 12px 제목, 말줄임). 넷 이상이거나 닫힌 것이 있으면 두 줄만 보이고 칸 아래에 11px 500 옅음(선택한 날은 흐림)으로 "+2개 더 · 닫힘 1". 모두 닫은 날은 "✓ 모두 닫음 3"만. 제목에 마우스를 올리면 전체 제목이 툴팁으로 뜬다.
- **표시만 보이는 칸:** 그보다 좁거나 모바일일 때. 높이 52px, 가운데 정렬, 날짜 아래 상태 표시를 닫힌 것까지 네 개.
- **상태 표시:** 체크박스 여섯 모양을 9px(모바일 7px)로 줄인 것. 체크·X 는 그리지 않고, 할 일·초안의 테두리는 작아도 보이게 옅음 색이다. 모바일에서는 테두리가 1.25px 이고 가운데 네모도 뺀다.
- **상태:** 선택한 날 = 선택 면, 호버 = 호버 면, 포커스 = 2px 블루 링(안쪽).
- **동작:** 누르기 = 그날을 고른다(URL `?d=`, 캘린더에 머문다). 더블클릭·Enter = 그날 데일리 노트(없으면 만들어 연다). 화살표 = 하루/한 주, PageUp·PageDown = 한 달.
- **선택한 날:** 우측 패널에, 패널이 접혀 있거나 모바일이면 시트에 위에서부터 날짜(16px 600) + 오늘이면 "오늘" 칩 → 데일리 노트 카드 → "이날이 기한인 태스크 4/5 남음" → 새 태스크 줄.
  - **데일리 노트 카드:** 사이드바 면, 1px 선, 반경 8px, 10px 12px. 달력 아이콘 + "데일리 노트"(13px 600, 없으면 "데일리 노트 만들기") + 본문 앞부분 두 줄(13px 흐림, 체크박스는 태스크 제목으로) + 셰브런. 호버 = 진한 선. 누르면 노트를 연다.
  - **태스크 줄:** 18px 체크박스 + 13px 제목(줄바꿈, 닫힌 것은 옅음 + 취소선) + `#번호`(12px 옅음, 누르면 태스크 화면). 모바일은 14px, 번호 없음.
  - **새 태스크 줄:** 태스크 목록의 새 태스크 줄과 같은 모양, 32px(모바일 40px), 자리표시 "새 태스크 · 12월 21일 기한". Enter 로 그날이 기한인 태스크를 만들고 비운다.

### 시트
모바일이거나 우측 패널이 접혀 있을 때 아래에서 올라와 화면 일부를 덮는 면. 화면 바닥(모바일은 하단 탭 바로 위)에 붙고 높이는 화면의 46%까지, 넘치면 안에서 스크롤한다. 서피스 + 위 1px 진한 선 + sheet 그림자, 위쪽 반경 10px, 안쪽 좌우·아래 16px. 맨 위 손잡이 36×4px(진한 선 색, 반경 999px).
- **열기·닫기:** 200ms ease-out 으로 올라오고 내려간다(동작 줄이기 설정이면 바로). 아래로 끌기, 바깥 누르기, Esc 로 닫힌다.
- **가려지지 않은 곳은 그대로 쓴다:** 바탕을 어둡게 하지 않는다. 캘린더에서 시트가 열린 채 다른 날짜를 누르면 시트가 그날로 바뀌고, 같은 날짜를 다시 누르면 닫힌다. 고른 칸이 시트에 가리면 시트 위로 스크롤한다. 우측 패널이 열리면 시트는 닫히고 패널이 같은 날을 보인다.

### 툴팁
서피스 + 진한 선 + popover 그림자, 반경 6px, 4px 8px, 12px, 최대 280px. 대상 위 4px.

### 모바일 하단 탭
60px, 사이드바 면 + 위 1px 선. 네 칸(오늘·노트·태스크·검색), 아이콘 20px + 11px 라벨, 선택 = 블루 잉크 + 600.

## Do's and Don'ts

### Do:
- **Do** 새 색은 `light-dark(라이트, 다크)` 쌍 토큰으로 globals.css `@theme` 에 추가하고 컴포넌트에서는 유틸리티로만 쓴다.
- **Do** 블루는 선택·완료·진행·노트 링크·오늘 기한에만 쓴다.
- **Do** 본문 폭은 700px 를 넘기지 않는다.
- **Do** 모든 상호작용 요소에 호버·포커스(2px 블루 링)·비활성 상태를 준다.
- **Do** 아직 없는 기능은 자리를 두되 "준비 중"이라고 정직하게 표시한다.

### Don't:
- **Don't** 전체 폭 상단 바(GNB)를 다시 만들지 않는다. 검색은 브레드크럼 줄에 있다.
- **Don't** 우측 패널을 탭으로 나누지 않는다.
- **Don't** 다크 모드 토글을 만들지 않는다(OS 추종이 결정이다). 필요해지면 DESIGN.md 부터 고친다.
- **Don't** 카드·목록에 그림자를 넣지 않는다. 그림자는 popover·segment·sheet 셋뿐이다.
- **Don't** 한쪽 면 굵은 막대, 그라데이션 글자, 이모지 아이콘을 쓰지 않는다. 아이콘은 Lucide 계열 1.75px 선 하나로.
- **Don't** Pretendard 밖의 글꼴을 UI 에 들이지 않는다. 코드 외에 mono 를 쓰지 않는다.
