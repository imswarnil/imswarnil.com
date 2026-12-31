#!/usr/bin/env bash
# Sends a built site to Cloudflare:
#   scripts/deploy-edge.sh <staging|live> <folder with the built site> [host of the API in AWS]
# Without a host there is no /api/, so the site must be built without forms (no *_ENDPOINT).
# "live" replaces what stands at imswarnil.com, and asks for that name to be typed first.
# DRY_RUN=1 before it does everything but send, and so asks nothing.
set -euo pipefail
stop() { echo "deploy-edge: $1 Nothing was sent." >&2; exit 1; }
stage="${1:?staging or live}"
folder="$(cd "${2:?folder with the built site}" && pwd)"
host="${3:-}"
case "$stage" in
  staging) config=wrangler.jsonc login=https://staging.imswarnil.com/login ;;
  live) config=wrangler.live.jsonc login=https://imswarnil.com/login ;;
  *) stop "Say staging or live." ;;
esac
for page in index.html 404.html ads.txt nav/v1.js; do
  [ -s "$folder/$page" ] || stop "$folder/$page is missing or empty."
done
# A page for search engines never goes to staging, and a hidden one never goes live.
if grep -q 'content="noindex' "$folder/index.html"; then built=staging; else built=live; fi
[ "$built" = "$stage" ] || stop "This folder was built for $built (SITE_STAGE), not for $stage."

vars=()
if [ -n "$host" ]; then
  [[ "$host" =~ ^[a-z0-9]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com$ ]] || stop "That is not an API address."
  vars+=(--var "API_HOST:$host")
  if grep -rq 'data-api=' --include='*.html' "$folder"; then vars+=(--var "COMMUNITY:on"); fi
elif grep -rqE 'action="[^"]*/api/|data-api=' --include='*.html' "$folder"; then
  stop "The site has forms and no API to send them to."
fi
# Old addresses like /login/ go to the login only when the site itself was built with one, and the
# login of the other stage would never let anybody in.
found="$(grep -oE 'data-login="[^"]+"' "$folder/index.html" | head -n 1 | cut -d'"' -f2 || true)"
if [ -n "$found" ]; then
  [ "$found" = "$login" ] || stop "The site was built with the login $found, not $login."
  vars+=(--var "LOGIN_ADDRESS:$login")
fi

# Courses, projects and the library's pictures come from the console's Worker, at this name. Until it
# answers there, a site that asks for it would have no courses: send the console's Worker first.
library=https://library.imswarnil.com
if [ -z "${DRY_RUN:-}" ] && ! curl -fsS --max-time 20 -o /dev/null "$library/works/course"; then
  stop "$library does not answer yet. Send the console's Worker first."
fi

cd "$(dirname "$0")/.."
if [ "$stage" = live ] && [ "${CI:-}" != true ] && [ -z "${DRY_RUN:-}" ]; then
  read -r -p "This replaces the site at imswarnil.com. Type that name to go on: " name
  [ "$name" = imswarnil.com ] || stop "That is not the name."
fi
rm -rf edge/dist
cp -R "$folder" edge/dist
node edge/headers.js "$stage" > edge/dist/_headers
cd edge
npx --yes wrangler@4.177.0 deploy -c "$config" ${vars[@]+"${vars[@]}"} ${DRY_RUN:+--dry-run}
