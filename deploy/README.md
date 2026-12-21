# 단일 서버 운영 안내

## 설치

Linux와 systemd, Caddy 2.10, sqlite3, poppler-utils를 사용합니다. 서버에는 대상 아키텍처에서 빌드한 Rust 실행 파일이 필요합니다. 기존 서비스를 덮어쓰지 않도록 새 전용 서버를 기준으로 설명합니다. 공개 도메인의 DNS와 80, 443 포트를 준비합니다. Rust의 4173 포트는 루프백에만 열어 두세요.

1. 프로젝트 루트에서 아래 명령으로 빌드하고 설치합니다.

```sh
cargo build --release --locked
sudo useradd --system --home-dir /var/lib/yeobaek --shell /usr/sbin/nologin yeobaek
sudo install -d -m 755 /opt/yeobaek
sudo install -m 755 target/release/yeobaek /opt/yeobaek/
sudo install -m 755 deploy/backup.sh /opt/yeobaek/
sudo cp -R public /opt/yeobaek/
sudo install -m 644 deploy/*.service deploy/*.timer /etc/systemd/system/
sudo systemctl daemon-reload
```

2. /etc/yeobaek.env에 YB_CONTACT 값을 실제 공개 문의처로 넣습니다. 예시 값은 YB_CONTACT=help@example.org 입니다. systemd 서비스는 YB_SECURE=1로 시작하므로 HTTPS로만 로그인 쿠키가 전송됩니다.
3. deploy/Caddyfile의 `{$YB_DOMAIN}`을 실제 도메인으로 바꾸거나 Caddy 서비스에 YB_DOMAIN 환경변수를 설정합니다. 완성한 파일은 `/etc/caddy/Caddyfile`에 둡니다. 기존 Caddy 사이트가 있다면 글로벌 옵션은 병합하고 사이트 블록만 추가하세요. Caddy가 직접 HTTPS를 종료하고 X-Real-IP를 덮어써야 합니다. CDN을 앞에 놓으면 실제 접속 IP와 요청 제한을 별도로 확인하세요.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now yeobaek.service yeobaek-backup.timer
sudo systemctl reload caddy
curl -fsS http://127.0.0.1:4173/api/health
```

4. HTTPS로 접속해 가입하고 복구 코드를 별도 보관합니다. 본인 계정이 맞는지 확인한 뒤 아래의 ACCOUNT_NAME을 실제 아이디로 바꿔 운영 권한을 부여합니다. 첫 가입자에게 자동 부여하지 않습니다.

```sh
cd /opt/yeobaek
sudo -u yeobaek env YB_DATA=/var/lib/yeobaek ./yeobaek --admin ACCOUNT_NAME
sudo -u yeobaek env YB_DATA=/var/lib/yeobaek ./yeobaek --retention
sudo systemctl start yeobaek-backup.service
sudo systemctl status yeobaek.service yeobaek-backup.timer
```

5. 실제 도메인에서 두 계정으로 출판, 공유, 신고, 공개 중지와 복구를 확인합니다. 운영 문의처와 공개 안내도 검토합니다. 일상 점검 대상은 /api/health, journalctl -u yeobaek, 디스크 여유 공간, 백업 성공, 신고 대기 목록입니다. 운영 계정을 탈퇴하기 전에는 대체 운영자를 지정합니다.

## 저장과 복구

- 원본 데이터는 /var/lib/yeobaek에 있습니다. 매일 03:10 UTC에 SQLite 온라인 백업을 snapshots 폴더에 저장하고 무결성과 외래 키를 검사합니다. 정상 백업 후 7일 이상 지난 파일을 정리합니다. 같은 디스크에 있는 백업은 디스크 장애까지 대비하지 못합니다. 운영 환경에서는 접근을 제한한 별도 저장소에 암호화해 복제하고 같은 보관 주기를 적용하세요.
- 복구할 때 서비스와 백업 타이머를 멈추고 현재 데이터 폴더 전체를 별도 보존합니다. 새 빈 데이터 폴더에 검증한 백업 하나만 yeobaek.sqlite3로 복사합니다. 이전 WAL과 SHM 파일을 섞지 마세요. 소유자는 yeobaek, 폴더 권한은 0700, 파일 권한은 0600으로 설정합니다. 복구한 DB에서 sqlite3로 DELETE FROM sessions를 실행해 과거 세션을 무효화하고 백업 이후 삭제 요청을 반영합니다. 무결성, 회원 수, 도서 목록, 본문을 확인한 후 서비스와 타이머를 다시 시작합니다.
- 업데이트 전 백업을 만들고 이전 바이너리와 public 폴더를 한 쌍으로 보관합니다. 새 버전 설치 후 서비스 재시작과 점검이 실패하면 이전 쌍과 호환되는 DB를 복원합니다.

## 운영 범위

계정으로 로그인해 책을 10초 열람하거나 완독을 누르거나 출판한 주에 한 번 활동으로 기록합니다. 월요일 00:00 UTC 기준 이번 주와 직전 세 주를 모두 채운 계정 수를 집계합니다. 비회원은 제외됩니다. 독서 신호는 클라이언트에서 보내므로 실제 독서 여부를 보증하지 않습니다.

한 IP에서 시간당 10회 가입, 5분당 20회 인증 시도, 10분당 45회 원고 관련 요청까지 허용합니다. 서버 재시작 시 제한 카운터는 초기화됩니다. 원고 변환과 출판 작업은 합계 두 건까지 병렬로 실행합니다. 원고가 수천 권 이상 늘어나면 현재 전체 목록을 내려받는 검색의 성능을 다시 측정하세요. 지속적인 운영을 위해 원고 변환 도구의 보안 업데이트, 저장 용량, 신고 대응 담당자를 관리해야 합니다.
