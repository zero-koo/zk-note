# 브라우저 테스트(e2e)

실제 Chromium 과 이 컴퓨터의 Convex 백엔드로 로그인, 연결 끊김, 한글 조합을 확인한다. dev·prod 배포는 쓰지 않는다.

## 돌리기

```sh
pnpm exec playwright install --only-shell chromium   # 처음 한 번
pnpm e2e
pnpm e2e -g "로그아웃"                                # 이름으로 고르기
pnpm e2e --repeat-each 5                              # 흔들리는지 보기
E2E_LATE_MS=1200 pnpm e2e -g "끊긴 채"                # 서버의 답을 늦춰, 답을 기다리지 않는 곳 찾기
E2E_KEEP_LATE_MS=1000 pnpm e2e -g "끊긴 채"           # 기기에 남는 것을 늦춰, 남기를 기다리지 않는 곳 찾기
```

실행할 때마다 `e2e/local-stack.ts`(백엔드는 `e2e/backend.ts`)가 빈 포트에 백엔드를 새로 띄우고, `convex/` 를 올리고, 앱을 빌드한다. 끝나면
백엔드와 데이터는 지우고 빌드만 `.e2e/app` 에 남긴다. 올릴 때 `convex/_generated` 도 다시 만든다. 바뀌었으면 함께 커밋한다. `.env.local` 이 어느 배포를 가리키든 쓰지 않는다. 실패하면 `.e2e/results/` 에 trace 가 남고, CI 에서는
`e2e-results-<조각>` 으로 올라온다. `pnpm exec playwright show-trace <trace.zip>` 으로 연다. 실패한 때의 화면은 옆의 `error-context.md` 에 글로도 있다. 동작마다의 DOM 은 CPU 를 많이 써 남기지 않으니, 보려면 `--trace on` 으로 다시 돌린다.

CI 는 테스트를 여러 조각으로 나눠 저마다 다른 백엔드로 돌리고, 결과를 「브라우저 테스트」 하나로 모은다. 환경변수를 바꾸는
파일(`e2e/variables.ts`)을 앞에 두고 나머지는 파일 이름의 순서대로 나누고, 조각마다 맡는 테스트 수의 비는 `.github/workflows/ci.yml` 의 `PWTEST_SHARD_WEIGHTS` 에 있다. Playwright 문서에는 없는
설정이다. 가장 긴 조각이 5분을 넘으면 이 비를 먼저 고친다. 테스트마다 걸린 시간은 조각의 로그에 있다. 러너의 빠르기가
25% 쯤 다르니 한 번의 실행만 보고 고치지 않는다. 조각들의 시간이 고른데도 넘으면 CPU 를 많이 쓰는 준비를 먼저 줄이고, 그래도 넘으면 `shard` 에
번호를 하나 더하고 비에도 하나 더한다. GitHub 은 이 레포의 작업을 한 번에 20개까지 돌리고 실행 하나가 조각의 수보다 하나 많은
작업을 함께 돌리니, 조각이 늘면 다른 PR 이 더 기다린다.

워커는 셋이다(`playwright.config.ts`). 테스트는 연결을 기다리며 쉬는 때가 많아 CPU 가 넷인 러너에서 셋이 나란히
돌면 CPU 가 5분의 1쯤 남는다. 더 늘리면 테스트가 저마다 그만큼 느려진다. 환경변수를 바꾸는 파일은 저마다 워커 하나로 차례로 돌고, 파일끼리는 함께 돈다.

## 테스트 더하기

`e2e/<이름>.spec.ts` 에서 `./fixtures` 의 `test` 를 쓴다. 테스트마다 사용자가 새로 생기므로 서로 섞이지 않는다.

