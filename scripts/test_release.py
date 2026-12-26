"""Run with python3 scripts/test_release.py."""
import tempfile
import unittest
import zipfile
from unittest.mock import patch
from pathlib import Path

import package
from release_assets import collect
from verify_package_run import REQUIRED, verify


class ReleaseTests(unittest.TestCase):
    def test_android_label_is_not_an_apk_path(self):
        def build(args, cwd):
            self.assertEqual(args[args.index("--name") + 1], "@string/app_name")
            stage = args[args.index("--out") + 1]
            with zipfile.ZipFile(stage / "@stringapp_name.apk", "w") as apk:
                for abi in package.ANDROID_ABIS:
                    apk.writestr(f"lib/{abi}/libnsh.so", b"native")

        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(package, "DIST", Path(folder)),
            patch.object(package, "run", build),
        ):
            package.native("android")
            version = package.app_manifest()["version"]
            self.assertTrue((Path(folder) / "android" / f"Lampbean-{version}-android-arm64-v8a-x86_64.apk").is_file())

    def test_required_binaries_without_docker_or_mac_cli(self):
        with tempfile.TemporaryDirectory() as folder:
            src = Path(folder) / "incoming"
            src.mkdir()
            for name in (
                "lampbean-1-x86_64-unknown-linux-musl.tar.gz",
                "lampbean-1-x86_64-pc-windows-msvc.zip",
                "Lampbean-1-linux-x86_64.tar.gz",
                "lampbean-1-1-x86_64.pkg.tar.zst",
                "Lampbean-1-windows-x86_64.zip",
                "Lampbean-1-macos.zip",
                "Lampbean-1-android-arm64-v8a-x86_64.apk",
                "Lampbean-1-ios-simulator.zip",
                "Lampbean-1-ios.zip",
            ):
                (src / name).write_bytes(b"archive")
            out = Path(folder) / "release"
            collect(src, out, "1")
            self.assertEqual(len((out / "SHA256SUMS").read_text().splitlines()), 9)
            cli = "lampbean-1-aarch64-apple-darwin.tar.gz"
            (src / cli).write_bytes(b"optional")
            collect(src, out.with_name("full"), "1")
            self.assertIn(cli, (out.with_name("full") / "SHA256SUMS").read_text())
            (src / "Lampbean-1-macos.zip").unlink()
            with self.assertRaisesRegex(SystemExit, "Missing assets"):
                collect(src, out, "1")

    def test_recovery_requires_trusted_source_and_all_mandatory_jobs(self):
        repo = "owner/project"
        run = dict(head_repository={"full_name": repo}, path=".github/workflows/package.yml",
                   event="workflow_dispatch", head_branch="main", status="completed", head_sha="abc")
        passed = [dict(name=name, conclusion="success") for name in REQUIRED]
        self.assertEqual(verify(repo, run, passed), "abc")
        for change in (dict(event="pull_request"), dict(head_branch="other"),
                       dict(head_repository={"full_name": "fork/project"}), dict(status="in_progress")):
            with self.assertRaises(SystemExit):
                verify(repo, run | change, passed)
        with self.assertRaises(SystemExit):
            verify(repo, run, passed[1:])


if __name__ == "__main__":
    unittest.main()
