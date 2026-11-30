import os
from pathlib import Path
import shutil
import subprocess
import sys
from zipfile import ZipFile


def test_release_packager_uses_committed_files_only(tmp_path):
    script = Path(__file__).resolve().parents[1] / "scripts" / "package_release.py"
    repo = tmp_path / "checkout"
    (repo / "scripts").mkdir(parents=True)
    shutil.copyfile(script, repo / "scripts" / script.name)
    (repo / "tracked.txt").write_text("committed content")
    subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
    subprocess.run(["git", "add", "tracked.txt", "scripts"], cwd=repo, check=True)
    subprocess.run(
        ["git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture"],
        cwd=repo, check=True,
    )
    (repo / "tracked.txt").write_text("uncommitted content")
    (repo / ".worktrees").mkdir()
    (repo / ".worktrees" / "private.txt").write_text("not in Git")
    (repo / ".env.local").write_text("synthetic fixture")
    out = tmp_path / "artifacts"
    subprocess.run(
        [sys.executable, str(repo / "scripts" / script.name)],
        cwd=repo, env={**os.environ, "SPARK_IOT_OUTPUT_DIR": str(out)}, check=True,
    )
    with ZipFile(out / "Spark-IoT-MVP.zip") as archive:
        assert set(archive.namelist()) == {"scripts/", "scripts/package_release.py", "tracked.txt"}
        assert archive.read("tracked.txt") == b"committed content"
