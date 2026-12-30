#!/usr/bin/env bash
# Sends a built site to Amplify Hosting and waits until it is live.
#
#   scripts/deploy-site.sh <app id> <staging|live> <folder> [profile]
#
# With a profile on the owner's Mac; without one in GitHub Actions, which has signed in already.
set -euo pipefail

app="${1:?app id}"
branch="${2:?staging or live}"
folder="${3:?folder with the built site}"
profile="${4:-}"
root="$(cd "$(dirname "$0")/.." && pwd)"

[ -s "$folder/index.html" ] || { echo "$folder/index.html is missing or empty: nothing is sent." >&2; exit 1; }
[ -s "$folder/404.html" ] || { echo "$folder/404.html is missing or empty: nothing is sent." >&2; exit 1; }
"$root/scripts/assert-account.sh" ${profile:+"$profile"}

region="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["region"])' "$root/aws-identity.json")"
amplify() { aws amplify "$@" --region "$region" ${profile:+--profile "$profile"}; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# The files themselves, not the folder around them. "." takes .well-known along.
(cd "$folder" && zip -qr -X "$work/site.zip" . -x '*.DS_Store')

amplify create-deployment --app-id "$app" --branch-name "$branch" --output json > "$work/new.json"
job="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["jobId"])' "$work/new.json")"
# The upload address is a key for a few minutes, so it goes to curl in a file and never on screen.
python3 -c 'import json,sys; print("url = \"%s\"" % json.load(open(sys.argv[1]))["zipUploadUrl"])' "$work/new.json" > "$work/upload"
curl --fail --silent --show-error --request PUT --header 'Content-Type: application/zip' \
  --upload-file "$work/site.zip" --config "$work/upload"
amplify start-deployment --app-id "$app" --branch-name "$branch" --job-id "$job" --output text > /dev/null

for _ in $(seq 60); do
  status="$(amplify get-job --app-id "$app" --branch-name "$branch" --job-id "$job" --query job.summary.status --output text)"
  case "$status" in
    SUCCEED) echo "Deployment $job is live."; exit 0 ;;
    FAILED | CANCELLED) echo "Deployment $job: $status." >&2; exit 1 ;;
  esac
  sleep 3
done
echo "Deployment $job is still not done after three minutes." >&2
exit 1
