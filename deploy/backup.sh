#!/bin/sh
set -eu
umask 077
: "${YB_DATA:?Set YB_DATA to an absolute directory}"
: "${YB_BACKUPS:?Set YB_BACKUPS to an absolute directory}"
test -s "$YB_DATA/yeobaek.sqlite3"
mkdir -p "$YB_BACKUPS"
dest="$YB_BACKUPS/yeobaek-$(date -u +%Y%m%dT%H%M%SZ).db"
"${YB_BIN:-./yeobaek}" --backup "$dest"
test "$(sqlite3 "$dest" 'PRAGMA integrity_check')" = ok
test -z "$(sqlite3 "$dest" 'PRAGMA foreign_key_check')"
printf '%s\n' "$dest"
# Only remove expired snapshots created with this script's filename pattern.
find "$YB_BACKUPS" -type f -name 'yeobaek-????????T??????Z.db' -mmin +10079 -delete
