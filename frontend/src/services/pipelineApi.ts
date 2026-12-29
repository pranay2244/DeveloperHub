import { apiRequest, pipelinePath } from './apiClient.ts'
import {
  toBackendInitiatePayload,
  toBackendPublishPayload,
  toBackendStageUpdatePayload,
  toBackendVisionReviewPayload,
} from './pipelineAdapter.ts'
import type {
  PipelineContentPieceView,
  PipelineInitiateInput,
  PipelinePublishInput,
  PipelineRunView,
  PipelineStageUpdateInput,
  PipelineVisionReviewCreateInput,
} from '../types/pipeline'

export const pipelineApi = {
  getContentPiecePipeline: (contentPieceId: number) =>
    apiRequest<PipelineContentPieceView>(pipelinePath(`/content-pieces/${contentPieceId}`)),

  getRun: (runId: number) =>
    apiRequest<PipelineRunView>(pipelinePath(`/runs/${runId}`)),

  initiate: (contentPieceId: number, input: PipelineInitiateInput = {}) =>
    apiRequest<PipelineRunView>(pipelinePath(`/content-pieces/${contentPieceId}/initiate`), {
      method: 'POST',
      body: JSON.stringify(toBackendInitiatePayload(input)),
    }),

  createVisionReview: (runId: number, input: PipelineVisionReviewCreateInput = {}) =>
    apiRequest<PipelineRunView>(pipelinePath(`/runs/${runId}/vision-review`), {
      method: 'POST',
      body: JSON.stringify(toBackendVisionReviewPayload(input)),
    }),

  updateStage: (runId: number, stageInstanceId: number, input: PipelineStageUpdateInput) =>
    apiRequest<PipelineRunView>(pipelinePath(`/runs/${runId}/stages/${stageInstanceId}`), {
      method: 'PATCH',
      body: JSON.stringify(toBackendStageUpdatePayload(input)),
    }),

  publishRun: (runId: number, input: PipelinePublishInput) =>
    apiRequest<PipelineRunView>(pipelinePath(`/runs/${runId}/publish`), {
      method: 'POST',
      body: JSON.stringify(toBackendPublishPayload(input)),
    }),
}
