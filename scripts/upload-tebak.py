#!/usr/bin/env python3
"""Publish the Tebak app (Solana Perps hackathon) to a GitHub repo.

Generic Contents-API uploader reusing the custom.github credential pattern.
Usage:
  python3 upload-tebak.py upload --repo tebak --branch main --source-dir ~/workspace/hackathons/solana-perps [--dry-run]
  python3 upload-tebak.py upload --repo tebak --branch gh-pages --source-dir ~/workspace/hackathons/solana-perps/app/dist [--dry-run]

Never uploads: node_modules, .git, dist (except when source-dir IS dist),
scripts/devnet-builder-wallet.json, or any *.key / secret material.
The repo must already exist as a public repo under sandi215.
"""
from __future__ import annotations

import argparse
import base64
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import (
    add_surrogate_to_request,
    read_json_response,
    DynamicCredentialError,
)

API_BASE = "https://api.github.com"
CONNECTOR_NAME = "custom.github"
ALLOWED_HOSTS = ["api.github.com"]
OWNER_DEFAULT = "sandi215"

EXCLUDE_DIRS = {"node_modules", ".git", "__pycache__"}
EXCLUDE_PREFIXES = {"app/dist/"}
EXCLUDE_FILES = {
    "scripts/devnet-builder-wallet.json",
    "devnet-builder-wallet.json",
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def api_request(method: str, path: str, payload: dict | None = None) -> dict:
    url = API_BASE + path
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(url, data=data, method=method)
    request.add_header("Accept", "application/vnd.github+json")
    request.add_header("User-Agent", "muse-custom-github-connector")
    if data is not None:
        request.add_header("Content-Type", "application/json")
    add_surrogate_to_request(request, CONNECTOR_NAME, allowed_hosts=ALLOWED_HOSTS)
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(request, timeout=60) as response:
            return read_json_response(response)
    except urllib.error.HTTPError as err:
        try:
            body = json.loads(err.read().decode("utf-8", errors="replace"))
        except Exception:
            body = {"message": err.reason}
        raise RuntimeError(
            f"GitHub API {method} {path} returned HTTP {err.code}: "
            f"{body.get('message', err.reason)}"
        ) from err


def collect_files(source_dir: Path) -> list[str]:
    out: list[str] = []
    for p in sorted(source_dir.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(source_dir).as_posix()
        if any(part in EXCLUDE_DIRS for part in p.relative_to(source_dir).parts):
            continue
        if any(rel.startswith(prefix) for prefix in EXCLUDE_PREFIXES):
            continue
        if rel in EXCLUDE_FILES:
            continue
        if p.name.endswith((".key", ".pem")):
            continue
        out.append(rel)
    return out


def get_file_sha(owner: str, repo: str, path: str, branch: str) -> str | None:
    try:
        current = api_request(
            "GET",
            f"/repos/{owner}/{repo}/contents/{urllib.parse.quote(path)}?ref={urllib.parse.quote(branch)}",
        )
    except RuntimeError as err:
        if "HTTP 404" in str(err):
            return None
        raise
    return current.get("sha")


def put_file(owner: str, repo: str, branch: str, path: str, content_b64: str, message: str) -> dict:
    payload: dict = {"message": message, "content": content_b64, "branch": branch}
    try:
        return api_request(
            "PUT",
            f"/repos/{owner}/{repo}/contents/{urllib.parse.quote(path)}",
            payload,
        )
    except RuntimeError as err:
        if "HTTP 422" not in str(err):
            raise
        sha = get_file_sha(owner, repo, path, branch)
        if not sha:
            raise
        payload["sha"] = sha
        return api_request(
            "PUT",
            f"/repos/{owner}/{repo}/contents/{urllib.parse.quote(path)}",
            payload,
        )


def upload(owner: str, repo: str, branch: str, source_dir: Path, message: str, dry_run: bool) -> None:
    files = collect_files(source_dir)
    if not files:
        print(f"error: no files found under {source_dir}", file=sys.stderr)
        raise SystemExit(1)
    total = sum((source_dir / f).stat().st_size for f in files)
    if dry_run:
        print(f"dry run, would upload {len(files)} files ({total} bytes) to {owner}/{repo}@{branch}:")
        for rel in files:
            print(f"  {rel} ({(source_dir / rel).stat().st_size} bytes)")
        print("no API calls made")
        return
    try:
        repo_info = api_request("GET", f"/repos/{owner}/{repo}")
    except RuntimeError as err:
        if "HTTP 404" in str(err):
            print(f"error: repo {owner}/{repo} does not exist.", file=sys.stderr)
            raise SystemExit(1) from err
        raise
    if repo_info.get("private"):
        print(f"warning: repo {owner}/{repo} is private (submission needs public).")
    # Ensure the branch exists: read it; if 404, create from default branch.
    # On a totally empty repo the default ref does not exist yet (409) — then
    # the first Contents-API PUT below creates the branch implicitly.
    try:
        api_request("GET", f"/repos/{owner}/{repo}/branches/{urllib.parse.quote(branch)}")
    except RuntimeError as err:
        if "HTTP 404" not in str(err):
            raise
        default_branch = repo_info.get("default_branch", "main")
        try:
            ref = api_request("GET", f"/repos/{owner}/{repo}/git/ref/heads/{urllib.parse.quote(default_branch)}")
        except RuntimeError as ref_err:
            if "HTTP 409" in str(ref_err):
                print("repo is empty — first file upload will create the branch")
            else:
                raise
        else:
            api_request("POST", f"/repos/{owner}/{repo}/git/refs",
                        {"ref": f"refs/heads/{branch}", "sha": ref["object"]["sha"]})
            print(f"created branch {branch} from {default_branch}")
    uploaded = []
    for rel in files:
        raw = (source_dir / rel).read_bytes()
        result = put_file(owner, repo, branch, rel, base64.b64encode(raw).decode("ascii"), message)
        content = result.get("content", {})
        uploaded.append({"path": rel, "sha": content.get("sha"), "html_url": content.get("html_url")})
        print(f"uploaded {rel}")
    print(json.dumps({"repo": repo_info.get("full_name"), "branch": branch,
                      "html_url": repo_info.get("html_url"), "uploaded_count": len(uploaded)}, indent=2))


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    up = sub.add_parser("upload", help="upload a directory tree to a repo branch")
    up.add_argument("--repo", required=True)
    up.add_argument("--owner", default=OWNER_DEFAULT)
    up.add_argument("--branch", required=True)
    up.add_argument("--source-dir", required=True)
    up.add_argument("--message", default="Tebak — Solana Perps & Prediction Markets hackathon entry")
    up.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.command == "upload":
            upload(args.owner, args.repo, args.branch, Path(args.source_dir).expanduser(), args.message, args.dry_run)
    except (RuntimeError, DynamicCredentialError) as err:
        print(f"error: {err}", file=sys.stderr)
        raise SystemExit(1) from err


if __name__ == "__main__":
    main()
