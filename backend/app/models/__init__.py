"""Central SQLAlchemy model registry imported by Alembic migrations/env.py.

Import ORM models from app.modules.gamecut.models, app.modules.codeacademy.models,
and app.modules.shared.* here as they are added in subsequent phases so all tables
register on the single shared Base.metadata.
"""

from app.db.base import Base

__all__ = ["Base"]
