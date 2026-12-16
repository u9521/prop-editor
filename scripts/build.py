"""Unified build script for the Prop Editor root module."""

from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

STATIC_MODULE_PROPS = ("id", "name", "author", "description")
VERSIONED_MODULE_PROPS = ("version", "versionCode")
MODULE_PROP_ORDER = ("id", "name", "version", "versionCode", "author", "description")


def find_repo_root() -> Path:
    """Return the repository root directory."""
    return Path(__file__).resolve().parent.parent


def run_git(repo_root: Path, *args: str) -> str:
    """Run git in repo_root and return trimmed stdout, raising on any failure."""
    cmd = ["git", *args]
    try:
        result = subprocess.run(
            cmd,
            cwd=repo_root,
            check=True,
            capture_output=True,
            text=True,
        )
    except FileNotFoundError as exc:
        raise RuntimeError(
            f"git executable not found while running: {' '.join(cmd)}"
        ) from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or exc.stdout or "").strip()
        message = f"Git command failed: {' '.join(cmd)} (cwd={repo_root})"
        if detail:
            message = f"{message}: {detail}"
        raise RuntimeError(message) from exc

    output = result.stdout.strip()
    if not output:
        raise RuntimeError(
            f"Git command returned empty output: {' '.join(cmd)} (cwd={repo_root})"
        )
    return output


def get_git_version(repo_root: Path) -> tuple[str, str]:
    """Return (version, versionCode) derived from git metadata at repo_root."""
    version = run_git(repo_root, "describe", "--tags", "--always")
    if any(ch.isspace() for ch in version):
        raise RuntimeError(f"Unexpected whitespace in git version: {version!r}")

    raw_version_code = run_git(repo_root, "rev-list", "--count", "HEAD")
    if (
        not raw_version_code.isascii()
        or not raw_version_code.isdigit()
        or int(raw_version_code) <= 0
    ):
        raise RuntimeError(
            f"Invalid versionCode from `git rev-list --count HEAD`: {raw_version_code!r}"
        )
    return version, str(int(raw_version_code))


def build_webui(repo_root: Path, version: str, version_code: str) -> None:
    """Build the WebUI frontend and ensure output is placed in module/webroot/."""
    webui_dir = repo_root / "webui"
    webroot_dir = repo_root / "module" / "webroot"
    webui_dist = webui_dir / "dist"

    if not webui_dir.is_dir():
        raise FileNotFoundError(f"WebUI directory not found: {webui_dir}")

    pnpm_bin = shutil.which("pnpm")
    npm_bin = shutil.which("npm")
    if pnpm_bin:
        cmd = [pnpm_bin, "build"]
    elif npm_bin:
        cmd = [npm_bin, "run", "build"]
    else:
        raise RuntimeError("Neither pnpm nor npm was found in PATH")

    env = os.environ.copy()
    env["APP_VERSION"] = version
    env["APP_VERSION_CODE"] = version_code

    if webroot_dir.exists():
        shutil.rmtree(webroot_dir)

    print(f"[build] Running {' '.join(cmd)} in {webui_dir}")
    print(
        f"[build] Injecting APP_VERSION={version} APP_VERSION_CODE={version_code} "
        "into WebUI build"
    )
    subprocess.run(cmd, cwd=webui_dir, check=True, env=env)

    if webroot_dir.is_dir() and any(webroot_dir.iterdir()):
        print(f"[build] WebUI output ready at {webroot_dir}")
        return

    if webui_dist.is_dir() and any(webui_dist.iterdir()):
        shutil.copytree(webui_dist, webroot_dir, dirs_exist_ok=True)
        print(f"[build] Copied WebUI output from {webui_dist} to {webroot_dir}")
        return

    raise RuntimeError(
        f"WebUI build finished but no output found in {webroot_dir} or {webui_dist}"
    )


