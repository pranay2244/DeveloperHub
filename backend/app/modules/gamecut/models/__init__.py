"""SQLAlchemy ORM model registry for the GameCut module.

All models inherit from the single shared app.db.base.Base.
"""

from app.modules.gamecut.models.analysis import (
    AnalysisPlan,
    Evidence,
    GameplayEvent,
    Transcription,
    VisualSampling,
)
from app.modules.gamecut.models.catalog import (
    Game,
    MediaMetadata,
    Recording,
    RecordingFileVersion,
    StorageVolume,
)
from app.modules.gamecut.models.production import (
    Production,
    ProductionJob,
    ProductionJobAttempt,
)
from app.modules.gamecut.models.projects import (
    ChannelAsset,
    Deliverable,
    Project,
    ProjectRecording,
)
from app.modules.gamecut.models.reviews import (
    VisionReview,
    VisionReviewEditPlanRevision,
    VisionReviewProposedEdit,
    VisionReviewRecording,
)
from app.modules.gamecut.models.vision_review import (
    VisionReviewCandidate,
    VisionReviewRevision,
)

__all__ = [
    "Game",
    "Recording",
    "StorageVolume",
    "MediaMetadata",
    "RecordingFileVersion",
    "Project",
    "ProjectRecording",
    "Deliverable",
    "Production",
    "ProductionJob",
    "ProductionJobAttempt",
    "ChannelAsset",
    "AnalysisPlan",
    "Transcription",
    "Evidence",
    "GameplayEvent",
    "VisualSampling",
    "VisionReviewCandidate",
    "VisionReviewRevision",
    "VisionReview",
    "VisionReviewRecording",
    "VisionReviewProposedEdit",
    "VisionReviewEditPlanRevision",
]
