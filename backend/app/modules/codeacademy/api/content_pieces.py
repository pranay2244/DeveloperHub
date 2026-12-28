from __future__ import annotations

from fastapi import APIRouter, Depends, Path, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.codeacademy.schemas.common import (
    ContentPieceStatus,
    ContentType,
    PaginatedResponse,
    SortDirection,
)
from app.modules.codeacademy.schemas.content import (
    ContentPieceCreate,
    ContentPieceResponse,
    ContentPieceUpdate,
)
from app.modules.codeacademy.services import content_service

router = APIRouter(prefix="/content-pieces", tags=["codeacademy-content-pieces"])


@router.post(
    "",
    response_model=ContentPieceResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a content piece",
)
def create_content_piece(
    payload: ContentPieceCreate,
    db: Session = Depends(get_db),
) -> ContentPieceResponse:
    return ContentPieceResponse.model_validate(content_service.create_content_piece(db, payload))


@router.get("", response_model=PaginatedResponse[ContentPieceResponse], summary="List content pieces")
def list_content_pieces(
    topic_id: int | None = Query(default=None, ge=1),
    content_type: ContentType | None = Query(default=None),
    status_filter: ContentPieceStatus | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="created_at"),
    sort_dir: SortDirection = Query(default="desc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[ContentPieceResponse]:
    items, total = content_service.list_content_pieces(
        db,
        topic_id=topic_id,
        content_type=content_type,
        status=status_filter,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[ContentPieceResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{content_piece_id}",
    response_model=ContentPieceResponse,
    summary="Retrieve a content piece",
)
def get_content_piece(
    content_piece_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> ContentPieceResponse:
    return ContentPieceResponse.model_validate(
        content_service.get_content_piece(db, content_piece_id)
    )


@router.patch(
    "/{content_piece_id}",
    response_model=ContentPieceResponse,
    summary="Update a content piece",
)
def update_content_piece(
    payload: ContentPieceUpdate,
    content_piece_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> ContentPieceResponse:
    return ContentPieceResponse.model_validate(
        content_service.update_content_piece(db, content_piece_id, payload)
    )


@router.delete(
    "/{content_piece_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a content piece",
)
def delete_content_piece(
    content_piece_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> Response:
    content_service.delete_content_piece(db, content_piece_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