| 도우미 | 하는 일 |
|---|---|
| `signIn(page, user)` | 로그인한다. 같은 `user` 로 여러 브라우저에서 부르면 여러 기기가 된다 |
| `comeBackSignedIn(page, user)` | `signIn` 과 같지만 데일리 노트가 열리기를 기다리지 않는다. 로그인한 뒤 다른 화면이 열릴 때 쓴다 |
| `network.goOffline()` / `goOnline()` | 끊고 다시 잇는다 |
| `network.cutBackend()` / `restoreBackend()` | 백엔드만 끊는다. 앱 파일은 받을 수 있어 페이지를 새로 열 수 있다. 네트워크 없이 켠 데스크톱 앱을 흉내 낸다 |
| `network.expireNextTokens(n)` | 서버가 `n` 번 거절할 때까지 토큰이 만료된 채로 닿는다. 오래 끊겼다 돌아온 기기를 흉내 낸다. 거절된 토큰 뒤에 보낸 메시지는 서버에 닿지 않는다 |
| `network.loseNextRefusal()` | 토큰을 거절하는 답이 한 번 사라진다. 브라우저에는 연결이 끊긴 것만 보인다 |
| `network.failRefreshes()` / `allowRefreshes()` | 소켓은 붙는데 토큰을 새로 받는 요청만 실패한다 |
| `logOut(page)` | 로그아웃하고, 로그아웃이 페이지를 새로 열 때까지 기다린다. 로그아웃 전에 묻는 창에서 답할 때는 그 클릭을 `act` 로 준다 |
| `chooseLogout(page)`, `unsentDialog(page)` | 로그아웃을 고르기만 하고, 못 보낸 편집을 묻는 창을 찾는다 |
| `network.stallNextTry()` | 다음 연결 시도가 성공도 실패도 하지 않고 멈춘다 |
| `network.holdAnswers()` / `releaseAnswers()` | 서버의 답을 붙잡았다가 순서대로 보낸다. 보낸 mutation 의 이름은 `network.mutations` 에 쌓인다. 페이지를 새로 연 뒤 「연결된 채 답만 늦는 것」을 보려면 프로젝트 화면의 「새 프로젝트 이름」 칸이 풀리기를 먼저 기다린다. 그 전에 붙잡으면 앱은 3초 뒤 끊긴 것으로 본다 |
| `network.holdAnswersOnceAsked(query)` | 브라우저가 그 쿼리를 물은 때부터 서버의 답을 붙잡는다. 그 전의 답은 그대로 간다. 붙잡기 시작했는지는 `isHoldingAnswers`, 보내기는 `releaseAnswers()`. 처음 여는 태스크 목록은 `taskChanges:page` 를 묻는다 |
| `network.unanswered` | 보냈는데 아직 답이 오지 않은 mutation 의 수. 답이 온 때부터 재는 시간을 `page.clock` 으로 넘기기 전에 0 이 되기를 기다린다 |
| `network.refuse(mutation)` | 돌려준 함수를 부를 때까지 서버가 그 mutation 을 거절한다. 앱은 1초, 5초, 30초 뒤에 다시 보낸 다음 「확인할 것」에 남긴다. 다 기다리지 않으려면 `page.clock` 으로 넘긴다 |
| `network.lack(file)` | 서버에 `convex/<file>.ts` 의 함수가 아직 없는 것처럼 답한다. 새 앱이 옛 서버에 닿은 것을 볼 때, 앱을 열기 전에 부른다 |
| `network.holdMutations()` / `releaseMutations()` | 브라우저가 보내는 mutation 을 붙잡았다가 순서대로 보낸다. 저장이 서버에 닿기 전에 떠나는 것을 볼 때 쓴다. 그사이 페이지가 닫히면 보내지 않는다 |
| `asksToLeave(page)` | 탭을 닫으려 할 때 브라우저가 떠날지 묻는지 본다. 물으면 머문다. 듣는 것이 없으면 Playwright 는 `goto` 와 `reload` 에서 저절로 떠난다. 그래서 바꾼 것을 서버가 받기 전에 부르면 잃는다. 사용자는 그때 물음을 본다 |
| `openNewNote`, `write`, `body` | 노트를 열고 쓴다. `openNewNote` 와 `write` 는 편집기가 풀리기를 기다린다. `openNewNote` 는 전에 열려 있던 노트가 사라지기도 기다린다 |
| `withTask(editor)` | 서버가 만든 태스크의 체크박스. 체크박스의 id 를 읽을 때 쓴다. 답이 오기 전의 id 는 `local-` 로 시작하고 곧 바뀐다 |
| `makeNote(page)` | `openNewNote` 와 같지만 서버의 id 를 기다리지 않는다. 끊긴 채 만들 때 쓴다 |
| `untilWritable(page)` | 편집기가 풀리기를 기다린다. 페이지를 새로 연 뒤 `write` 없이 바로 클릭하거나 키를 누를 때 쓴다 |
| `Desktop.of(context)` | 데스크톱 앱을 흉내 낸다(`e2e/desktop.ts`). 앱이 진짜 데스크톱 어댑터를 쓰고 Rust 가 할 일은 여기서 답한다. 페이지를 열기 전에 부른다. `released` 에 번호를 적으면 새 버전이 나온 것이고, 어디까지 갔는지는 `steps`, 앱 디렉터리에 남은 편집과 파일은 `drafts` 와 `files` 다. `slowDownload()` 는 돌려준 함수를 부를 때까지 받는 중에 머문다. 첨부의 파일을 적는 것은 `slowFiles()` 다. `quit(page)` 는 앱을 끈다(⌘Q). 페이지가 아직 듣지 않으면 바로 꺼지고, `slowToListen(ms)` 가 그 틈을 늘린다. `Desktop.of(context, { isMac: true })` 면 빠른 캡처가 있다. `/capture` 를 연 페이지가 그 창이고, 아직 넣지 않은 글은 `captures`, 이미 쓰이는 단축키는 `takenShortcuts` 다. `slowUnsaved()` 는 돌려준 함수를 부를 때까지 쓰다 만 글을 읽는 중에 머문다. `slowKeeping()` 은 쓰는 글을 적어 두고도, 돌려준 함수를 부를 때까지 페이지에 답하지 않는다. macOS 알림은 `notices` 에 쌓이고 `noticeAnswer` 가 권한을 묻는 데 답하며 `pressNotice()` 가 누른다. 시스템 브라우저로 연 주소는 `opened`, 브라우저가 루프백으로 돌아온 것은 `comeBack(code)` 다 |
| `ask` | 화면을 거치지 않고 백엔드의 쿼리, mutation, action 을 부른다. 인자를 주지 않으면 열린 노트에 부른다 |
| `withoutFrames(page, act)` | 화면이 다음 프레임을 받지 못하는 동안 `act` 를 한다. 바쁜 기계에서 열리자마자 누른 키가 어디로 가는지 볼 때 쓴다 |
| `finger(page, point)` | 화면에 손가락을 댄다. `moveTo` 로 끌고 `lift()` 로 뗀다. CDP 의 `synthesizeScrollGesture` 는 CI 의 리눅스에서 스크롤하지 않으니 쓰지 않는다 |
| `slowSheet(page)`, `pressRising(page, target)`, `whenUp(target)` | 다음에 여는 시트를 천천히 올라오게 하고, 올라오는 시트 안의 것을 손가락으로 누른다. `whenUp` 은 누를 것이 화면에 나오기를 기다려 그 자리를 준다 |
| `letPass(page, ms)` | 시간이 지나게 둔다. 그동안 아무 일도 없었음을 볼 때나, 길게 누르기처럼 시간 자체가 동작일 때만 쓴다 |
| `compose(ime, text)` | CDP 로 한글을 조합하는 중인 상태를 만든다 |
| `allowChat(page)`, `chatButton(page)`, `chat(page)`, `say(page, text)` | 이 사용자에게 대화를 허용하고, 여는 버튼과 열린 패널(휴대폰은 시트)을 찾고, 말을 보낸다. 목록으로는 `toChats`, 목록에서 열기는 `openChat`, 열린 대화의 id 는 `chatId`. 허용 목록은 백엔드의 환경변수다 |
| `FakeBot.start()` | 서명을 검사하는 가짜 웹훅 수신 서버를 띄워 백엔드에 연결한다. `bot.calls` 에 부름이 쌓이고 `bot.tool(...)` 이 MCP 로 답한다. 이것도 백엔드의 환경변수를 바꾼다 |
| `FakeGoogle.start()`, `connectGoogle(page)` | 가짜 구글을 띄워 백엔드가 그것을 구글로 보게 하고(`stop()` 이 되돌린다), 설정에서 연결한다. 캘린더와 일정은 `calendars` 에 적고, `health` 로 고장 내고, `forgetTokens()` 로 연결을 푼다. 구글의 답은 `e2e/google-answers.ts` 에 있고 `convex/googleCalendar.test.ts` 도 쓴다. 이것도 백엔드의 환경변수를 바꾼다 |
| `setBackendVariables(variables)` | 백엔드의 환경변수를 바꾼다. 환경변수는 실행 전체에 한 벌이다. 그래서 변수마다 그것을 바꾸는 파일 하나를 `e2e/variables.ts` 의 `SET_BY` 에 적고, 그 파일은 워커 하나로 차례로 돌린다. 다른 파일에서 바꾸면 실패한다 |
| `callTool(token, name, args)` | 토큰을 든 에이전트처럼 MCP 도구를 부른다 |
| `AndroidApp.of(context)` | 안드로이드 앱으로 연 것처럼 한다(`e2e/android-app.ts`). 그 뒤에 여는 페이지에 크롬이 하듯 통로를 건넨다. 앱에 남은 글은 `waiting`, 열려 있을 때 적기는 `save(page, 글)`, 「받았다」를 듣지 못하게 하기는 `isDeaf` 다. `{ name }` 을 주면 남의 앱이다 |
| `PushService.start()` | 가짜 푸시 서비스를 띄운다. `serve(context)` 뒤에 여는 브라우저는 여기에 구독하고, 돌려준 것의 `pushed()` 가 백엔드가 보낸 것을 그 브라우저의 키로 풀어 준다. `deliver(page, text)` 는 그것을 서비스 워커에 건네고, `noticesOf(page)` 는 떠 있는 알림, `pressNotice(page)` 는 그것을 누른다. |
| `watchBack(page)`, `pressBack(page)` | Android 의 뒤로 가기를 누른다. `userAgent: ANDROID` 를 켜고, 앱을 열기 전에 `watchBack` 을 부른다. `pressBack` 이 `false` 면 받는 것이 없어 화면이 넘어간다 |
| `show(page, "hidden")` | 다른 앱이나 탭으로 바꾼 것처럼 화면이 숨었다고 알린다. `"visible"` 로 돌아온다 |
| `untilKept(page, query, text)` | 쿼리의 결과가 이 기기에 남기를 기다린다. 끊고 다시 열어 볼 것은 「저장됨」이 아니라 이것으로 기다린다 |
| `untilNoteKept(page, text?)` | 열린 노트를 끊긴 채 다시 열 수 있게, 노트와 본문이 이 기기에 남기를 기다린다. `text` 를 주면 본문에 그 글이 있기까지다. 체크박스가 있으면 태스크의 id 를 주고, 태스크의 제목은 `tasks:lookup` 을 `untilKept` 로 따로 기다린다 |
| `untilTasksKept(page, title?)`, `tasksKept(page)` | 태스크 목록의 바탕(ADR-0059)이 이 기기에 남기를 기다리고, 그 바탕을 읽는다. 다시 열 때 목록을 모두 읽지 않는 것을 볼 때 쓴다. `title` 을 주면 그 태스크가 담기기까지 기다린다. 바뀐 태스크는 셋이 모여야 담겨 마지막 둘은 끝내 담기지 않을 수 있으니, 뒤에 둘을 더 만든 것을 준다 |
| `forgetKept(page)` | 이 기기에 남은 쿼리 결과와 태스크 목록의 바탕을 비우고, 열린 페이지가 더 남기지 못하게 한다. 서버의 답만으로 여는 것을 볼 때, 페이지를 새로 열기 바로 전에 쓴다 |
| `saveElsewhere(page, noteId, doc)` | 다른 기기가 저장한 것처럼 노트의 본문을 바꾼다. 앱의 저장과 겹쳐 충돌 사본이 되면 실패하므로, 앱이 쓴 것이 서버에 닿은 뒤에 부른다 |
| `holdFiles(page)` | 아직 열지 않은 화면의 파일을 붙잡는다. 주소만 바뀌고 앞 화면이 남아 있는 사이를 볼 때 쓴다. 돌려준 함수를 부르면 보낸다. `serviceWorkers: "block"` 을 켠 테스트에서 쓴다 |
| `drafts(page, more?)` | 이 기기에 남은 못 보낸 편집을 읽는다. `more` 를 주면 옛 앱이 남긴 것처럼 먼저 넣는다 |
| `allSent(page)` | 보낸 편집을 서버가 받았다는 답이 앱에 닿기를 기다린다. 편집은 친 뒤 잠깐 있다가 기기에 적히니, 서버의 값이나 화면이 바뀐 것을 먼저 보고 부른다 |
| `withTodayInTrash(page, user)`, `saveInWrite(page, text)`, `textsKept(page)` | 오늘 노트를 휴지통에 두어 적은 글이 들어가지 못하게 하고, 적기에서 저장하고, 이 기기에 남은 글을 읽는다(`e2e/captures.ts`) |
| `openBrowser(profile, baseURL)`, `reopenKilled(own, profile, baseURL, user)` | 프로필을 따로 둔 브라우저와 빈 탭을 연다. 뒤의 것은 그 브라우저를 강제로 끝내고 같은 프로필로 다시 열어 로그인한다. 디스크에 닿은 것만 남는다(`e2e/browser.ts`) |
| `holdNextWrite(page, store?)` / `finishWriting(page)` | 이 기기가 다음 편집을 적는 데서 멈춰 있게 한다. `"files"` 를 주면 노트에 넣는 파일이다. 그대로 페이지가 닫히면 적지 못한 것이 된다 |
| `tabs(page)`, `accountButton(page)`, `accountMenu(page)` | 휴대폰의 하단 탭, 위쪽의 계정 버튼, 그것이 여는 시트를 찾는다. `toNotes(page)` 는 노트 탭을 누른다 |
| `expectNoFaults(page, what, sizes?)` | 지금 화면이 폴드·휴대폰·아이패드 폭에서 옆으로 넘치지 않는지, 누를 것이 44px 이상인지(노트의 체크박스 줄은 높이만 다음 줄까지, 옆 줄과 겹치지 않게) 잰다. `hasTouch`, `isMobile` 을 켠 테스트에서 쓴다 |
| `watchLoading(page)` | 이 뒤로 여는 페이지에서 옮겨진 것과 화면 낭독기가 듣는 것을 적는다. 늦게 온 글꼴이 글자 폭을 바꾸는 것은 세지 않으려고 글꼴을 막는다. 페이지를 열기 전에 부르고, `shifts(page)` 와 `announced(page)` 로 읽는다 |
| `untilLoaded(page)` | 불러오는 표시가 모두 사라지고 내용이 그려지기를 기다린다. 지금 보이는 표시의 진하기는 `opacities(page)` |
| `untilSeen(content)` | 본문이 다 채워져 눈에 보이기를 기다린다. 채워지는 동안 본문은 투명하게 있고 `toBeVisible` 은 그것도 보인다고 본다. 자리를 재기 전에 쓴다 |
| `untilWaitShows(page)` | 불러오는 표시가 나와 눈에 보이기를 기다린다. 표시가 하나도 없으면 통과하지 않는다 |
| `onAnotherDevice(browser, user, page, now?)` | 같은 노트를 다른 기기로 연다. 서버에 저장된 것만 보인다. `page` 의 시계를 바꾼 테스트에서는 `now` 로 같은 시각을 준다. 로그인하면 그날의 데일리 노트가 만들어진다 |

