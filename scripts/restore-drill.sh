#!/usr/bin/env bash
# Restore drill: restores the latest (or given) encrypted backup into a THROWAWAY database and verifies it.
#   ./scripts/restore-drill.sh [timestamp]
#   needs BACKUP_PASSPHRASE, ADMIN_DATABASE_URL (a role allowed to CREATE DATABASE), BACKUP_DIR
set -euo pipefail
: "${BACKUP_PASSPHRASE:?}"; : "${ADMIN_DATABASE_URL:?}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
TS="${1:-$(ls -1 "$BACKUP_DIR"/db-*.dump.enc | sort | tail -1 | sed -E 's/.*db-(.*)\.dump\.enc/\1/')}"
DRILL_DB="restore_drill_$(date +%s)"
dec() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$1"; }
echo "→ verifying checksums for $TS"; ( cd "$BACKUP_DIR" && sha256sum -c "SHA256SUMS-$TS" )
psql "$ADMIN_DATABASE_URL" -qc "CREATE DATABASE $DRILL_DB"
DRILL_URL="${ADMIN_DATABASE_URL%/*}/$DRILL_DB"
trap 'psql "$ADMIN_DATABASE_URL" -qc "DROP DATABASE IF EXISTS $DRILL_DB" >/dev/null' EXIT
T0=$(date +%s)
dec "$BACKUP_DIR/db-$TS.dump.enc" | pg_restore --no-owner --dbname="$DRILL_URL"
TMP=$(mktemp -d); dec "$BACKUP_DIR/docs-$TS.tgz.enc" | tar -C "$TMP" -xzf -
echo "→ restored in $(( $(date +%s) - T0 ))s; running verification"
psql "$DRILL_URL" -Atc "SELECT 'users='||count(*) FROM users UNION ALL SELECT 'policies='||count(*) FROM policies UNION ALL SELECT 'claims='||count(*) FROM claims UNION ALL SELECT 'payments='||count(*) FROM payments UNION ALL SELECT 'audit_logs='||count(*) FROM audit_logs"
DUP=$(psql "$DRILL_URL" -Atc "SELECT count(*) FROM (SELECT claim_id FROM payments WHERE claim_id IS NOT NULL GROUP BY claim_id HAVING count(*)>1) x")
[ "$DUP" = "0" ] || { echo "✖ duplicate payouts found in restored data"; exit 1; }
psql "$DRILL_URL" -qc "UPDATE audit_logs SET action='X' WHERE false" >/dev/null 2>&1 || true
TRIG=$(psql "$DRILL_URL" -Atc "SELECT count(*) FROM pg_trigger WHERE tgname='audit_logs_no_update'")
[ "$TRIG" = "1" ] || { echo "✖ audit immutability trigger missing after restore"; exit 1; }
DOCS=$(psql "$DRILL_URL" -Atc "SELECT count(*) FROM documents"); FILES=$(find "$TMP" -type f | wc -l)
echo "documents rows=$DOCS files=$FILES"; [ "$FILES" -ge "$DOCS" ] || { echo "✖ document files missing"; exit 1; }
rm -rf "$TMP"
echo "✔ restore drill passed for backup $TS"
