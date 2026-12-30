from __future__ import annotations

from fastapi import APIRouter, Depends, File, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.modules.gamecut.schemas.catalog import GameCreate, GameResponse, GameUpdate
from app.modules.gamecut.schemas.common import PaginatedResponse, SortDirection
from app.modules.gamecut.services import catalog_service, game_image_service
from app.modules.gamecut.services.exceptions import NotFoundError

router = APIRouter(prefix="/games", tags=["gamecut-games"])


def _get_app_settings(request: Request) -> Settings:
    return getattr(request.app.state, "settings", get_settings())


@router.post("", response_model=GameResponse, status_code=status.HTTP_201_CREATED, summary="Create a game")
def create_game(
    payload: GameCreate,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> GameResponse:
    return GameResponse.model_validate(
        catalog_service.create_game(db, payload, settings=settings)
    )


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
    settings: Settings = Depends(_get_app_settings),
) -> GameResponse:
    return GameResponse.model_validate(
        catalog_service.update_game(db, game_id, payload, settings=settings)
    )


@router.post(
    "/{game_id}/image",
    response_model=GameResponse,
    summary="Upload and attach a cover image for a game",
)
async def upload_game_image(
    game_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> GameResponse:
    # Verify the target game exists before storing any uploaded bytes on disk.
    catalog_service.get_game(db, game_id)
    asset_key, _media_type = await game_image_service.store_uploaded_game_image(settings, file)
    game = catalog_service.set_game_image_asset(db, settings, game_id, asset_key)
    return GameResponse.model_validate(game)


def _if_none_match_matches(header_value: str | None, etag: str) -> bool:
    if not header_value:
        return False
    target = etag.strip()
    for part in header_value.split(","):
        token = part.strip()
        if token == "*":
            return True
        if token.startswith("W/"):
            token = token[2:].strip()
        if token == target:
            return True
    return False


@router.get(
    "/{game_id}/image",
    summary="Serve a game's managed cover image",
)
def get_game_image(
    game_id: int,
    request: Request,
    v: str | None = Query(default=None),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> Response:
    game = catalog_service.get_game(db, game_id)
    if not game.image_asset_key:
        raise NotFoundError(f"Game {game_id} has no managed image.")
    stored = game_image_service.resolve_game_image_path(settings, game.image_asset_key)
    etag = f'"{stored.asset_key}"'
    cache_control = (
        "public, max-age=31536000, immutable"
        if v == stored.asset_key
        else "public, max-age=300, must-revalidate"
    )
    headers = {
        "X-Content-Type-Options": "nosniff",
        "ETag": etag,
        "Cache-Control": cache_control,
    }
    if _if_none_match_matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return FileResponse(
        path=stored.path,
        media_type=stored.media_type,
        headers=headers,
    )


@router.delete(
    "/{game_id}/image",
    response_model=GameResponse,
    summary="Remove a game's cover image",
)
def delete_game_image(
    game_id: int,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> GameResponse:
    game = catalog_service.clear_game_image(db, settings, game_id)
    return GameResponse.model_validate(game)


@router.delete("/{game_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a game")
def delete_game(
    game_id: int,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> Response:
    catalog_service.delete_game(db, game_id, settings=settings)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
