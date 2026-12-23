"""Install the pinned Native Shell tool and its host runtime into a build directory."""
import hashlib
import os
import platform
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

VERSION = "0.10.1"
system = {"Darwin": "macos", "Windows": "windows", "Linux": "linux"}[platform.system()]
cpu = {"aarch64": "arm64", "arm64": "arm64", "x86_64": "x86_64", "amd64": "x86_64"}[platform.machine().lower()]
name = f"nsh-{system}-{cpu}." + ("zip" if system == "windows" else "tar.gz")
root = Path(sys.argv[1]).resolve()
root.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as temp:
    archive = Path(temp) / name
    for dest in (archive, Path(str(archive) + ".sha256")):
        url = f"https://github.com/longbridge/nsh/releases/download/v{VERSION}/{dest.name}"
        subprocess.run(["curl", "-fLsS", "--retry", "3", "--retry-all-errors", "-o", str(dest), url], check=True)
    expected = Path(str(archive) + ".sha256").read_text().split()[0]
    with archive.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != expected:
            raise ValueError("NSH download checksum mismatch")
    if system == "windows":
        with zipfile.ZipFile(archive) as bundle:
            bundle.extractall(root)
    else:
        with tarfile.open(archive) as bundle:
            bundle.extractall(root, filter="data")
tool = next(p.parent for p in root.rglob("nsh.exe" if system == "windows" else "nsh") if p.is_file() and p.parent.name == "bin")
if "GITHUB_PATH" in os.environ:
    with open(os.environ["GITHUB_PATH"], "a", encoding="utf-8") as out:
        print(tool, file=out)
print(tool)
