#!/usr/bin/env bash
# Installed separately on the host. The production key may only run this file.
set -euo pipefail
umask 077
if [[ ! ${SSH_ORIGINAL_COMMAND:-} =~ ^([0-9a-f]{40})\ (sha256:[0-9a-f]{64})$ ]]; then
  echo 'Expected commit and image digest' >&2
  exit 2
fi
sha=${BASH_REMATCH[1]}
ref="ghcr.io/wndgur2/yeobaek@${BASH_REMATCH[2]}"
cd /opt/yeobaek
exec 9>.deploy.lock
flock -w 240 9
test -s .env && test -d data && test -s docker-compose.yml || exit 1
docker compose config -q
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf "$DOCKER_CONFIG"' EXIT
docker login ghcr.io -u github-actions --password-stdin >/dev/null 2>&1
docker pull --quiet "$ref"
[[ $(docker image inspect --format '{{.Architecture}}' "$ref") == arm64 ]]
[[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$ref") == "$sha" ]]
[[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.source"}}' "$ref") == https://github.com/wndgur2/geultarae ]]
previous=$(docker compose images -q app)
test -n "$previous"
docker compose exec -T app sh ./backup.sh
docker tag "$previous" yeobaek:previous
docker tag "$ref" yeobaek:local
healthy() {
  docker compose up -d --no-build --wait --wait-timeout 90 app &&
  [[ $(docker inspect --format '{{.Image}}' "$(docker compose ps -q app)") == "$(docker image inspect --format '{{.Id}}' yeobaek:local)" ]] &&
  curl -fsS --max-time 10 http://127.0.0.1:8085/api/health | grep -q '"ok":true'
}
if ! healthy; then
  echo 'Release failed, restoring previous image' >&2
  docker tag yeobaek:previous yeobaek:local
  healthy || { echo 'Rollback failed' >&2; exit 1; }
  exit 1
fi
printf '%s\n' "$sha" > current-revision.tmp
mv current-revision.tmp current-revision
echo "Running $sha"
