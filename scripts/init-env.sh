#!/usr/bin/env sh
# Creates .env from .env.example with freshly generated random secrets (never committed).
set -eu
cd "$(dirname "$0")/.."
if [ -f .env ]; then echo ".env already exists — leaving it untouched"; exit 0; fi
rand() { openssl rand -hex "$1"; }
sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(rand 16)/" \
    -e "s/^JWT_ACCESS_SECRET=.*/JWT_ACCESS_SECRET=$(rand 32)/" \
    -e "s/^FIELD_ENCRYPTION_KEY=.*/FIELD_ENCRYPTION_KEY=$(rand 32)/" \
    -e "s/^PAYMENT_WEBHOOK_SECRET=.*/PAYMENT_WEBHOOK_SECRET=$(rand 24)/" \
    -e "s/^ENGINE_API_KEY=.*/ENGINE_API_KEY=$(rand 24)/" .env.example > .env
echo "✔ .env created with random secrets"
