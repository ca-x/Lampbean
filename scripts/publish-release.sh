#!/usr/bin/env bash
set -euo pipefail

assets=$1
version=$2
tag="v$version"
notes="docs/releases/$tag.md"
test -f "$notes"
# The workflow token can tag the triggering commit, not arbitrary earlier commits.
# Source equality was checked before download; record the exact build in the notes.
if [[ -n ${BUILD_SHA:-} && $BUILD_SHA != "$GITHUB_SHA" ]]; then
  cp "$notes" "$RUNNER_TEMP/notes.md"
  notes="$RUNNER_TEMP/notes.md"
  printf '\n[二进制构建源码 / Binary build source](https://github.com/%s/commit/%s)\n' "$GITHUB_REPOSITORY" "$BUILD_SHA" >> "$notes"
fi
(cd "$assets" && sha256sum --check --strict SHA256SUMS)

# A rerun may resume a draft, but a version can only refer to one commit.
if git ls-remote --exit-code origin "refs/tags/$tag" > /dev/null; then
  git fetch --no-tags origin "refs/tags/$tag"
  test "$(git rev-parse 'FETCH_HEAD^{commit}')" = "$GITHUB_SHA"
fi
if draft=$(gh release view "$tag" --json isDraft --jq .isDraft); then
  if [[ "$draft" == true ]]; then
    test "$(gh release view "$tag" --json targetCommitish --jq .targetCommitish)" = "$GITHUB_SHA"
  fi
else
  gh release create "$tag" --target "$GITHUB_SHA" --title "Lampbean $tag" --notes-file "$notes" --draft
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
