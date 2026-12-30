from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.gamecut.schemas.catalog import GameCreate, GameResponse, GameUpdate
from app.modules.gamecut.schemas.common import PaginatedResponse, SortDirection
from app.modules.gamecut.services import catalog_service

router = APIRouter(prefix="/games", tags=["gamecut-games"])


@router.post("", response_model=GameResponse, status_code=status.HTTP_201_CREATED, summary="Create a game")
def create_game(payload: GameCreate, db: Session = Depends(get_db)) -> GameResponse:
    return GameResponse.model_validate(catalog_service.create_game(db, payload))


@router.get("", response_model=PaginatedResponse[GameResponse], summary="List games")
def list_games(
    search: str | None = Query(default=None),
    platform: str | None = Query(default=None),
    genre: str | None = Query(default=None),
    sort_by: str = Query(default="title"),
    sort_dir: SortDirection = Query(default="asc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[GameResponse]:
    items, total = catalog_service.list_games(
        db,
        search=search,
        platform=platform,
        genre=genre,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[GameResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{game_id}", response_model=GameResponse, summary="Retrieve a game")
def get_game(game_id: int, db: Session = Depends(get_db)) -> GameResponse:
    return GameResponse.model_validate(catalog_service.get_game(db, game_id))


@router.patch("/{game_id}", response_model=GameResponse, summary="Update a game")
def update_game(
    game_id: int,
    payload: GameUpdate,
    db: Session = Depends(get_db),
) -> GameResponse:
    return GameResponse.model_validate(catalog_service.update_game(db, game_id, payload))


@router.delete("/{game_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a game")
def delete_game(game_id: int, db: Session = Depends(get_db)) -> Response:
    catalog_service.delete_game(db, game_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
