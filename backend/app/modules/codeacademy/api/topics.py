from __future__ import annotations

from fastapi import APIRouter, Depends, Path, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.codeacademy.schemas.common import PaginatedResponse, SortDirection
from app.modules.codeacademy.schemas.content import TopicCreate, TopicResponse, TopicUpdate
from app.modules.codeacademy.services import content_service

router = APIRouter(prefix="/topics", tags=["codeacademy-topics"])


@router.post("", response_model=TopicResponse, status_code=status.HTTP_201_CREATED, summary="Create a topic")
def create_topic(payload: TopicCreate, db: Session = Depends(get_db)) -> TopicResponse:
    return TopicResponse.model_validate(content_service.create_topic(db, payload))


@router.get("", response_model=PaginatedResponse[TopicResponse], summary="List topics")
def list_topics(
    status_filter: str | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="created_at"),
    sort_dir: SortDirection = Query(default="desc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[TopicResponse]:
    items, total = content_service.list_topics(
        db,
        status=status_filter,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[TopicResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{topic_id}", response_model=TopicResponse, summary="Retrieve a topic")
def get_topic(topic_id: int = Path(..., ge=1), db: Session = Depends(get_db)) -> TopicResponse:
    return TopicResponse.model_validate(content_service.get_topic(db, topic_id))


@router.patch("/{topic_id}", response_model=TopicResponse, summary="Update a topic")
def update_topic(
    payload: TopicUpdate,
    topic_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> TopicResponse:
    return TopicResponse.model_validate(content_service.update_topic(db, topic_id, payload))


@router.delete("/{topic_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a topic")
def delete_topic(topic_id: int = Path(..., ge=1), db: Session = Depends(get_db)) -> Response:
    content_service.delete_topic(db, topic_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
