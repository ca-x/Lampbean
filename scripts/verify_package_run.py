"""Allow a release retry to reuse trusted, tested binaries, not arbitrary artifacts."""
import json
import os
import re
import subprocess


REQUIRED = {
    "Build and test shared web assets",
    "CLI and tests (x86_64-unknown-linux-musl)",
    "CLI and tests (x86_64-pc-windows-msvc)",
    "Desktop (linux)",
    "Desktop (windows)",
    "Desktop (macos)",
    "Android phone and tablet",
    "iPhone and iPad",
}


def verify(repo, run, jobs):
    if not (
        run["head_repository"]["full_name"] == repo
        and run["path"] == ".github/workflows/package.yml"
        and run["event"] == "workflow_dispatch"
        and run["head_branch"] == "main"
        and run["status"] == "completed"
    ):
        raise SystemExit("Expected a completed package run dispatched on this repository's main branch")
    passed = {job["name"] for job in jobs if job["conclusion"] == "success"}
    if missing := REQUIRED - passed:
        raise SystemExit(f"Required jobs did not pass: {sorted(missing)}")
    return run["head_sha"]


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    source = os.environ["SOURCE_RUN"]
    if not re.fullmatch(r"[1-9][0-9]*", source):
        raise SystemExit("Expected a numeric package run ID")
    url = f"repos/{repo}/actions/runs/{source}"
    run = json.loads(subprocess.check_output(["gh", "api", url]))
    jobs = json.loads(subprocess.check_output(["gh", "api", f"{url}/jobs?per_page=100"]))
    sha = verify(repo, run, jobs["jobs"])
    subprocess.run(["git", "merge-base", "--is-ancestor", sha, "HEAD"], check=True)
    # Changes to release automation or documentation do not invalidate compiled binaries.
    subprocess.run([
        "git", "diff", "--exit-code", "--stat", sha, "HEAD", "--", ".",
        ":(exclude).github/workflows/*", ":(exclude)scripts/publish-release.sh",
        ":(exclude)scripts/release_assets.py", ":(exclude)scripts/verify_package_run.py",
        ":(exclude)README*.md", ":(exclude)scripts/test_release.py",
    ], check=True)
    print(f"Using verified packages built from {sha}")
    with open(os.environ["GITHUB_ENV"], "a", encoding="utf-8") as env:
        print(f"RELEASE_SHA={sha}", file=env)


if __name__ == "__main__":
    main()
