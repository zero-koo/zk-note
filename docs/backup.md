# 운영 데이터 백업

결정과 이유는 ADR-0044. 여기에는 켜기, 보기, 되살리기를 적는다.

백업은 오너의 맥 `~/zk-note-backups/daily/prod-YYYY-MM-DD.zip` 이다. 첨부 파일까지 들어 있다. 손으로 받은 백업은 그 위 `~/zk-note-backups` 에
둔다. 자동 백업은 `daily/` 안의 이 이름만 지운다.

2026-12-25 에 하나가 21MB 였다. 14개면 약 300MB 이고, 달마다 하나가 더해져 한 해에 약 250MB 가 는다.

## 켜기와 끄기

```sh
pnpm install
node backup/install.ts     # 켠다. backup/ 이나 Convex CLI 를 바꿨을 때도 이것을 다시 돌린다
```

설치하면 오늘 것을 바로 받는다. macOS 가 백그라운드 항목이 추가됐다고 알린다. 레포를 지워도 계속 돈다.

```sh
launchctl bootout gui/$(id -u)/com.zerokoo.zk-note.backup                      # 끈다
rm ~/Library/LaunchAgents/com.zerokoo.zk-note.backup.plist                     # 다시 로그인해도 켜지지 않는다
```

## 잘 되고 있는지 보기

```sh
ls -l ~/zk-note-backups/daily
tail "$HOME/Library/Application Support/zk-note-backup/backup.log"             # 받은 때와 표마다의 수
launchctl print gui/$(id -u)/com.zerokoo.zk-note.backup | grep -E 'runs|last exit'
```

## 「ZK-Note 를 백업하지 못했습니다」

`backup.log` 의 마지막 까닭을 본다. 한 시간마다 저절로 다시 한다. 바로 다시 하려면
`launchctl kickstart gui/$(id -u)/com.zerokoo.zk-note.backup`.

알림은 macOS 에서 「스크립트 편집기」의 이름으로 온다. 시스템 설정 → 알림에서 이것을 끄면 실패를 알 수 없다. 화면이 꺼져 있던 때의 알림은 알림 센터에
남는다.

| 기록 | 할 일 |
|---|---|
| `MissingAccessToken`, `401` | Convex 로그인이 풀렸다. `npx convex login` |
| `fetch failed`, `ENOTFOUND` | 인터넷이 끊겨 있었다. 기다린다 |
| `ENOSPC` | 디스크가 찼다 |
| 비어 있는 표가 있다 | **운영 데이터가 사라졌을 수 있다.** 앱을 열어 보고 아래 「되살리기」로 간다. 옛 백업은 그대로 있다 |
| CLI 가 너무 오래됐다는 말 | 레포의 `convex` 를 올리고 다시 설치한다 |

## 되살리기

### 먼저 이 컴퓨터에서 해 본다

```sh
node backup/drill.ts ~/zk-note-backups/daily/prod-2026-12-25.zip
```

새 로컬 백엔드에 지금의 함수와 스키마를 올리고, 백업을 되살리고, 다시 내보내 표마다의 수를 견준다. dev 와 prod 는 건드리지 않고, 되살린
사본은 끝나면 지운다. 스키마에 맞지 않는 백업이면 여기서 실패한다. 그때는 그 백업을 만든 날의 커밋에서 다시 해 본다.

### 운영에 되살리기

**백업한 뒤에 쓴 것은 모두 없어진다.** 모든 표와 파일을 백업의 것으로 바꾸기 때문이다. 오너가 정하고, 다른 길이 없을 때만 한다. 노트 하나를
되찾는 일이면 백업에서 그 노트의 글을 읽어 앱에 붙여 넣는다.

1. 지금 상태를 먼저 받는다. 잘못 되살렸을 때 돌아올 곳이다.

   ```sh
   (umask 077; npx convex export --deployment dependable-dragon-182 --include-file-storage --path ~/zk-note-backups/prod-before-restore-$(date +%Y%m%d-%H%M%S).zip)
   ```

2. 되살릴 백업으로 위의 시험을 한다. 옛 스키마의 백업이면 그날의 함수를 먼저 배포해야 한다.
3. 열린 앱과 웹 탭을 모두 닫는다. 기기에 남은 못 보낸 편집은 다시 열 때 되살린 데이터에 보내진다.
4. 되살린다.

   ```sh
   npx convex import --deployment dependable-dragon-182 --replace-all ~/zk-note-backups/daily/prod-YYYY-MM-DD.zip
   ```

5. 앱을 열기 전에, 기기에 남은 태스크 목록을 버리고 되살린 것을 모두 다시 읽게 한다. 되살리기는 바뀐 태스크를 적지 않는다(ADR-0059).
   2에서 옛 함수를 배포했으면 지금의 함수를 먼저 다시 배포한다. 옛 함수에는 이 명령이 없을 수 있다.

   ```sh
   npx convex run --deployment dependable-dragon-182 trackedDb:renew
   ```

6. 앱을 열어 노트, 태스크, 첨부를 본다. 로그인도 백업한 때로 돌아가므로 다시 로그인해야 할 수 있다. 그 뒤에 만든 API 토큰은 없어지고,
   그 뒤에 폐기한 토큰은 살아난다. 설정에서 다시 폐기한다.

새 배포에 되살리려면 환경변수도 다시 넣는다. 백업에는 없다(`docs/ARCHITECTURE.md` §8.2.1).
