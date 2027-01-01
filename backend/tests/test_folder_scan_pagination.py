from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings
from app.db.base import Base
from app.modules.gamecut.models import StorageVolume
from app.modules.gamecut.services import source_reference_service
from app.modules.gamecut.services.exceptions import ValidationError


def test_folder_scan_paginates_over_1000_videos_without_truncation(tmp_path: Path) -> None:
    media_root = tmp_path / "big_library"
    media_root.mkdir()
    total_files = 1125
    for idx in range(total_files):
        (media_root / f"clip_{idx:04d}.mp4").write_bytes(b"mp4")

    settings = Settings(
        database_url=f"sqlite:///{tmp_path / 'scan.db'}",
        vision_review_media_roots=media_root.as_posix(),
        editing_workspace_dir=(tmp_path / "workspace").as_posix(),
        thumbnails_cache_dir=(tmp_path / "thumbs").as_posix(),
    )
    engine = create_engine(settings.database_url, future=True)

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(engine)
    sf = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    with sf() as db:
        db.add(
            StorageVolume(
                name="Big Library",
                volume_key="big-lib",
                mount_path=media_root.as_posix(),
                volume_type="local",
                is_online=True,
                is_default=True,
            )
        )
        db.commit()

        seen: list[str] = []
        cursor: str | None = None
        pages = 0
        while True:
            page = source_reference_service.scan_source_folder(
                db,
                settings,
                media_root.as_posix(),
                cursor=cursor,
                page_size=250,
            )
            assert page.status == "ok"
            assert page.truncated is False
            assert page.total_count == total_files
            assert page.new_count == total_files
            seen.extend(item.relative_path for item in page.items)
            pages += 1
            if not page.has_more:
                assert page.next_cursor is None
                break
            assert page.next_cursor is not None
            cursor = page.next_cursor

        assert pages == 5
        assert len(seen) == total_files
        assert len(set(seen)) == total_files
        assert seen == sorted(seen)

        # Invalid cursor fails clearly
        with pytest.raises(ValidationError):
            source_reference_service.scan_source_folder(
                db,
                settings,
                media_root.as_posix(),
                cursor="badcursor",
                page_size=250,
            )

        # Changed folder invalidates existing scan session cursor
        first = source_reference_service.scan_source_folder(
            db, settings, media_root.as_posix(), page_size=100
        )
        (media_root / "new_clip.mp4").write_bytes(b"mp4")
        with pytest.raises(ValidationError):
            source_reference_service.scan_source_folder(
                db,
                settings,
                media_root.as_posix(),
                cursor=first.next_cursor,
                page_size=100,
            )
