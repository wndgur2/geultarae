#!/usr/bin/env bash
# Run from a clean checkout. Ship tracked application files only.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
ref=${1:-origin/main}
revision=$(git rev-parse --verify "$ref^{commit}")
host=sam-lee-server
git archive "$revision" Dockerfile .dockerignore Cargo.toml Cargo.lock src public deploy/backup.sh deploy/docker-compose.yml deploy/yeobaek.caddy |
  ssh "$host" "set -eu; cd /opt/yeobaek; mkdir -p builds/$revision; tar xf - -C builds/$revision"
ssh "$host" "cd /opt/yeobaek && flock -n .deploy.lock bash -s -- $revision" <<'REMOTE'
set -euo pipefail
release="builds/$1"
test -s .env
test -d data
test -s docker-compose.yml
cmp -s docker-compose.yml "$release/deploy/docker-compose.yml" || {
 echo 'Review and install the Compose changes on the server first.' >&2
 exit 1
}
docker compose config -q
docker build -t "yeobaek:$1" "$release"
docker compose exec -T app sh ./backup.sh
previous=$(docker compose images -q app)
test -n "$previous"
docker tag "$previous" yeobaek:previous
docker tag "yeobaek:$1" yeobaek:local
if ! docker compose up -d --wait --wait-timeout 90 || ! curl -fsS http://127.0.0.1:8085/api/health; then
 docker tag yeobaek:previous yeobaek:local
 docker compose up -d --wait --wait-timeout 90
 exit 1
fi
printf '%s\n' "$1" > current-revision
REMOTE
