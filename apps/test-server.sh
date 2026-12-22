#!/bin/bash
# Starts the real server for the UI tests, with an operator who writes and a
# book that a reader reported. It keeps running after this script.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --release --locked
export YB_DATA=$(mktemp -d)
export YB_BIND=127.0.0.1:4173
site=http://$YB_BIND
password=only-for-tests
nohup target/release/yeobaek >"$YB_DATA/log" 2>&1 &
curl -fsS --retry 30 --retry-connrefused --retry-delay 1 -o /dev/null $site/api/health

call() { # user, path, body, more options
  curl -fsS -b "$YB_DATA/$1" -c "$YB_DATA/$1" -H 'X-Yeobaek: 1' "$site/api/$2" --data-binary "$3" "${@:4}"
}
for name in writer reader; do
  call $name signup "{\"name\":\"$name\",\"password\":\"$password\",\"agreed\":true}" >/dev/null
done
target/release/yeobaek --admin writer
draft=$(call writer import $'# 첫 장\n신고를 시험하는 책입니다.' -H 'X-Format: md')
id=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$draft")
call writer publish "{\"id\":\"$id\",\"title\":\"신고된 책\",\"author\":\"시험 작가\",\"genre\":\"소설\",\"description\":\"\",\"rights\":true,\"license\":true}" >/dev/null
call reader report "{\"id\":\"$id\",\"reason\":\"시험 신고\"}" >/dev/null
echo "Ready at $site"
