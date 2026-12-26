"""Build Lampbean distributables. Run from any directory with Rust, Node and NSH available."""
import argparse
import gzip
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
NSH = os.environ.get("NSH", "nsh")
APPLE_TARGETS = {"macos", "ios", "ios-simulator"}
ANDROID_ABIS = ("arm64-v8a", "x86_64")
ANDROID_LABEL = "@string/app_name"


def app_manifest():
    return json.loads((ROOT / "client/nsh.json").read_text(encoding="utf-8"))


def run(args, cwd=ROOT):
    subprocess.run([str(a) for a in args], cwd=cwd, check=True)


def reader():
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise SystemExit("npm is required to build the embedded reader")
    run([npm, "ci", "--no-audit", "--no-fund"], ROOT / "web")
    run([npm, "run", "build"], ROOT / "web")


def check_reader():
    assets = ROOT / "web/assets"
    for name in ("library.html", "reader.html", "import.html", "transfer.html", "fluent.js",
                 "app/library.js", "app/reader-controls.js", "app/utility-controls.js", "app/ui.css", "app/version.js",
                 "app/type/typography.css", "app/type/HelixMono-Regular.woff2", "app/type/LXGWWenKai-Regular.woff2",
                 "app/type/MapleMono-CN-Regular.woff2", "pdf/pdf.mjs", "pdf/worker.mjs", "pdf/cmaps/Adobe-GB1-UCS2.bcmap", "pdf/standard_fonts/FoxitFixed.pfb"):
        if not (assets / name).is_file():
            raise SystemExit(f"Missing reader asset {name}. Run scripts/package.py web to prepare both frontends.")


def check_web(site):
    index = site / "index.html"
    if not index.is_file():
        raise SystemExit(f"Missing {index}. Run scripts/package.py web to build the NSH shell.")
    marker = re.search(r'<script\b[^>]*\bid="nsh-app"[^>]*>(.*?)</script>', index.read_text(encoding="utf-8"), re.S)
    if not marker:
        raise SystemExit(f"{index} has no NSH app manifest.")
    manifest = json.loads(marker.group(1))
    files = [manifest[k] for k in ("code", "runtime", "wasm", "host")]
    for name in [*files, *manifest["assets"].values()]:
        if not (site / name).is_file():
            raise SystemExit(f"Missing NSH shell asset {name} in {site}. Run scripts/package.py web.")


def web():
    client = ROOT / "client"
    destination = client / "dist-web"
    app_name = json.loads((client / "web/nsh.json").read_text(encoding="utf-8"))["name"]
    with tempfile.TemporaryDirectory(prefix=".web-build.", dir=client) as work:
        stage = Path(work)
        run([NSH, "package", client / "web", "--target", "web", "--out", stage])
        site = stage / app_name
        check_web(site)
        previous = stage / "previous"
        if destination.exists():
            destination.rename(previous)
        try:
            site.rename(destination)
        except OSError:
            if previous.exists():
                previous.rename(destination)
            raise


def prepare_frontends(prepared=False):
    if not prepared:
        reader()
    check_reader()
    if prepared:
        check_web(ROOT / "client/dist-web")
    else:
        web()


