"""Run with the configured DATABASE_URL: python -m app.migrations."""
import argparse
import sys

from sqlalchemy.exc import SQLAlchemyError

from app.core.database import engine

from . import SchemaNotReady, upgrade


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adopt-existing", action="store_true",
                        help="Only after old writers are stopped and a backup is verified.")
    args = parser.parse_args()
    try:
        applied = upgrade(engine, adopt_existing=args.adopt_existing)
    except SchemaNotReady as error:
        print(error, file=sys.stderr)
        return 1
    except SQLAlchemyError:
        print("PostgreSQL migration failed; no revision was recorded. "
              "Check connectivity, lock contention, and legacy data conflicts.", file=sys.stderr)
        return 1
    print(f"Applied PostgreSQL revisions: {applied}" if applied else "PostgreSQL schema is current.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
