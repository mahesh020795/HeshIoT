from pathlib import Path
import os
import subprocess


ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = Path(os.environ.get("SPARK_IOT_OUTPUT_DIR", ROOT / "outputs"))
OUTPUT = OUTPUT_DIR / "Spark-IoT-MVP.zip"


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    # Package the reviewed commit, never live files from a developer checkout.
    subprocess.run(
        ["git", "archive", "--format=zip", f"--output={OUTPUT.resolve()}", "HEAD"],
        cwd=ROOT,
        check=True,
    )
    print(f"Created {OUTPUT}")
    print(f"Size: {OUTPUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
