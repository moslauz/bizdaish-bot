#!/usr/bin/env bash
# Cloudflare'ga joylash (wrangler'siz, faqat API orqali).
# Kerak: CF_ACCOUNT_ID, CF_API_TOKEN (Workers Scripts:Edit, D1:Edit), D1_ID, PUBLIC_URL
# BOT_TOKEN bu yerda yo'q — u Cloudflare panelida "Secret" sifatida saqlanadi va qayta joylashda o'chmaydi.
set -euo pipefail
cd "$(dirname "$0")"
: "${CF_ACCOUNT_ID:?}" "${CF_API_TOKEN:?}" "${D1_ID:?}" "${PUBLIC_URL:?}"
NAME="${WORKER_NAME:-bizdaish}"
API="https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID"
AUTH=(-H "Authorization: Bearer $CF_API_TOKEN")

npm run build >/dev/null

# Durable Object klassi faqat birinchi marta yaratiladi
TAG=$(curl -s "${AUTH[@]}" "$API/workers/scripts" | python3 -c "
import json,sys
for s in json.load(sys.stdin).get('result') or []:
    if s['id']=='$NAME': print(s.get('migration_tag') or '')")
if [ -z "$TAG" ]; then MIG='"migrations":{"new_tag":"v1","new_sqlite_classes":["Scheduler"]},'; else MIG=''; fi

META=$(cat <<JSON
{"main_module":"worker.js","compatibility_date":"2026-12-01",$MIG
 "bindings":[
  {"type":"ai","name":"AI"},
  {"type":"d1","name":"DB","id":"$D1_ID"},
  {"type":"durable_object_namespace","name":"SCHED","class_name":"Scheduler"},
  {"type":"plain_text","name":"PUBLIC_URL","text":"$PUBLIC_URL"},
  {"type":"service","name":"KQ","service":"kanalqidiruv"}
 ],
 "keep_bindings":["secret_text"],
 "observability":{"enabled":true}}
JSON
)
curl -s "${AUTH[@]}" -X PUT "$API/workers/scripts/$NAME" \
  -F "metadata=$META;type=application/json" \
  -F "worker.js=@dist/worker.js;type=application/javascript+module" | python3 -c "
import json,sys; d=json.load(sys.stdin); print('joylandi' if d['success'] else d['errors'])"
