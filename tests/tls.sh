#!/bin/bash
set -eu
here="$PWD"
temp=$(mktemp -d "$here/work/tls.XXXXXX")
export YB_DOMAIN=https://localhost:4443 YB_SECURE=1 YB_BIND=127.0.0.1:4274 YB_DATA="$temp/data" YB_BACKUPS="$temp/backup" YB_BIN=target/release/yeobaek
export XDG_DATA_HOME="$temp" XDG_CONFIG_HOME="$temp"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$temp/key" -out "$temp/crt" -days 1 -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost' 2>/dev/null
sed -e '1a\
  admin off\
  auto_https off
' -e 's/127.0.0.1:4173/127.0.0.1:4274/' -e '/^.*YB_DOMAIN.*{/a\
  bind 127.0.0.1\
  tls "'$temp'/crt" "'$temp'/key"
' deploy/Caddyfile > "$temp/Caddyfile"
caddy validate --config "$temp/Caddyfile" >"$temp/validate" 2>&1 || { cat "$temp/validate"; exit 1; }
"$YB_BIN" &
server=$!
caddy run --config "$temp/Caddyfile" > "$temp/proxy.log" 2>&1 &
proxy=$!
trap 'kill "$server" "$proxy" 2>/dev/null || true' EXIT
sleep 1
request(){ curl -fsS --cacert "$temp/crt" --resolve localhost:4443:127.0.0.1 "$@"; }
request "$YB_DOMAIN/api/health" | grep -q true
request -D "$temp/headers" -c "$temp/cookies" -H 'X-Yeobaek: 1' -d '{"name":"tls_test","password":"only_for_test456","agreed":true}' "$YB_DOMAIN/api/signup" >/dev/null
grep -qi 'set-cookie: .*HttpOnly.*Secure' "$temp/headers"
grep -qi 'strict-transport-security:' "$temp/headers"
request -b "$temp/cookies" "$YB_DOMAIN/api/me" | grep -q tls_test
sh deploy/backup.sh
echo 'HTTPS, cookie, backup OK'
