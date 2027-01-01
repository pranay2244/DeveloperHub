"""Central SQLAlchemy model registry imported by Alembic migrations/env.py.

Import ORM models from app.modules.gamecut.models, app.modules.codeacademy.models,
and app.modules.shared.* here as they are added in subsequent phases so all tables
register on the single shared Base.metadata.
"""

from app.db.base import Base
from app.modules.calendar.models import CalendarEvent
from app.modules.codeacademy.models import (
    ContentPiece,
    ProductionRun,
    Topic,
    WorkflowActivityEvent,
    WorkflowInstance,
    WorkflowStage,
    WorkflowStageDependency,
    WorkflowStageInstance,
    WorkflowStageInstanceDependency,
    WorkflowTemplate,
)
from app.modules.gamecut.models import (
    AnalysisPlan,
    ChannelAsset,
    Deliverable,
    Evidence,
    Game,
    GameplayEvent,
    MediaMetadata,
    Production,
    ProductionJob,
    ProductionJobAttempt,
    Project,
    ProjectRecording,
    Recording,
    RecordingFileVersion,
    RecordingFingerprintTask,
    StorageVolume,
    Transcription,
    VisionReview,
    VisionReviewCandidate,
    VisionReviewEditPlanRevision,
    VisionReviewProposedEdit,
    VisionReviewRecording,
    VisionReviewRevision,
    VisualSampling,
    YouTubeUpload,
)
from app.modules.pipeline.models import PipelineLink
from app.modules.shared.analytics.models import (
    YouTubeAnalyticsCache,
    YouTubeAnalyticsSnapshot,
    YouTubeChannel,
    YouTubeVideoAnalyticsCache,
    YouTubeVideoDailySnapshot,
)
from app.modules.shared.settings.models import (
    AIProvider,
    AITaskRoute,
    AppSetting,
    IntegrationConnection,
    OAuthAuthorizationFlow,
    SettingsAuthConfig,
    SettingsSession,
    VaultAuditEvent,
    VaultCredential,
)

__all__ = [
    "Base",
    # GameCut
    "Game",
    "Recording",
    "StorageVolume",
    "MediaMetadata",
    "RecordingFileVersion",
    "RecordingFingerprintTask",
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
    # CodeAcademy
    "Topic",
    "ContentPiece",
    "ProductionRun",
    "WorkflowTemplate",
    "WorkflowStage",
    "WorkflowStageDependency",
    "WorkflowInstance",
    "WorkflowStageInstance",
    "WorkflowStageInstanceDependency",
    "WorkflowActivityEvent",
    # Calendar
    "CalendarEvent",
    # Shared Analytics
    "YouTubeChannel",
    "YouTubeAnalyticsCache",
    "YouTubeAnalyticsSnapshot",
    "YouTubeVideoAnalyticsCache",
    "YouTubeVideoDailySnapshot",
    # Pipeline Orchestration
    "PipelineLink",
    # Shared Settings & Credential Vault
    "AppSetting",
    "VaultCredential",
    "VaultAuditEvent",
    "IntegrationConnection",
    "OAuthAuthorizationFlow",
    "AIProvider",
    "AITaskRoute",
    "SettingsAuthConfig",
    "SettingsSession",
]