def binaries(triple=None):
    args = ["cargo", "build", "--release", "--locked", "-p", "rd-api", "--bins"]
    if triple:
        args.extend(["--target", triple])
    run(args)
    meta = json.loads(subprocess.check_output(["cargo", "metadata", "--no-deps", "--format-version=1"], cwd=ROOT))
    target = Path(meta["target_directory"]) / (triple or "") / "release"
    windows = "windows" in triple if triple else os.name == "nt"
    suffix = ".exe" if windows else ""
    host = triple or f"{platform.system().lower()}-{platform.machine().lower()}"
    base = f"lampbean-{app_manifest()['version']}-{host}"
    output = DIST / "binary"
    output.mkdir(parents=True, exist_ok=True)
    files = [(target / (name + suffix), name + suffix) for name in ("rd-local", "rd-server")]
    for name in ["LICENSE", "README.md", "README.en.md", "docs/reading-features.md", "docs/performance.md"]:
        files.append((ROOT / name, name))
    files.extend((p, p.relative_to(ROOT).as_posix()) for p in sorted((ROOT/"docs/screenshots").glob("*.png")))
    if windows:
        with zipfile.ZipFile(output / (base + ".zip"), "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for file, name in files:
                archive.write(file, base + "/" + name)
    else:
        with tarfile.open(output / (base + ".tar.gz"), "w:gz") as archive:
            for file, name in files:
                archive.add(file, arcname=base + "/" + name)


def docker():
    version = app_manifest()["version"]
    tag = "lampbean:" + version
    run(["docker", "build", "-t", tag, "."])
    architecture = subprocess.check_output(
        ["docker", "image", "inspect", "--format", "{{.Architecture}}", tag], text=True
    ).strip()
    directory = DIST / "docker"
    directory.mkdir(parents=True, exist_ok=True)
    output = directory / f"lampbean-{version}-linux-{architecture}.tar.gz"
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        saved = Path(temp) / "image.tar"
        run(["docker", "save", "-o", saved, tag])
        packed = Path(temp) / "image.tar.gz"
        with saved.open("rb") as source, gzip.open(packed, "wb", compresslevel=6) as dest:
            shutil.copyfileobj(source, dest)
        packed.replace(output)


def native(target):
    manifest = app_manifest()
    if target in APPLE_TARGETS:
        from apple_package import build
        build(target, manifest)
        return
    name, version = manifest["name"], manifest["version"]
    arch = {"amd64": "x86_64", "aarch64": "arm64"}.get(platform.machine().lower(), platform.machine().lower())
    stem = f"{name}-{version}-{target}"
    output = DIST / target
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f".{target}-", dir=DIST) as work:
        stage = Path(work)
        args = [NSH, "package", "--target", target, "--out", stage]
        if target == "android":
            # aapt2 links this reference to client/android/res before NSH signs the APK.
            args.extend(["--name", ANDROID_LABEL, "--abi", ",".join(ANDROID_ABIS), "--format", "apk"])
            key, alias = os.getenv("LAMPBEAN_KEYSTORE"), os.getenv("LAMPBEAN_KEY_ALIAS")
            if bool(key) != bool(alias):
                raise SystemExit("Set both LAMPBEAN_KEYSTORE and LAMPBEAN_KEY_ALIAS for Android signing.")
            if key:
                args.extend(["--keystore", Path(key).resolve(), "--key-alias", alias])
        if target == "linux":
            run(["pkg-config", "--exists", "webkitgtk-6.0"])
        run(args, ROOT / "client")
        if target in {"linux", "windows"}:
            run([sys.executable, ROOT / "client/scripts/desktop_names.py", target, stage])
        if target == "android":
            # NSH 0.10.1 strips the slash in @string/app_name from the output filename.
            # Use the sole APK in this build's private staging directory, not the label.
            apks = [path for path in stage.rglob("*.apk") if path.is_file()]
            if len(apks) != 1:
                raise SystemExit(f"Expected one APK in {stage}, found {len(apks)}.")
            apk = apks[0]
            with zipfile.ZipFile(apk) as archive:
                for abi in ANDROID_ABIS:
                    if not archive.getinfo(f"lib/{abi}/libnsh.so").file_size:
                        raise SystemExit(f"{apk} has an empty native library for {abi}.")
            apk.replace(output / f"{stem}-{'-'.join(ANDROID_ABIS)}.apk")
        elif target == "linux":
            (stage / f"{name}.tar.gz").replace(output / f"{stem}-{arch}.tar.gz")
        else:
            (stage / f"{name}.zip").replace(output / f"{stem}-{arch}.zip")
            installer = stage / f"{name}-setup.exe"
            destination = output / f"{stem}-{arch}-setup.exe"
            if installer.is_file():
                installer.replace(destination)
            else:
                destination.unlink(missing_ok=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("target", choices=["all", "reader", "web", "binary", "linux", "windows", "macos", "android", "ios-simulator", "ios", "docker"])
    p.add_argument("--prepared", action="store_true", help="reuse reader and web assets already built by this checkout")
    p.add_argument("--rust-target", help="Rust target triple for the binary archive")
    target = p.parse_args()
    if target.target in APPLE_TARGETS and platform.system() != "Darwin":
        raise SystemExit(f"Package {target.target} on a macOS host with the Apple SDK and tools.")
    if target.target == "docker":
        docker()
        return
    if target.target == "reader":
        if not target.prepared:
            reader()
        check_reader()
        return
    prepare_frontends(target.prepared)
    if target.target in {"all", "binary"}:
        binaries(target.rust_target)
    if target.target == "all":
        native({"Darwin":"macos","Windows":"windows","Linux":"linux"}[platform.system()])
        docker()
    elif target.target not in {"reader", "web", "binary"}:
        native(target.target)


if __name__ == "__main__":
    main()
