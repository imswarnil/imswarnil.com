#!/usr/bin/env bash
# Sends a built site to Cloudflare:  scripts/deploy-edge.sh <folder> <host of the API in AWS>
# The headers are the ones Amplify and CloudFront would send (infra/lib/stacks/hosting-stack.ts).
set -euo pipefail
folder="$(cd "${1:?folder with the built site}" && pwd)"
host="${2:?host of the API}"
[[ "$host" =~ ^[a-z0-9]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com$ ]] || { echo "That is not an API address." >&2; exit 1; }
for page in index.html 404.html; do
  [ -s "$folder/$page" ] || { echo "$folder/$page is missing or empty: nothing is sent." >&2; exit 1; }
done
cd "$(dirname "$0")/.."
rm -rf edge/dist
cp -R "$folder" edge/dist
npx tsx scripts/edge-headers.ts > edge/dist/_headers
cd edge
npx --yes wrangler@4.177.0 deploy --var "API_HOST:$host"
