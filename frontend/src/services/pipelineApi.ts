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
  PublishingChannelListResponse,
  YouTubeUploadActionInput,
  YouTubeUploadCancelResponse,
  YouTubeUploadCreateInput,
  YouTubeUploadDetailResponse,
  YouTubeUploadEnqueueResponse,
  YouTubeUploadListResponse,
  YouTubeUploadReadinessResponse,
} from '../types/pipeline'

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    sp.set(key, String(value))
  }
  const qs = sp.toString()
  return qs ? `?${qs}` : ''
}

export interface YouTubeReadinessQueryParams {
  youtube_channel_id?: number | null
  channel_key?: string | null
  source_asset_id?: number | null
  thumbnail_asset_id?: number | null
  title?: string | null
  privacy_status?: string | null
  publish_at?: string | null
}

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

  // YouTube publishing APIs (Phase 8 Step 8.4)
  listPublishingChannels: () =>
    apiRequest<PublishingChannelListResponse>(pipelinePath('/publishing/channels')),

  getYouTubeReadiness: (deliverableId: number, params: YouTubeReadinessQueryParams = {}) =>
    apiRequest<YouTubeUploadReadinessResponse>(
      pipelinePath(
        `/deliverables/${deliverableId}/youtube/readiness${buildQuery({
          youtube_channel_id: params.youtube_channel_id ?? undefined,
          channel_key: params.channel_key ?? undefined,
          source_asset_id: params.source_asset_id ?? undefined,
          thumbnail_asset_id: params.thumbnail_asset_id ?? undefined,
          title: params.title?.trim() || undefined,
          privacy_status: params.privacy_status ?? undefined,
          publish_at: params.publish_at?.trim() || undefined,
        })}`,
      ),
    ),

  createYouTubeUpload: (deliverableId: number, input: YouTubeUploadCreateInput) =>
    apiRequest<YouTubeUploadEnqueueResponse>(
      pipelinePath(`/deliverables/${deliverableId}/youtube/uploads`),
      {
        method: 'POST',
        body: JSON.stringify({
          ...input,
          // Publishing is strictly human-triggered.
          actor_type: 'human',
          actor_name: input.actor_name?.trim() || 'Local user',
        }),
      },
    ),

  listDeliverableYouTubeUploads: (
    deliverableId: number,
    params: { limit?: number; offset?: number } = {},
  ) =>
    apiRequest<YouTubeUploadListResponse>(
      pipelinePath(
        `/deliverables/${deliverableId}/youtube/uploads${buildQuery({
          limit: params.limit ?? 50,
          offset: params.offset ?? 0,
        })}`,
      ),
    ),

  getYouTubeUpload: (uploadId: number) =>
    apiRequest<YouTubeUploadDetailResponse>(pipelinePath(`/youtube/uploads/${uploadId}`)),

  retryYouTubeUpload: (uploadId: number, input: YouTubeUploadActionInput = {}) =>
    apiRequest<YouTubeUploadDetailResponse>(pipelinePath(`/youtube/uploads/${uploadId}/retry`), {
      method: 'POST',
      body: JSON.stringify({
        actor_type: 'human',
        actor_name: input.actor_name?.trim() || 'Local user',
        ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
      }),
    }),

  cancelYouTubeUpload: (uploadId: number, input: YouTubeUploadActionInput = {}) =>
    apiRequest<YouTubeUploadCancelResponse>(pipelinePath(`/youtube/uploads/${uploadId}/cancel`), {
      method: 'POST',
      body: JSON.stringify({
        actor_type: 'human',
        actor_name: input.actor_name?.trim() || 'Local user',
        ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
      }),
    }),
}
