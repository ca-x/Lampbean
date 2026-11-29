"""Collect independently built platform archives into one verified release directory."""
import argparse
import hashlib
import shutil
from pathlib import Path


def collect(incoming, output, version):
    expected = {
        f"lampbean-{version}-x86_64-unknown-linux-musl.tar.gz",
        f"lampbean-{version}-x86_64-pc-windows-msvc.zip",
        f"lampbean-{version}-aarch64-apple-darwin.tar.gz",
        f"Lampbean-{version}-linux-x86_64.tar.gz",
        f"lampbean-{version}-1-x86_64.pkg.tar.zst",
        f"Lampbean-{version}-windows-x86_64.zip",
        f"Lampbean-{version}-macos.zip",
        f"Lampbean-{version}-android-arm64-v8a-x86_64.apk",
        f"Lampbean-{version}-ios-simulator.zip",
        f"Lampbean-{version}-ios.zip",
        f"lampbean-{version}-linux-amd64.tar.gz",
    }
    optional = {f"Lampbean-{version}-ios-arm64.ipa", f"Lampbean-{version}-windows-x86_64-setup.exe"}
    files = {}
    for path in incoming.rglob("*"):
        if path.is_file():
            if path.name in files or path.stat().st_size == 0:
                raise SystemExit(f"Duplicate or empty release asset: {path}")
            files[path.name] = path
    if missing := expected - files.keys():
        raise SystemExit(f"Missing assets: {sorted(missing)}")
    if extra := files.keys() - expected - optional:
        raise SystemExit(f"Unexpected release assets: {sorted(extra)}")
    output.mkdir()
    with (output / "SHA256SUMS").open("w", encoding="ascii", newline="\n") as checksums:
        for name, source in sorted(files.items()):
            target = output / name
            shutil.copyfile(source, target)
            with target.open("rb") as asset:
                digest = hashlib.file_digest(asset, "sha256").hexdigest()
            print(f"{digest}  {name}", file=checksums)
            print(f"{target.name} ({target.stat().st_size:,} bytes)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("incoming", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("version")
    options = parser.parse_args()
    collect(options.incoming, options.output, options.version)
