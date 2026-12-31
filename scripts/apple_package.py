"""Validate NSH Apple archives and smoke-test their local library on a Mac runner."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import platform
import plistlib
import sqlite3
import stat
import subprocess
import tempfile
import time
import zipfile


ROOT = Path(__file__).resolve().parents[1]
PLATFORMS = {
    "macos": ("MacOSX", "MACOS"),
    "ios-simulator": ("iPhoneSimulator", "IOSSIMULATOR"),
    "ios": ("iPhoneOS", "IOS"),
}


def require_mac(target):
    if platform.system() != "Darwin":
        raise SystemExit(f"Package {target} on a macOS host with the Apple SDK and tools.")


def check_archive(path, app, executable, *, ipa=False):
    prefix = Path("Payload") / app.name if ipa else Path(app.name)
    with zipfile.ZipFile(path) as archive:
        entry = archive.getinfo((prefix / executable.relative_to(app)).as_posix())
        if not entry.file_size or not (entry.external_attr >> 16) & stat.S_IXUSR:
            raise SystemExit(f"{path} lost the app executable or its execute permission.")
        if ipa and archive.read((prefix / "embedded.mobileprovision").as_posix()) != (
            app / "embedded.mobileprovision"
        ).read_bytes():
            raise SystemExit(f"{path} does not contain the app's provisioning profile.")


def package_app(target, manifest, output):
    args = [os.getenv("NSH", "nsh"), "package", "--target", target, "-o", output]
    signed_device = False
    if target == "macos":
        args.extend(["--sign", "-"])
    if target == "ios":
        identity = os.getenv("LAMPBEAN_IOS_IDENTITY")
        profile = os.getenv("LAMPBEAN_IOS_PROFILE")
        if bool(identity) != bool(profile):
            raise SystemExit("Set both LAMPBEAN_IOS_IDENTITY and LAMPBEAN_IOS_PROFILE to sign a device IPA.")
        if identity:
            args.extend(["--sign", identity, "--profile", profile])
            signed_device = True
    subprocess.run(args, cwd=ROOT / "client", check=True)

    app = output / (manifest["name"] + ".app")
    contents = app / "Contents" if target == "macos" else app
    with (contents / "Info.plist").open("rb") as source:
        info = plistlib.load(source)
    bundle_platform, macho_platform = PLATFORMS[target]
    expected = {
        "CFBundleIdentifier": manifest["id"],
        "CFBundleShortVersionString": manifest["version"],
        "CFBundleVersion": str(manifest["build"]),
        "CFBundleSupportedPlatforms": [bundle_platform],
    }
    for key, value in expected.items():
        if info.get(key) != value:
            raise SystemExit(f"{app} has {key}={info.get(key)!r}, expected {value!r}.")
    if target != "macos" and sorted(info["UIDeviceFamily"]) != [1, 2]:
        raise SystemExit(f"{app} must support both iPhone and iPad.")
    executable = (contents / "MacOS" if target == "macos" else app) / info["CFBundleExecutable"]
    arch = "arm64" if target == "ios" else platform.machine()
    subprocess.run(["xcrun", "lipo", executable, "-verify_arch", arch], check=True)
    build = subprocess.check_output(["xcrun", "vtool", "-arch", arch, "-show-build", executable], text=True)
    if not any(line.split() == ["platform", macho_platform] for line in build.splitlines()):
        raise SystemExit(f"{executable} is missing the {macho_platform} Mach-O build command.")
    resources = contents / "Resources" if target == "macos" else app
    translations = manifest.get("macos" if target == "macos" else "ios", {}).get("infoPlistStrings", {})
    for language, strings in translations.items():
        path = resources / f"{language}.lproj" / "InfoPlist.strings"
        actual = plistlib.loads(subprocess.check_output(["plutil", "-convert", "xml1", "-o", "-", path]))
        for key, expected_value in strings.items():
            if actual.get(key) != expected_value:
                raise SystemExit(f"{path} has {key}={actual.get(key)!r}, expected {expected_value!r}.")
    if (resources / "nsh/bundle.nshc").stat().st_size == 0:
        raise SystemExit(f"{app} has empty NSH bytecode.")
    if target != "ios" or signed_device:
        subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)
    if signed_device:
        ipa = app.with_suffix(".ipa")
        check_archive(ipa, app, executable, ipa=True)
        ipa.rename(output / f"{app.stem}-{manifest['version']}-ios-arm64.ipa")
    archive = output / f"{app.stem}-{manifest['version']}-{target}.zip"
    subprocess.run(["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", app, archive], check=True)
    check_archive(archive, app, executable)


def build(target, manifest):
    output = ROOT / "dist" / target
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f".{target}-", dir=output.parent) as work:
        staged = Path(work) / "build"
        package_app(target, manifest, staged)
        # An unsigned rebuild must not inherit an IPA from an earlier signed build.
        previous = Path(work) / "previous"
        if output.exists():
            output.rename(previous)
        try:
            staged.rename(output)
        except OSError:
            if previous.exists():
                previous.rename(output)
            raise
    print(f"Packaged {output}", flush=True)


def session_ids(db):
    if db.is_file():
        try:
            with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=1)) as conn:
                rows = conn.execute("SELECT session_id FROM auth_sessions WHERE session_id IS NOT NULL")
                return {row[0] for row in rows}
        except sqlite3.OperationalError:
            # Startup creates the SQLite file before its migrations finish.
            pass
    return set()


def await_session(db, previous, process=None):
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        if process is not None and process.poll() is not None:
            raise SystemExit(f"Lampbean exited during startup with status {process.returncode}.")
        if session_ids(db) - previous:
            print(f"Local library opened and authenticated in {db.parent}", flush=True)
            return
        time.sleep(1)
    raise SystemExit(f"Lampbean did not open a new local library session in {db}.")


def smoke(target, app, bundle_id):
    library = Path("library/lampbean.sqlite3")
    if target == "macos":
        db = Path.home() / "Library/Application Support" / bundle_id / library
        previous = session_ids(db)
        with (app / "Contents/Info.plist").open("rb") as source:
            executable = plistlib.load(source)["CFBundleExecutable"]
        process = subprocess.Popen([app / "Contents/MacOS" / executable])
        try:
            await_session(db, previous, process)
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        return

    simctl = ["xcrun", "simctl"]
    inventory = json.loads(subprocess.check_output([*simctl, "list", "devices", "available", "--json"]))
    phones_and_tablets = [d for runtime, devices in inventory["devices"].items()
                         if runtime.startswith("com.apple.CoreSimulator.SimRuntime.iOS-")
                         for d in devices if d["isAvailable"]]
    for family in ("iPhone", "iPad"):
        device = next((d for d in phones_and_tablets if d["name"].startswith(family)), None)
        if device is None:
            raise SystemExit(f"No installed iOS simulator for {family}.")
        udid = device["udid"]
        print(f"Launching on {device['name']} ({udid})", flush=True)
        try:
            subprocess.run([*simctl, "bootstatus", udid, "-b"], timeout=360, check=True)
            subprocess.run([*simctl, "install", udid, app], check=True)
            container = subprocess.check_output([*simctl, "get_app_container", udid, bundle_id, "data"], text=True)
            db = Path(container.strip()) / "Library/Application Support/nsh" / bundle_id / library
            previous = session_ids(db)
            subprocess.run([*simctl, "launch", "--terminate-running-process", udid, bundle_id], check=True)
            await_session(db, previous)
        finally:
            if device["state"] == "Shutdown":
                subprocess.run([*simctl, "shutdown", udid], check=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["package", "smoke"])
    parser.add_argument("target", choices=PLATFORMS)
    parser.add_argument("--prepared", action="store_true", help="reuse this checkout's generated reader and NSH web shell when packaging")
    args = parser.parse_args()
    require_mac(args.target)
    manifest = json.loads((ROOT / "client/nsh.json").read_text(encoding="utf-8"))
    if args.action == "package":
        from package import prepare_frontends
        prepare_frontends(args.prepared)
        build(args.target, manifest)
    elif args.target == "ios":
        parser.error("The device build requires physical hardware. Select ios-simulator to run on this Mac.")
    else:
        archive = ROOT / "dist" / args.target / f"{manifest['name']}-{manifest['version']}-{args.target}.zip"
        with tempfile.TemporaryDirectory(prefix="lampbean-apple-") as extracted:
            subprocess.run(["ditto", "-x", "-k", archive, extracted], check=True)
            smoke(args.target, Path(extracted) / (manifest["name"] + ".app"), manifest["id"])
