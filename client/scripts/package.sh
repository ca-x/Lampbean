#!/usr/bin/env bash
set -euo pipefail

client=$(cd "$(dirname "$0")/.." && pwd)
cli=${NSH:-nsh}
target=${1:-web}
if [ "$#" -gt 0 ]; then shift; fi
case "$target" in
  ios|ios-simulator|macos)
    if [ "$(uname -s)" != Darwin ]; then
      echo "Package $target on a macOS host with the Apple SDK and tools." >&2
      exit 1
    fi
    ;;
esac
version=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$client/nsh.json")
dist="$client/dist"
out="$client/.nsh/out/$target"
case "$target" in
  linux|windows|android|ios|ios-simulator|macos)
    NSH="$cli" python3 "$client/../scripts/package.py" web
    ;;
esac
mkdir -p "$dist"
case "$target" in
  web)
    stage=$(mktemp -d "$client/.web-build.XXXXXX")
    trap 'rm -rf -- "$stage"' EXIT
    "$cli" package "$client/web" --target web --out "$stage" "$@"
    test -s "$stage/Lampbean/index.html"
    if [ -e "$client/dist-web" ]; then mv "$client/dist-web" "$stage/previous"; fi
    if ! mv "$stage/Lampbean" "$client/dist-web"; then
      if [ -d "$stage/previous" ]; then mv "$stage/previous" "$client/dist-web"; fi
      exit 1
    fi
    ;;
  linux)
    pkg-config --exists webkitgtk-6.0 || { echo 'Install the WebKitGTK 6.0 development files to build the embedded reader.' >&2; exit 1; }
    "$cli" package "$client" --target linux --out "$out" "$@"
    python3 "$client/scripts/desktop_names.py" linux "$out"
    install -m644 "$out/Lampbean.tar.gz" "$dist/Lampbean-$version-linux-$(uname -m).tar.gz"
    if command -v makepkg >/dev/null && [ "$(uname -m)" = x86_64 ]; then
      stage=$(mktemp -d "$client/.nsh/arch.XXXXXX")
      trap 'rm -rf -- "$stage"' EXIT
      cp "$client/scripts/PKGBUILD" "$stage/"
      (cd "$stage" && LAMPBEAN_FILES="$out/Lampbean" LAMPBEAN_VERSION="$version" PKGDEST="$dist" makepkg --nodeps --force)
    fi
    ;;
  android)
    has_abi=false
    for arg in "$@"; do
      case "$arg" in --abi|--abi=*) has_abi=true ;; esac
    done
    if [ "$has_abi" = false ]; then set -- --abi arm64-v8a,x86_64 "$@"; fi
    "$cli" package "$client" --target android --out "$out" "$@" --name @string/app_name
    apk="$out/@string/app_name.apk"
    abis=$(python3 - "$apk" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as apk:
    print("-".join(sorted({p.split("/")[1] for p in apk.namelist() if p.startswith("lib/") and p.endswith(".so")})))
PY
)
    install -m644 "$apk" "$dist/Lampbean-$version-android-$abis.apk"
    ;;
  windows)
    "$cli" package "$client" --target windows --out "$out" "$@"
    python3 "$client/scripts/desktop_names.py" windows "$out"
    install -m644 "$out/Lampbean.zip" "$dist/Lampbean-$version-windows-x86_64.zip"
    ;;
  ios|ios-simulator|macos)
    # A successful unsigned NSH package leaves any older IPA in its output directory.
    if [ "$target" = ios ]; then rm -f -- "$out/Lampbean.ipa"; fi
    "$cli" package "$client" --target "$target" --out "$out" "$@"
    if [ "$target" = ios ] && [ -f "$out/Lampbean.ipa" ]; then
      install -m644 "$out/Lampbean.ipa" "$dist/Lampbean-$version-ios-arm64.ipa"
    fi
    ;;
  *) echo "Usage: package.sh {web|linux|macos|windows|android|ios|ios-simulator} [NSH options]" >&2; exit 2 ;;
esac
