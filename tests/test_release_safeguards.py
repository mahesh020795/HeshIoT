import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def release_checkout(tmp_path):
    bash = (
        Path("C:/Program Files/Git/bin/bash.exe") if os.name == "nt" else shutil.which("bash")
    )
    if not bash or not Path(bash).is_file():
        pytest.skip("Bash is required to exercise the deploy script")

    (tmp_path / ".gitignore").write_text(".env\n.env.example\n.test-bin/\n", encoding="utf-8")
    (tmp_path / "deploy.sh").write_bytes((ROOT / "scripts/deploy_vps.sh").read_bytes())
    for args in (
        ["git", "init", "-q"],
        ["git", "add", "."],
        ["git", "-c", "user.name=Release Test", "-c", "user.email=local@example.invalid",
         "-c", "commit.gpgsign=false", "commit", "-qm", "test release"],
    ):
        subprocess.run(args, cwd=tmp_path, check=True, capture_output=True)
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=tmp_path, text=True).strip()

    def deploy(ref):
        return subprocess.run(
            [str(bash), "deploy.sh", ref], cwd=tmp_path, text=True, capture_output=True,
            env={**os.environ, "APP_DIR": str(tmp_path), "BACKUP_DIR": str(tmp_path / "backup")},
        )

    return deploy, sha, tmp_path


def test_deploy_rejects_a_mutable_ref(release_checkout):
    deploy, _, _ = release_checkout
    result = deploy("main")
    assert result.returncode != 0
    assert "full 40-character" in result.stderr


def test_deploy_never_creates_environment_from_an_example(release_checkout):
    deploy, sha, checkout = release_checkout
    (checkout / ".env.example").write_text("ENVIRONMENT=local\n", encoding="utf-8")
    result = deploy(sha)
    assert result.returncode != 0
    assert "Provision a production .env" in result.stderr
    assert not (checkout / ".env").exists()


def test_deploy_rejects_a_sha_that_is_not_checked_out(release_checkout):
    deploy, sha, checkout = release_checkout
    (checkout / ".env").write_text("ENVIRONMENT=production\n", encoding="utf-8")
    other = ("0" if sha[0] != "0" else "1") + sha[1:]
    result = deploy(other)
    assert result.returncode != 0
    assert "HEAD does not match" in result.stderr


def test_deploy_rejects_an_unmodified_example_environment(release_checkout):
    deploy, sha, checkout = release_checkout
    (checkout / ".env").write_text(
        "ENVIRONMENT=production\nJWT_SECRET=change-this-to-a-long-random-production-secret\n",
        encoding="utf-8",
    )
    production = {"ENVIRONMENT": "production", "JWT_SECRET": "change-this-to-a-long-random-production-secret"}
    config = {"services": {"api": {"environment": production}, "worker": {"environment": production}}}
    fake_bin = checkout.parent / f"{checkout.name}-bin"
    fake_bin.mkdir()
    docker = fake_bin / "docker"
    docker.write_text("#!/bin/sh\nprintf '%s\\n' '" + json.dumps(config) + "'\n", encoding="utf-8")
    docker.chmod(0o755)
    python3 = fake_bin / "python3"
    python3.write_text('#!/bin/sh\nexec python "$@"\n', encoding="utf-8")
    python3.chmod(0o755)
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("PATH", str(fake_bin), prepend=os.pathsep)
        result = deploy(sha)
    assert result.returncode != 0
    assert "JWT_SECRET" in result.stderr