- 시간으로 기다리지 않는다. 아무 일도 없었음을 볼 때만 예외다. 화면이나 `network` 의 기록(`tries`, `connections`, `refusedTokens`, `failedRefreshes`, `mutations`)이 바뀌기를 기다린다.
- 서버가 아는 것과 앱이 아는 것은 다르다. `ask` 로 본 서버의 값이 바뀌어도 앱에는 아직 답이 오지 않았을 수 있고, 그때 끊으면 앱은 그 편집을 못 보낸 것으로 둔다. 연결을 끊거나, 페이지를 새로 열거나, 시계를 넘기거나, 앞 화면으로 돌아가기 전에 앱이 답을 받았음을 본다. 앱에서 한 편집은 `allSent`, 끊고 다시 열어 볼 노트는 「저장됨」이 아니라 `untilNoteKept`, 다른 화면은 거기서 읽는 쿼리마다 `untilKept`, `ask` 로 바꾼 것은 화면이나 `untilKept`, 새로 만든 것의 id 는 `(?!local-)` 인 주소로 기다린다. 답이 오기 전에 끊기는 것을 보려는 테스트는 `holdAnswers()` 로 그렇게 만든다.
- 끊거나 새로 여는 테스트를 더하면 `E2E_LATE_MS=1200` 으로도 돌린다. 테스트의 `page` 가 있는 브라우저에 오는 서버의 답이 모두 그만큼 늦어, 기다리지 않는 곳이 늘 실패한다. 따로 연 브라우저는 `Network.of` 를 부른 것만 늦다. 3초를 넘기면 앱이 끊긴 것으로 보니 더 늘리지 않는다.
- 끊고 다시 여는 테스트는 `E2E_KEEP_LATE_MS=1000` 으로도 돌린다. 테스트의 `page` 가 있는 브라우저에서 `untilKept` 로 기다린 쿼리 결과만 바로 남고 나머지는 그만큼 늦게 남아,
  다시 열 화면이 읽는 것을 기다리지 않고 바로 끊은 테스트가 실패한다. 태스크 목록의 바탕과 첨부 파일은 늦추지 않는다. 하나가 남았다고 함께 온 다른 결과도 남은 것은 아니다. 로그인한 사용자는 `signIn` 이 기다린다.
