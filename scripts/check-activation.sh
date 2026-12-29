#!/bin/bash
# Is the project switched on yet?
#
# On 2026-12-29 thirteen services refused every call with "needs a subscription for the
# service". That means AWS has not finished activating the project. It is not about Regions
# or permissions, and nothing in this folder can fix it: the owner is handling it with AWS.
#
# This makes ONE harmless read-only call to each of the thirteen and prints a pass/fail
# table. One try each, no retries, no workarounds. Run it at the start of every session.
# Phase 4 does not start until every row passes and the owner says "go".
#
#   scripts/check-activation.sh              uses the profile imswarnil
#   scripts/check-activation.sh imswarnil-agent
#
# Exit status: 0 only when all thirteen pass.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONF="$ROOT/aws-identity.json"
PROFILE="${1:-imswarnil}"

# Right project, and a profile from the allowed list, before anything else is called.
"$ROOT/scripts/assert-account.sh" "$PROFILE" || exit 1

REGION="$(jq -r '.region // ""' "$CONF")"
[ -n "$REGION" ] || { echo "check-activation: no region in aws-identity.json." >&2; exit 1; }

export AWS_MAX_ATTEMPTS=1   # a refusal is an answer, not something to retry
export AWS_PAGER=""

pass=0; total=0

check() { # label, then the aws arguments
  local label="$1"; shift
  local out rc result detail
  out="$(aws "$@" --profile "$PROFILE" --region "$REGION" --output json --no-paginate \
        --cli-connect-timeout 10 --cli-read-timeout 20 2>&1)"; rc=$?
  total=$((total+1))
  if [ "$rc" = 0 ]; then
    result="pass"; detail="answers"; pass=$((pass+1))
  elif printf '%s' "$out" | grep -Eq 'OptInRequired|SubscriptionRequiredException|NotSignedUp|needs a subscription|not signed up'; then
    result="FAIL"; detail="not activated yet"
  elif printf '%s' "$out" | grep -Eqi 'explicit deny'; then
    result="FAIL"; detail="refused by an AWS policy (not expected here: tell the owner)"
  elif printf '%s' "$out" | grep -Eqi 'expired|Unable to locate credentials|aws login'; then
    result="FAIL"; detail="the sign-in has run out: the owner runs aws login"
  else
    result="FAIL"; detail="$(printf '%s' "$out" | grep -v '^$' | head -1 | cut -c1-90)"
  fi
  printf '  %-18s %-5s %s\n' "$label" "$result" "$detail"
}

echo "Activation check: project $(jq -r .project_account_id "$CONF"), $REGION, $(date -u +%Y-%m-%dT%H:%MZ)"
printf '  %-18s %-5s %s\n' "Service" "" "What happened"
check "S3"              s3api list-buckets
check "CloudFormation"  cloudformation list-stacks --stack-status-filter CREATE_COMPLETE
check "Lambda"          lambda list-functions --max-items 1
check "SNS"             sns list-topics
check "KMS"             kms list-keys --limit 1
check "Systems Manager" ssm describe-parameters --max-results 1
check "API Gateway"     apigateway get-rest-apis --limit 1
check "ACM"             acm list-certificates --max-items 1
check "AWS WAF"         wafv2 list-web-acls --scope REGIONAL --limit 1
check "CloudFront"      cloudfront list-distributions --max-items 1
check "CloudWatch"      cloudwatch describe-alarms --max-records 1
check "CloudWatch Logs" logs describe-log-groups --limit 1
check "AWS Config"      configservice describe-configuration-recorders

echo
if [ "$pass" = "$total" ]; then
  echo "$pass of $total pass. The project is switched on. Phase 4 still waits for the owner's \"go\"."
else
  echo "$pass of $total pass. The project is not fully switched on. Nothing to do here but wait:"
  echo "the owner is handling it with AWS. No retries, no workarounds, no Phase 4."
fi
[ "$pass" = "$total" ]
