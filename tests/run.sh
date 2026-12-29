#!/bin/bash
set -eu
node tests/parity.mjs
node tests/originals.mjs
node tests/recommend.mjs
node tests/passages.mjs
mkdir -p work
export YB_DATA=$(mktemp -d "$PWD/work/test.XXXXXX")
export YB_BIND=127.0.0.1:4273
unset YB_SECURE
export YB_CONTACT="도움 <help@example.org>"
exe=target/release/yeobaek
start(){
 "$exe" &
 server=$!
 trap 'kill "$server" 2>/dev/null || true' EXIT
 for _ in {1..50}; do
   sleep .08
   kill -0 "$server"
   if curl -fs "http://$YB_BIND/api/health" >/dev/null;then return;fi
 done
 exit 1
}
start
node tests/burst.mjs
node tests/api.mjs
node tests/mcp.mjs
node tests/authorize.cjs
node tests/browser.cjs
node tests/shorts.cjs
node tests/pictures.cjs
node tests/move.cjs
kill "$server";wait "$server" || true
mkdir "$YB_DATA/restore"
cp "$YB_DATA/snapshot.db" "$YB_DATA/restore/yeobaek.sqlite3"
export YB_DATA="$YB_DATA/restore"
start
curl -sf "http://$YB_BIND/api/books" | grep -q '두 장'
"$exe" --retention
echo 'Restore OK'
node tests/perf.cjs