- 페이지를 연 뒤 `pressSequentially` 나 `keyboard` 로 치기 전에, 칸이 풀리기를 `toBeEnabled()` 로 기다린다(편집기는 `untilWritable`).
  서버가 로그인을 받아들이기 전의 칸은 잠겨 있고(ADR-0026), 키는 `click` 이나 `fill` 과 달리 그것을 기다리지 않는다. 로그인이
  받아들여진 뒤에 끊거나 시계를 넘겨야 하는 테스트도 이렇게 기다린다.
- 재시도를 켜지 않는다. 가끔 실패하면 원인을 찾는다.
- `goOffline()` 뒤에 페이지를 새로 열려면 서비스 워커가 앱 파일을 다 받아 두어야 한다(`host.ts` 의 `untilInstalled`). 워커를 보려는
  것이 아니면 `cutBackend()` 를 쓴다.
- 새 버전 배포는 `e2e/host.ts` 의 `Host` 로 흉내 낸다. 빌드의 사본을 Vercel 처럼 내보내고 `deploy("v2")` 가 옛 파일을 치운다. `hold(path)` 는 그 주소의 답을 붙잡는다.

## 시험용 로그인은 운영에 없다

`convex/` 에는 로그인을 시험하기 위한 코드도 환경변수도 없다. `signIn` 은 백엔드의 **관리자 키**로 Google 콜백이 부르는 내부 함수
`auth:store` 를 부르고, 앱은 Google 에서 돌아온 때처럼 URL 의 코드로 로그인한다. 관리자 키는 실행할 때마다 로컬 백엔드용으로
새로 만들고, 테스트는 다른 주소나 키를 받지 않는다. `convex/auth.test.ts` 가 로그인 수단이 Google 하나임을, `e2e/session.spec.ts`
가 관리자 키 없는 호출이 거절됨을 지킨다. 테스트용 provider 를 `convex/auth.ts` 에 더하지 않는다.

구글 캘린더에는 테스트를 위한 환경변수 `GOOGLE_CALENDAR_TEST_SERVER` 하나가 있다. `http://127.0.0.1:<포트>` 만 받으므로 클라우드의 배포에서는 아무
데도 가리키지 못한다(ADR-0049).
