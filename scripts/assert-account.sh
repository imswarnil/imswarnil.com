#!/bin/bash
# Fails unless the signed-in AWS identity is the IMSWARNIL project.
# Every script and workflow that touches AWS calls this first.
#
#   scripts/assert-account.sh imswarnil        on this computer: name the profile
#   scripts/assert-account.sh                  in GitHub Actions only: uses the job's role
#
# The expected account ID and the allowed profiles are in aws-identity.json.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONF="$ROOT/aws-identity.json"
JQ="$(command -v jq || true)"
[ -n "$JQ" ] || { echo "assert-account: jq is needed and was not found." >&2; exit 1; }
[ -r "$CONF" ] || { echo "assert-account: $CONF is missing." >&2; exit 1; }

EXPECTED="$("$JQ" -r '.project_account_id // ""' "$CONF")"
if ! [[ "$EXPECTED" =~ ^[0-9]{12}$ ]]; then
  echo "assert-account: project_account_id in aws-identity.json is not set to 12 digits. Refusing to go on." >&2
  exit 1
fi

PROFILE="${1:-}"
if [ -z "$PROFILE" ]; then
  if [ "${GITHUB_ACTIONS:-}" != "true" ]; then
    echo "assert-account: name the profile, for example: scripts/assert-account.sh imswarnil" >&2
    exit 1
  fi
  ACTUAL="$(aws sts get-caller-identity --query Account --output text)"
else
  if ! "$JQ" -e --arg p "$PROFILE" '.allowed_profiles | index($p)' "$CONF" >/dev/null; then
    echo "assert-account: '$PROFILE' is not one of this project's profiles ($("$JQ" -r '.allowed_profiles | join(", ")' "$CONF"))." >&2
    exit 1
  fi
  ACTUAL="$(aws sts get-caller-identity --profile "$PROFILE" --query Account --output text)"
fi

if [ "$ACTUAL" != "$EXPECTED" ]; then
  echo "assert-account: WRONG ACCOUNT. Signed in to $ACTUAL, but this project is $EXPECTED." >&2
  [ -n "$PROFILE" ] && echo "assert-account: sign out with: aws logout --profile $PROFILE" >&2
  exit 1
fi
echo "assert-account: ok, account $ACTUAL is the IMSWARNIL project."
