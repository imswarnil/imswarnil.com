#!/usr/bin/env bash
# Which commit goes out, and under which number. Used by .github/workflows/site.yml.
#
#   TARGET=staging|production  SIZE=patch|minor|major  GO_BACK_TO=v1.2.3 or empty
#
# Prints commit=, version=, previous= and new= for the workflow. It changes nothing.
set -euo pipefail

stop() {
  echo "next-version: $1" >&2
  exit 1
}

target="${TARGET:-staging}"
size="${SIZE:-patch}"
back="${GO_BACK_TO:-}"
numbered='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'

commit="$(git rev-parse HEAD)"
last="$(git tag --list 'v*' --sort=-v:refname | grep -E "$numbered" | head -n 1 || true)"

if [ "$target" = staging ]; then
  printf 'commit=%s\nversion=\nprevious=%s\nnew=false\n' "$commit" "$last"
  exit 0
fi
[ "$target" = production ] || stop "the target is staging or production."

if [ -n "$back" ]; then
  [[ "$back" =~ $numbered ]] || stop "'go back to' must look like v1.4.2."
  commit="$(git rev-parse --verify --quiet "refs/tags/$back^{commit}")" || stop "there is no version $back."
  printf 'commit=%s\nversion=%s\nprevious=%s\nnew=false\n' "$commit" "$back" "$last"
  exit 0
fi

if [ -n "$last" ] && [ "$(git rev-parse "refs/tags/$last^{commit}")" = "$commit" ]; then
  stop "this commit is already released as $last."
fi

# Only what staging has may go live. GitHub keeps a record of every deploy to an environment.
seen=""
for id in $(gh api "repos/$GITHUB_REPOSITORY/deployments?environment=staging&sha=$commit" --jq '.[].id'); do
  state="$(gh api "repos/$GITHUB_REPOSITORY/deployments/$id/statuses" --jq '[.[].state] | any(. == "success")')"
  if [ "$state" = true ]; then
    seen=yes
    break
  fi
done
[ -n "$seen" ] || stop "staging does not have this commit yet. Put it there first."

if [ -z "$last" ]; then
  version=v1.0.0
else
  [[ "$last" =~ $numbered ]]
  major="${BASH_REMATCH[1]}" minor="${BASH_REMATCH[2]}" patch="${BASH_REMATCH[3]}"
  case "$size" in
    major) version="v$((major + 1)).0.0" ;;
    minor) version="v$major.$((minor + 1)).0" ;;
    patch) version="v$major.$minor.$((patch + 1))" ;;
    *) stop "the size is patch, minor or major." ;;
  esac
fi
printf 'commit=%s\nversion=%s\nprevious=%s\nnew=true\n' "$commit" "$version" "$last"
