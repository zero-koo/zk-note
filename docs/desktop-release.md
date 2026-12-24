# 데스크톱 앱 내기

결정과 이유는 ADR-0006. 여기에는 처음 켜기, 확인, 멈추기, 되돌리기를 적는다.

## 평소

PR 을 `main` 에 머지하면 CI 가 돌고, 통과하면 `release.yml` 이 앱을 만들어 [Releases](https://github.com/zero-koo/zk-note/releases) 에
올린다. 따로 할 일은 없다. 켜져 있는 앱은 한 시간 안에, 또는 앱으로 돌아올 때 알린다.

- `convex/` 를 바꾼 PR 은 머지하기 전에 운영 배포에 함수를 올린다. 새 앱은 새 함수가 있다고 본다.
- 문서와 테스트만 바뀐 머지에는 새 앱이 없다.
- 이어서 머지하면 `main` 의 CI 는 하나가 돌고 가장 새 커밋 하나만 기다린다. 그 사이 커밋의 CI 가 「취소됨」인 것은 정상이고, 그 변경은
  뒤의 커밋과 함께 나간다. 옛 커밋의 CI 를 다시 돌리지 않는다. 기다리던 새 커밋을 밀어낼 수 있다.
- 나간 것을 본다. 앱의 설정 「앱 정보」에도 번호와 커밋이 있다.

  ```sh
  curl -sL https://github.com/zero-koo/zk-note/releases/latest/download/latest.json | jq '{version, pub_date}'
  gh run list --workflow release.yml --limit 5
  ```

- 실패한 빌드는 다음 머지가 대신한다. 바로 다시 하려면 `gh workflow run release.yml` 이다. 이미 나갔으면 아무 일도 하지 않는다.

## 처음 켜기

저장소 변수 `DESKTOP_RELEASES` 가 없으면 만들고 서명까지만 하고 올리지 않는다.

1. 머지한 뒤 Release 실행의 「만들고 서명하기」가 통과했는지 본다. 「올리기」는 건너뛴다.
2. 켠다.

   ```sh
   gh variable set DESKTOP_RELEASES --body on
   gh workflow run release.yml
   ```

3. 위의 `curl` 로 번호가 `0.2.` 으로 시작하는지 본다.
4. 설치된 앱을 켜고 알림에서 「지금 설치」를 누른다. 0.1.2 는 켤 때만 확인하고 받는 동안 쓴 글을 지키지 못한다. **이 한 번만은 다시
   시작할 때까지 글을 쓰지 않는다.**
5. 다시 켜진 앱의 설정에서 번호와 커밋을 본다. 로그인과 노트가 그대로인지 본다.

## 잘못된 버전이 나갔을 때

1. **멈춘다.** `gh variable set DESKTOP_RELEASES --body off`. 돌고 있는 실행이 있으면 `gh run cancel <번호>` 로 멈춘다.
2. **더 퍼지지 않게 한다.** 앞 버전을 최신으로 되돌린다. 아직 받지 않은 앱은 받지 않는다.

   ```sh
   gh release edit v0.2.<앞 번호> --latest
   ```

3. **고친다.** `git revert` 를 머지하고, **그 커밋의 `main` CI 가 통과한 뒤에** 다시 켠다(`--body on`, `gh workflow run release.yml`). 먼저 켜면
   되돌리기 전의 통과한 커밋이 나갈 수 있다. 업데이터는 낮은 번호로 가지 않으므로 받은
   앱은 되돌린 코드도 새 번호로 받는다.
4. 앱이 켜지지 않아 알림도 못 누르면 앞 버전을 손으로 깐다. 노트와 보내지 못한 편집은 앱 밖에 있어 남는다.

   ```sh
   gh release download v0.2.<앞 번호> --repo zero-koo/zk-note --pattern '*.app.tar.gz' --dir /tmp/zk-note
   tar -xzf /tmp/zk-note/ZK-Note_aarch64.app.tar.gz -C /tmp/zk-note
   rm -rf /Applications/ZK-Note.app && mv /tmp/zk-note/ZK-Note.app /Applications/
   ```

**잘못된 버전의 릴리스와 태그를 지우지 않는다.** 다음 번호와 「앱에 바뀐 것이 있는지」를 가장 높은 태그와 견줘 정한다. 지우면 되돌린
커밋이 앞 버전과 같아 보여 나가지 않고, 받은 앱이 그대로 남는다.

## 서명 키

`release.yml` 의 서명 단계만 쓴다. 바꾸면 설치된 앱이 업데이트를 받지 못한다(ADR-0006).