def parse_and_validate_module_prop(module_dir: Path) -> dict[str, str]:
    """Parse module/module.prop and verify required static metadata fields."""
    prop_path = module_dir / "module.prop"
    if not prop_path.is_file():
        raise FileNotFoundError(f"Missing required file: {prop_path}")

    props: dict[str, str] = {}
    for line_no, raw_line in enumerate(prop_path.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            raise ValueError(f"Invalid line {line_no} in {prop_path}: {raw_line!r}")
        key, value = line.split("=", 1)
        props[key.strip()] = value.strip()

    missing = [key for key in STATIC_MODULE_PROPS if not props.get(key)]
    if missing:
        raise ValueError(
            f"{prop_path} missing required static fields: {', '.join(missing)}"
        )

    stale = [key for key in VERSIONED_MODULE_PROPS if key in props]
    if stale:
        print(
            f"[build] Ignoring static {', '.join(stale)} in {prop_path}; "
            "version fields are injected from git when packaging"
        )

    return props


def render_module_prop(props: dict[str, str], version: str, version_code: str) -> str:
    """Render module.prop content in memory with git-derived version fields."""
    merged: dict[str, str] = {}
    for key in MODULE_PROP_ORDER:
        if key == "version":
            merged[key] = version
        elif key == "versionCode":
            merged[key] = version_code
        elif props.get(key):
            merged[key] = props[key]
    for key, value in props.items():
        if key not in merged:
            merged[key] = value
    return "\n".join(f"{key}={value}" for key, value in merged.items()) + "\n"


def validate_magisk_installer_files(module_dir: Path) -> None:
    """Ensure Magisk META-INF installer files exist."""
    meta_dir = module_dir / "META-INF" / "com" / "google" / "android"
    for name in ("update-binary", "updater-script"):
        target = meta_dir / name
        if not target.is_file():
            raise FileNotFoundError(f"Missing required Magisk installer file: {target}")


def normalize_lf(module_dir: Path) -> list[Path]:
    """Normalize line endings to LF (\n) for all .sh files and update-binary under module/."""
    targets: list[Path] = sorted(module_dir.rglob("*.sh"))
    update_binary = module_dir / "META-INF" / "com" / "google" / "android" / "update-binary"
    if update_binary.is_file():
        targets.append(update_binary)

    normalized: list[Path] = []
    for path in targets:
        raw = path.read_bytes()
        fixed = raw.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
        if fixed != raw:
            path.write_bytes(fixed)
            normalized.append(path)
    return normalized


def package_module(
    module_dir: Path,
    dist_dir: Path,
    props: dict[str, str],
    version: str,
    version_code: str,
) -> tuple[Path, str]:
    """Package module/ contents into dist/{id}-{version}.zip and compute SHA-256.

    The workspace module/module.prop is never modified; the archived module.prop is
    rendered in memory with the git-derived version and versionCode.
    """
    module_id = props["id"]
    dist_dir.mkdir(parents=True, exist_ok=True)
    zip_path = dist_dir / f"{module_id}-{version}.zip"
    module_prop_content = render_module_prop(props, version, version_code)

    files = sorted(
        (p for p in module_dir.rglob("*") if p.is_file() and p.name not in {".DS_Store", "Thumbs.db"}),
        key=lambda p: p.relative_to(module_dir).as_posix(),
    )

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in files:
            arcname = file_path.relative_to(module_dir).as_posix()
            if arcname == "module.prop":
                zf.writestr(arcname, module_prop_content.encode("utf-8"))
            else:
                zf.write(file_path, arcname=arcname)

    sha256 = hashlib.sha256()
    with zip_path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            sha256.update(chunk)

    return zip_path, sha256.hexdigest()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build and package the Prop Editor module.")
    parser.add_argument(
        "--skip-webui",
        action="store_true",
        help="Skip building webui/ and package module/ directly (useful for build debugging).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    repo_root = find_repo_root()
    module_dir = repo_root / "module"
    dist_dir = repo_root / "dist"

    version, version_code = get_git_version(repo_root)

    if not args.skip_webui:
        build_webui(repo_root, version, version_code)
    else:
        webroot_dir = module_dir / "webroot"
        if not webroot_dir.is_dir() or not any(webroot_dir.iterdir()):
            print("[build] Warning: --skip-webui set and module/webroot/ is missing or empty.")

    props = parse_and_validate_module_prop(module_dir)
    validate_magisk_installer_files(module_dir)
    if not (module_dir / "util.sh").is_file():
        raise FileNotFoundError(f"Missing required module helper script: {module_dir / 'util.sh'}")
    normalized = normalize_lf(module_dir)
    if normalized:
        rel_list = [p.relative_to(repo_root).as_posix() for p in normalized]
        print(f"[build] Normalized LF line endings: {', '.join(rel_list)}")

    zip_path, digest = package_module(module_dir, dist_dir, props, version, version_code)
    print(f"[build] Version:     {version}")
    print(f"[build] VersionCode: {version_code}")
    print(f"[build] Packaged:    {zip_path.relative_to(repo_root).as_posix()}")
    print(f"[build] SHA-256:     {digest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
