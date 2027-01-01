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
    FINGERPRINT_TASK_ACTIVE_STATUSES,
    FINGERPRINT_TASK_STATUSES,
    Game,
    MediaMetadata,
    Recording,
    RecordingFileVersion,
    RecordingFingerprintTask,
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
from app.modules.gamecut.models.publishing import (
    SENSITIVE_YOUTUBE_UPLOAD_COLUMNS,
    YOUTUBE_UPLOAD_ACTIVE_STATUSES,
    YOUTUBE_UPLOAD_PRIVACY_STATUSES,
    YOUTUBE_UPLOAD_STATUSES,
    YOUTUBE_UPLOAD_THUMBNAIL_STATUSES,
    YouTubeUpload,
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
    "RecordingFingerprintTask",
    "FINGERPRINT_TASK_STATUSES",
    "FINGERPRINT_TASK_ACTIVE_STATUSES",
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
    "YouTubeUpload",
    "YOUTUBE_UPLOAD_STATUSES",
    "YOUTUBE_UPLOAD_ACTIVE_STATUSES",
    "YOUTUBE_UPLOAD_PRIVACY_STATUSES",
    "YOUTUBE_UPLOAD_THUMBNAIL_STATUSES",
    "SENSITIVE_YOUTUBE_UPLOAD_COLUMNS",
]
