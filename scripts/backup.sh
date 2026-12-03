#!/usr/bin/env bash
# Encrypted backup of PostgreSQL + claim document storage.
#   BACKUP_PASSPHRASE   required — AES-256 (PBKDF2, 200k iterations) via openssl
#   DATABASE_URL        postgres connection string   STORAGE_DIR  document volume path
#   BACKUP_DIR          output directory (default ./backups)   RETENTION_DAYS (default 14)
set -euo pipefail
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE must be set}"
: "${DATABASE_URL:?DATABASE_URL must be set}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"; STORAGE_DIR="${STORAGE_DIR:-./apps/api/storage}"; RETENTION_DAYS="${RETENTION_DAYS:-14}"
TS=$(date -u +%Y%m%dT%H%M%SZ); mkdir -p "$BACKUP_DIR"; umask 077
enc() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$1"; }

pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" | enc "$BACKUP_DIR/db-$TS.dump.enc"
tar -C "$STORAGE_DIR" -czf - . | enc "$BACKUP_DIR/docs-$TS.tgz.enc"
( cd "$BACKUP_DIR" && sha256sum "db-$TS.dump.enc" "docs-$TS.tgz.enc" > "SHA256SUMS-$TS" )
find "$BACKUP_DIR" -type f -mtime +"$RETENTION_DAYS" -delete
echo "✔ backup $TS written to $BACKUP_DIR (encrypted)"
