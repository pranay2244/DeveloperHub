from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import create_db_engine, create_session_factory
from app.modules.gamecut.models import Game
from app.modules.gamecut.services import game_image_service
from app.modules.gamecut.services.game_image_service import (
    GameImageStorage,
    RemoteFetcher,
    ResolverFn,
)


@dataclass
class BackfillReport:
    scanned: int = 0
    migrated: int = 0
    skipped: int = 0
    failed: int = 0
    errors: list[str] | None = None

    def __post_init__(self) -> None:
        if self.errors is None:
            self.errors = []


def backfill_game_images(
    db: Session,
    settings: Settings,
    *,
    dry_run: bool = False,
    limit: int | None = None,
    storage: GameImageStorage | None = None,
    fetcher: RemoteFetcher | None = None,
    resolver: ResolverFn | None = None,
) -> BackfillReport:
    """Migrate legacy Game.image_url rows into managed storage without running automatically on startup."""
    report = BackfillReport()
    stmt = (
        select(Game)
        .where(Game.image_url.is_not(None), Game.image_url != "")
        .order_by(Game.id.asc())
    )
    if limit is not None:
        if limit <= 0:
            raise ValueError("limit must be a positive integer.")
        stmt = stmt.limit(limit)

    games = list(db.execute(stmt).scalars().all())
    for game in games:
        report.scanned += 1
        raw_url = (game.image_url or "").strip()
        if not raw_url:
            report.skipped += 1
            continue

        # Already migrated into managed storage: clear lingering legacy URL without re-downloading.
        if game.image_asset_key:
            target_storage = storage or game_image_service.get_game_image_storage(settings)
            if target_storage.exists(game.image_asset_key):
                if not dry_run:
                    game.image_url = None
                    db.commit()
                report.skipped += 1
                continue

        if dry_run:
            try:
                game_image_service.validate_external_image_url(raw_url)
                report.migrated += 1
            except Exception as exc:
                report.failed += 1
                assert report.errors is not None
                report.errors.append(f"game_id={game.id} slug={game.slug}: {exc}")
            continue

        new_asset_key: str | None = None
        try:
            new_asset_key, _media_type = game_image_service.ingest_remote_game_image(
                settings,
                raw_url,
                storage=storage,
                fetcher=fetcher,
                resolver=resolver,
            )
            game.image_asset_key = new_asset_key
            game.image_url = None
            db.commit()
            report.migrated += 1
        except Exception as exc:
            db.rollback()
            if new_asset_key:
                game_image_service.cleanup_asset_key_unchecked(
                    settings,
                    new_asset_key,
                    storage=storage,
                )
            report.failed += 1
            assert report.errors is not None
            report.errors.append(f"game_id={game.id} slug={game.slug}: {exc}")

    return report


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Download, validate, optimise, and store legacy external Game.image_url "
            "records into StudioDeck managed storage."
        )
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate candidate records without downloading files or modifying the database.",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Maximum number of legacy game records to process.",
    )
    args = parser.parse_args(argv)

    settings = get_settings()
    engine = create_db_engine(settings)
    session_factory = create_session_factory(engine)
    try:
        with session_factory() as db:
            report = backfill_game_images(
                db,
                settings,
                dry_run=args.dry_run,
                limit=args.limit,
            )
    finally:
        engine.dispose()

    mode = "DRY RUN" if args.dry_run else "BACKFILL"
    print(
        f"[{mode}] scanned={report.scanned} migrated={report.migrated} "
        f"skipped={report.skipped} failed={report.failed}"
    )
    for err in report.errors or []:
        print(f"  ERROR: {err}", file=sys.stderr)
    return 1 if report.failed > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
