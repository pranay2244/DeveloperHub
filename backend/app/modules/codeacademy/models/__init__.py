"""SQLAlchemy ORM model registry for the CodeAcademy module.

All models inherit from the single shared app.db.base.Base.
"""

from app.modules.codeacademy.models.content import (
    ContentPiece,
    ProductionRun,
    Topic,
)
from app.modules.codeacademy.models.workflow import (
    WorkflowActivityEvent,
    WorkflowInstance,
    WorkflowStage,
    WorkflowStageDependency,
    WorkflowStageInstance,
    WorkflowStageInstanceDependency,
    WorkflowTemplate,
)

__all__ = [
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
]
