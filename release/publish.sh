#!/bin/sh
# Puts the app built in $1 on GitHub Releases as the version installed apps move to (ADR-0006).
# VERSION and SHA say what it was built from. Nothing happens when that version or a later one is already out.
set -eu

tags=$(gh api --paginate "repos/$GITHUB_REPOSITORY/git/matching-refs/tags/v" --jq '.[].ref')
newest=$(printf '%s\nv%s\n' "$tags" "$VERSION" | sed 's|^refs/tags/||' | sort -V | tail -1)
case "$tags" in *"refs/tags/$newest"*)
  echo "$newest 이 이미 나갔다. $VERSION 은 올리지 않는다."
  exit 0
esac

cd "$1"
jq -n --arg version "$VERSION" --rawfile signature ZK-Note_aarch64.app.tar.gz.sig \
  --arg url "https://github.com/$GITHUB_REPOSITORY/releases/download/v$VERSION/ZK-Note_aarch64.app.tar.gz" \
  '{version: $version, pub_date: (now | todate), platforms: {"darwin-aarch64": {signature: $signature, url: $url}}}' \
  >latest.json

# gh keeps the release a draft until every file is up, so installed apps never see half of one.
gh release create "v$VERSION" --repo "$GITHUB_REPOSITORY" --target "$SHA" --latest --title "v$VERSION" --notes "커밋 $SHA" \
  ZK-Note_aarch64.app.tar.gz ZK-Note_aarch64.app.tar.gz.sig latest.json
