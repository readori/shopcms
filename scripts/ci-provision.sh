#!/usr/bin/env bash
# One-click deploy, step 1: make sure the Cloudflare resources exist, then render
# the production wrangler.jsonc from wrangler.template.jsonc.
#
# Idempotent by design — every run (first deploy or the hundredth) does the same
# thing: find the D1 database by name or create it, create each R2 bucket only if
# it is missing. Nothing is ever deleted or recreated, so data survives redeploys.
#
# Inputs (env): CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (required, read by
# wrangler); optional overrides CF_WORKER_NAME, CF_D1_NAME, CF_R2_BUCKET,
# CF_R2_FILES_BUCKET, CF_STORE_NAME, CF_TIME_ZONE, CF_D1_LOCATION.
# Output: ./wrangler.jsonc, plus `worker_name=` / `d1_name=` lines on $GITHUB_OUTPUT
# when running in Actions.
set -euo pipefail

# WRANGLER override exists only so the script can be exercised against a stub.
W="${WRANGLER:-npx --no-install wrangler}"

WORKER_NAME="${CF_WORKER_NAME:-qiwu-shop}"
D1_NAME="${CF_D1_NAME:-${WORKER_NAME}-db}"
BUCKET="${CF_R2_BUCKET:-${WORKER_NAME}-images}"
FILES_BUCKET="${CF_R2_FILES_BUCKET:-${WORKER_NAME}-files}"
STORE_NAME="${CF_STORE_NAME:-栖物 QIWU}"
TIME_ZONE="${CF_TIME_ZONE:-UTC}"

# Names end up in sed replacements and JSON; allow only what Cloudflare allows.
for pair in "WORKER_NAME=$WORKER_NAME" "D1_NAME=$D1_NAME" "BUCKET=$BUCKET" "FILES_BUCKET=$FILES_BUCKET"; do
  value="${pair#*=}"
  if [[ ! "$value" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]]; then
    echo "::error::${pair%%=*} must be 3–63 chars of lowercase letters, digits and hyphens (got '$value')"
    exit 1
  fi
done
# The store name and time zone go into JSON strings via sed: forbid the
# characters that could break out of either.
if [[ "$STORE_NAME" == *[\"\\\|]* || "$TIME_ZONE" == *[\"\\\|]* ]]; then
  echo "::error::CF_STORE_NAME / CF_TIME_ZONE must not contain \" \\ or |"
  exit 1
fi

echo "▸ D1: looking for '$D1_NAME'…"
d1_id() {
  $W d1 list --json | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const a = s.indexOf("["), b = s.lastIndexOf("]");
      const rows = a >= 0 && b > a ? JSON.parse(s.slice(a, b + 1)) : [];
      const hit = rows.find((r) => r.name === process.argv[1]);
      process.stdout.write(hit ? (hit.uuid || hit.database_id || "") : "");
    });' "$D1_NAME"
}
DB_ID="$(d1_id)"
if [ -z "$DB_ID" ]; then
  echo "  not found — creating"
  if [ -n "${CF_D1_LOCATION:-}" ]; then
    $W d1 create "$D1_NAME" --location "$CF_D1_LOCATION" >/dev/null
  else
    $W d1 create "$D1_NAME" >/dev/null
  fi
  DB_ID="$(d1_id)"
fi
if [[ ! "$DB_ID" =~ ^[0-9a-f-]{36}$ ]]; then
  echo "::error::Could not resolve the D1 database id for '$D1_NAME'"
  exit 1
fi
echo "  using $DB_ID"

for b in "$BUCKET" "$FILES_BUCKET"; do
  echo "▸ R2: bucket '$b'…"
  if $W r2 bucket info "$b" --json >/dev/null 2>&1; then
    echo "  exists"
  else
    echo "  missing — creating"
    if ! $W r2 bucket create "$b"; then
      echo "::error::Creating R2 bucket '$b' failed. R2 must be enabled once for the account (Cloudflare dashboard → R2 → Purchase/enable; the free tier is fine), and the API token needs R2 edit permission."
      exit 1
    fi
  fi
done

echo "▸ Rendering wrangler.jsonc"
sed \
  -e "s|__NAME__|$WORKER_NAME|g" \
  -e "s|__DB_NAME__|$D1_NAME|g" \
  -e "s|__DB_ID__|$DB_ID|g" \
  -e "s|__BUCKET__|$BUCKET|g" \
  -e "s|__FILES_BUCKET__|$FILES_BUCKET|g" \
  -e "s|\"STORE_NAME\": \"My Shop\"|\"STORE_NAME\": \"$STORE_NAME\"|" \
  -e "s|\"TIME_ZONE\": \"UTC\"|\"TIME_ZONE\": \"$TIME_ZONE\"|" \
  wrangler.template.jsonc > wrangler.jsonc

if grep -q '__[A-Z_]*__' wrangler.jsonc; then
  echo "::error::Unrendered placeholder left in wrangler.jsonc"
  exit 1
fi

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "worker_name=$WORKER_NAME" >> "$GITHUB_OUTPUT"
  echo "d1_name=$D1_NAME" >> "$GITHUB_OUTPUT"
fi
echo "✓ Resources ready: worker=$WORKER_NAME d1=$D1_NAME r2=$BUCKET,$FILES_BUCKET"
