#!/usr/bin/env bash
set -euo pipefail

assets=$1
version=$2
tag="v$version"
commit=${RELEASE_SHA:-$GITHUB_SHA}
notes="docs/releases/$tag.md"
test -f "$notes"
(cd "$assets" && sha256sum --check --strict SHA256SUMS)

# A rerun may resume a draft, but a version can only refer to one commit.
if git ls-remote --exit-code origin "refs/tags/$tag" > /dev/null; then
  git fetch --no-tags origin "refs/tags/$tag"
  test "$(git rev-parse 'FETCH_HEAD^{commit}')" = "$commit"
fi
if draft=$(gh release view "$tag" --json isDraft --jq .isDraft); then
  if [[ "$draft" == true ]]; then
    test "$(gh release view "$tag" --json targetCommitish --jq .targetCommitish)" = "$commit"
  fi
else
  gh release create "$tag" --target "$commit" --title "Lampbean $tag" --notes-file "$notes" --draft
  draft=true
fi
if [[ "$draft" == true ]]; then
  gh release upload "$tag" "$assets"/* --clobber
fi

# Verify GitHub's digests before making the downloads public.
gh release view "$tag" --json assets --jq '.assets[] | [(.digest | sub("^sha256:"; "")), .name] | join("  ")' \
  | LC_ALL=C sort -k2 > "$RUNNER_TEMP/github-checksums"
(cd "$assets" && sha256sum -- *) | LC_ALL=C sort -k2 > "$RUNNER_TEMP/local-checksums"
diff -u "$RUNNER_TEMP/local-checksums" "$RUNNER_TEMP/github-checksums"

if [[ "$draft" == true ]]; then
  gh release edit "$tag" --draft=false
fi
