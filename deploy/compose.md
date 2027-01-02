# 글타래 ARM64 서버 운영

[글타래](https://geultarae.leejunghyeok.com)은 기존 Caddy가 HTTPS를 처리하고 Docker Compose가 글타래 컨테이너 하나를 관리합니다. 기존 systemd 설치 방법과 함께 적용하지 마세요. 본문과 계정은 서버의 SQLite에만 저장합니다.

## 최초 설치

- ARM64 Linux 서버에 Docker, Compose, cron, flock을 준비합니다. 호스트에 /opt/yeobaek을 만들고 배포 사용자가 관리하도록 합니다.
- /opt/yeobaek/.env는 배포 사용자만 읽도록 0600으로 두고 YB_PORT를 8085로 지정합니다. 이용약관, 개인정보 처리방침, 권리 침해 신고에 표시되는 운영자 이름과 이메일은 src/main.rs의 contact()에 있습니다. YB_CONTACT를 "이름 · 이메일" 형식으로 설정하면 그 값이 우선합니다.
- /opt/yeobaek/data는 10001:10001 소유, 권한 0700으로 만듭니다. 새 서버에는 개발용 DB를 복사하지 않습니다.
- Dockerfile, .dockerignore, Cargo.toml, Cargo.lock, src, public, deploy/backup.sh를 빌드 폴더에 넣습니다. deploy/docker-compose.yml을 /opt/yeobaek에 복사합니다.
- /opt/yeobaek에서 아래 명령을 실행합니다. release는 빌드 폴더입니다.

```sh
docker build -t yeobaek:local ./release
docker compose config -q
docker compose up -d --wait --wait-timeout 90
curl -fsS http://127.0.0.1:8085/api/health
docker compose exec -T app sh ./backup.sh
```

- 도메인 A 레코드가 서버를 가리키면 deploy/yeobaek.caddy 블록을 공유 Caddyfile에 한 번만 추가합니다. 기존 파일을 먼저 백업하고 호스트와 컨테이너 사본에 동일한 내용을 반영합니다. Caddy 검증과 reload 후 기존 사이트와 새 도메인 모두 확인합니다.
- 옛 주소 geultarae.sam-lee.cloud도 같은 블록에서 계속 응답해야 합니다. 이미 설치된 앱과 MCP 연결이 이 주소를 쓰고, 앱은 리다이렉트를 따라가지 않습니다.
- 옛 주소를 쓰는 앱의 지원을 끝낼 때는 deploy/old-apps.caddy를 켭니다. 앱에서 책을 열거나 로그인할 때 새 주소를 알립니다. 옛 주소의 DNS가 살아 있는 동안에만 보입니다.
- 옛 주소 yeobaek.sam-lee.cloud는 DNS 레코드를 지워 닫았습니다. A 레코드를 다시 넣으면 public/move.js가 공유 링크와 비회원의 읽기 기록을 새 주소로 넘깁니다.
- deploy/yeobaek.cron은 /etc/cron.d/yeobaek에 root 소유, 0644로 설치합니다. 매일 03:10 UTC에 데이터 디렉터리 안의 snapshots에 백업합니다. 같은 디스크를 사용하므로 별도 저장소 복제는 추가 구성이 필요합니다.

## 배포 및 복구

배포 설정이 main에 병합된 뒤 저장소에서 아래 명령을 실행합니다. main 병합만으로 서버가 바뀌지 않습니다.

```sh
git fetch origin
bash deploy/ship.sh origin/main
curl -fsS https://geultarae.leejunghyeok.com/api/health
```

배포 스크립트는 새 이미지 빌드와 백업에 성공한 뒤 앱만 교체합니다. 기동에 실패하면 직전 이미지를 다시 실행합니다. DB 형식이 호환되지 않는 변경은 별도 이관이 필요합니다. Compose 설정이 바뀌면 서버 사본을 먼저 검토하고 반영하세요. Caddy와 cron은 자동 덮어쓰지 않습니다.

서버의 /opt/yeobaek에서 상태와 통계를 확인합니다.

```sh
docker compose ps
docker compose exec -T app ./yeobaek --retention
docker compose exec -T app sh ./backup.sh
```

계정 소유자를 확인한 후에만 운영자를 지정합니다. ACCOUNT_NAME을 실제 아이디로 바꾸세요.

```sh
docker compose exec -T app ./yeobaek --admin ACCOUNT_NAME
```

복원은 백업과 배포를 멈추고 앱을 정지한 상태에서 진행합니다. 기존 data 폴더를 보존하고 새 data에 검증된 스냅샷을 yeobaek.sqlite3로 복사합니다. 소유권 10001:10001과 접근 권한을 확인합니다. 이전 WAL과 SHM을 섞지 않습니다. 이전 세션을 무효화하고 백업 후의 삭제 요청을 반영한 다음 앱을 시작하고 데이터와 외부 응답을 검증합니다.

## GitHub Actions

- `main` 대상 PR은 `CI`와 `ARM64` 두 필수 검사를 거칩니다. 같은 저장소에서 검토 준비가 된 PR은 GitHub 자동 병합이 켜집니다. 보류하려면 Draft로 전환합니다. 충돌이나 뒤처진 브랜치는 최신 main을 반영하고 검사를 다시 통과해야 합니다.
- main에 반영된 커밋을 다시 검증하고 GHCR 이미지의 digest로 배포합니다. production 환경은 main만 허용합니다. DEPLOY_HOST, DEPLOY_USER, DEPLOY_KNOWN_HOSTS, DEPLOY_SSH_KEY는 환경 시크릿입니다. GHCR 인증은 해당 실행의 임시 토큰을 사용합니다.
- 서버의 /opt/yeobaek/deploy.sh는 운영자가 별도 설치하는 신뢰 경계입니다. 전용 SSH 공개키에는 `restrict,command="/opt/yeobaek/deploy.sh"`를 붙입니다. 스크립트 변경은 자동으로 서버에 복사되지 않습니다. 저장소와 커밋 라벨, CPU를 확인한 뒤 SQLite를 백업합니다. 교체 실패 시 이전 이미지로 복구합니다. 데이터베이스를 과거 시점으로 되돌리지는 않습니다.
- 재시도는 Actions의 Yeobaek에서 main으로 Run workflow를 실행합니다. 운영 서버의 /opt/yeobaek/current-revision을 main SHA와 비교하고 외부 /api/health를 확인합니다. 수동 배포는 장애 시에만 사용합니다.
- PR 완료 후 Verify post-merge trigger가 최신 main 커밋의 배포 실행 여부를 확인합니다. 자동 병합 후 push 실행이 누락되었을 때만 workflow_dispatch로 보완합니다. PR 코드를 내려받거나 실행하지 않습니다.
