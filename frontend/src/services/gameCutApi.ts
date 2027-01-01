import {
  apiRequest,
  buildApiErrorFromPayload,
  gameCutPath,
  type PaginatedResponse,
} from './apiClient.ts'
import {
  adaptDeliverable,
  adaptDeliverableHistoryEntry,
  adaptGame,
  adaptImportResponse,
  adaptProduction,
  adaptProductionJob,
  adaptProject,
  adaptRecording,
  adaptRegisterResponse,
  adaptRelinkResponse,
  adaptStorageVolume,
  adaptVerifyResponse,
  normalizeNullableText,
  sortDeliverableHistory,
  toBackendDeliverableCreatePayload,
  toBackendDeliverableUpdatePayload,
  toBackendGameCreatePayload,
  toBackendGameUpdatePayload,
  toBackendProductionCreatePayload,
  toBackendProductionJobCreatePayload,
  toBackendProductionJobUpdatePayload,
  toBackendProductionUpdatePayload,
  toBackendProjectCreatePayload,
  toBackendProjectUpdatePayload,
  type DeliverableUpdateInput,
  type DeliverableWriteInput,
  type GameUpdateInput,
  type GameWriteInput,
  type ProductionCreateInput,
  type ProductionJobCreateInput,
  type ProductionJobUpdateInput,
  type ProductionUpdateInput,
  type ProjectRecordingAttachInput,
  type ProjectUpdateInput,
  type ProjectWriteInput,
  type RawRecordingImportResponse,
  type RawRecordingRegisterResponse,
  type RawRecordingRelinkResponse,
  type RawRecordingVerifyResponse,
} from './gameCutAdapter.ts'
import type {
  BackendChannelAsset,
  BackendDeliverable,
  BackendDeliverableHistoryEntry,
  BackendGame,
  BackendProduction,
  BackendProductionJob,
  BackendProductionJobAttempt,
  BackendProject,
  BackendProjectRecording,
  BackendRecording,
  BackendStorageVolume,
  ChannelAssetSource,
  ChannelAssetStatus,
  ChannelAssetType,
  DiscoveredStorageVolume,
  GameCutDeliverableLifecycle,
  GameCutDeliverableType,
  GameCutJobAttemptStatus,
  GameCutJobStatus,
  GameCutJobType,
  GameCutProductionStatus,
  GameCutProjectStatus,
  GameCutRecordingAvailability,
  GameCutRecordingReviewStatus,
  GameCutRecordingWorkflowStatus,
  NativePickerCapabilities,
  NativePickerResult,
  Project,
  Recording,
  RecordingBatchRelinkRequest,
  RecordingBatchRelinkResponse,
  RecordingFingerprintStatusResponse,
  RecordingImportRequest,
  RecordingImportResponse,
  RecordingRegisterRequest,
  RecordingRegisterResponse,
  RecordingRelinkRequest,
  RecordingRelinkResponse,
  RecordingReplaceSourceResponse,
  RecordingStageRequest,
  RecordingStageResponse,
  RecordingVerifyResponse,
  RenderProfilesResponse,
  RenderStartRequest,
  ScanFolderResponse,
  SourceFolderApproveRequest,
  StorageFileListResponse,
  StorageVolumeRegisterRequest,
  UploadRecordingInput,
} from '../types/domain'

const DEFAULT_PAGE_LIMIT = 100
const MAX_PAGINATION_PAGES = 20

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value))
    }
  }
  const encoded = query.toString()
  return encoded ? `?${encoded}` : ''
}

async function fetchAllPages<T>(
  fetchPage: (limit: number, offset: number) => Promise<PaginatedResponse<T>>,
): Promise<T[]> {
  const collected: T[] = []
  let offset = 0
  for (let page = 0; page < MAX_PAGINATION_PAGES; page += 1) {
    const result = await fetchPage(DEFAULT_PAGE_LIMIT, offset)
    collected.push(...result.items)
    if (collected.length >= result.total || result.items.length === 0) {
      break
    }
    offset += result.items.length
  }
  return collected
}

export interface ListGamesParams {
  search?: string
  platform?: string
  genre?: string
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface ListRecordingsParams {
  gameId?: number
  storageVolumeId?: number
  availability?: GameCutRecordingAvailability
  reviewStatus?: GameCutRecordingReviewStatus
  workflowStatus?: GameCutRecordingWorkflowStatus
  attentionOnly?: boolean
  processingOnly?: boolean
  includeDeleted?: boolean
  search?: string
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface ListStorageVolumesParams {
  isOnline?: boolean
  isDefault?: boolean
  limit?: number
  offset?: number
}

export interface ListStorageFilesParams {
  storageVolumeId?: number | null
  subpath?: string
  recursive?: boolean
  limit?: number
}

export interface ListProjectsParams {
  gameId?: number
  status?: GameCutProjectStatus
  excludeStatus?: GameCutProjectStatus
  search?: string
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface ListDeliverablesParams {
  projectId?: number
  deliverableType?: GameCutDeliverableType
  lifecycle?: GameCutDeliverableLifecycle
  platform?: string
  reviewDone?: boolean
  search?: string
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface ListProductionsParams {
  projectId?: number
  deliverableId?: number
  status?: GameCutProductionStatus
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface ListProductionJobsParams {
  productionId?: number
  jobType?: GameCutJobType
  status?: GameCutJobStatus
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface JobAttemptCreateInput {
  attempt_number?: number | null
  status?: GameCutJobAttemptStatus
  worker_id?: string | null
  exit_code?: number | null
  error_code?: string | null
  error_message?: string | null
  log_path?: string | null
  metrics_json?: Record<string, unknown> | null
  duration_ms?: number | null
  started_at?: string | null
  finished_at?: string | null
}

/**
 * Unified GameCut Core API client targeting /api/gamecut/*.
 * Does NOT cover Vision Review (/api/gamecut/vision-review/*) or legacy
 * mock-only endpoints (/api/review-projects, /api/renders).
 *
 * File upload/scanning, real FFmpeg execution, video downloads, and automated
 * job retries are not implemented by the backend and are intentionally omitted.
 */
export const gameCutApi = {
  // ---------------------------------------------------------------------------
  // Games Catalogue
  // ---------------------------------------------------------------------------
  listGames: async (params: ListGamesParams = {}): Promise<PaginatedResponse<BackendGame>> => {
    const query = buildQuery({
      search: params.search?.trim(),
      platform: params.platform,
      genre: params.genre,
      sort_by: params.sortBy,
      sort_dir: params.sortDir,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    const response = await apiRequest<PaginatedResponse<BackendGame>>(gameCutPath(`/games${query}`))
    return {
      ...response,
      items: response.items.map(adaptGame),
    }
  },

  listAllGames: (params: Omit<ListGamesParams, 'limit' | 'offset'> = {}) =>
    fetchAllPages((limit, offset) => gameCutApi.listGames({ ...params, limit, offset })),

  getGame: async (gameId: number): Promise<BackendGame> => {
    const response = await apiRequest<BackendGame>(gameCutPath(`/games/${gameId}`))
    return adaptGame(response)
  },

  createGame: async (input: GameWriteInput): Promise<BackendGame> => {
    const response = await apiRequest<BackendGame>(gameCutPath('/games'), {
      method: 'POST',
      body: JSON.stringify(toBackendGameCreatePayload(input)),
    })
    return adaptGame(response)
  },

  updateGame: async (gameId: number, input: GameUpdateInput): Promise<BackendGame> => {
    const response = await apiRequest<BackendGame>(gameCutPath(`/games/${gameId}`), {
      method: 'PATCH',
      body: JSON.stringify(toBackendGameUpdatePayload(input)),
    })
    return adaptGame(response)
  },

  uploadGameImage: async (gameId: number, file: File): Promise<BackendGame> => {
    const formData = new FormData()
    formData.append('file', file, file.name)
    const response = await apiRequest<BackendGame>(gameCutPath(`/games/${gameId}/image`), {
      method: 'POST',
      body: formData,
    })
    return adaptGame(response)
  },

  deleteGameImage: async (gameId: number): Promise<BackendGame> => {
    const response = await apiRequest<BackendGame>(gameCutPath(`/games/${gameId}/image`), {
      method: 'DELETE',
    })
    return adaptGame(response)
  },

  // ---------------------------------------------------------------------------
  // Recordings (read/detail only — no upload or filesystem scan endpoint)
  // ---------------------------------------------------------------------------
  listRecordings: async (params: ListRecordingsParams = {}): Promise<PaginatedResponse<Recording>> => {
    const query = buildQuery({
      game_id: params.gameId,
      storage_volume_id: params.storageVolumeId,
      availability: params.availability,
      review_status: params.reviewStatus,
      workflow_status: params.workflowStatus,
      attention_only: params.attentionOnly ? true : undefined,
      processing_only: params.processingOnly ? true : undefined,
      include_deleted: params.includeDeleted,
      search: params.search?.trim(),
      sort_by: params.sortBy,
      sort_dir: params.sortDir,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    const response = await apiRequest<PaginatedResponse<BackendRecording>>(
      gameCutPath(`/recordings${query}`),
    )
    return {
      ...response,
      items: response.items.map(adaptRecording),
    }
  },

  listAllRecordings: (params: Omit<ListRecordingsParams, 'limit' | 'offset'> = {}) =>
    fetchAllPages((limit, offset) => gameCutApi.listRecordings({ ...params, limit, offset })),

  getRecording: async (recordingId: number): Promise<Recording> => {
    const response = await apiRequest<BackendRecording>(gameCutPath(`/recordings/${recordingId}`))
    return adaptRecording(response)
  },

  updateRecording: async (
    recordingId: number,
    input: {
      review_status?: GameCutRecordingReviewStatus
      workflow_status?: GameCutRecordingWorkflowStatus
      game_id?: number | null
      notes?: string | null
    },
  ): Promise<Recording> => {
    const response = await apiRequest<BackendRecording>(
      gameCutPath(`/recordings/${recordingId}`),
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    )
    return adaptRecording(response)
  },

  completeRecording: async (recordingId: number): Promise<Recording> => {
    const response = await apiRequest<BackendRecording>(
      gameCutPath(`/recordings/${recordingId}/complete`),
      { method: 'POST' },
    )
    return adaptRecording(response)
  },

  restoreRecording: async (recordingId: number): Promise<Recording> => {
    const response = await apiRequest<BackendRecording>(
      gameCutPath(`/recordings/${recordingId}/restore`),
      { method: 'POST' },
    )
    return adaptRecording(response)
  },

  deleteRecording: (recordingId: number) =>
    apiRequest<void>(gameCutPath(`/recordings/${recordingId}`), { method: 'DELETE' }),

  // ---------------------------------------------------------------------------
  // Projects
  // ---------------------------------------------------------------------------
  listProjects: async (
    params: ListProjectsParams = {},
    gameTitleById?: ReadonlyMap<number, string>,
  ): Promise<PaginatedResponse<Project>> => {
    const query = buildQuery({
      game_id: params.gameId,
      status: params.status,
      exclude_status: params.excludeStatus,
      search: params.search?.trim(),
      sort_by: params.sortBy,
      sort_dir: params.sortDir,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    const response = await apiRequest<PaginatedResponse<BackendProject>>(
      gameCutPath(`/projects${query}`),
    )
    return {
      ...response,
      items: response.items.map((project) => adaptProject(project, gameTitleById)),
    }
  },

  listAllProjects: (
    params: Omit<ListProjectsParams, 'limit' | 'offset'> = {},
    gameTitleById?: ReadonlyMap<number, string>,
  ) =>
    fetchAllPages((limit, offset) =>
      gameCutApi.listProjects({ ...params, limit, offset }, gameTitleById),
    ),

  getProject: async (
    projectId: number,
    gameTitleById?: ReadonlyMap<number, string>,
  ): Promise<Project> => {
    const response = await apiRequest<BackendProject>(gameCutPath(`/projects/${projectId}`))
    return adaptProject(response, gameTitleById)
  },

  createProject: async (
    input: ProjectWriteInput,
    gameTitleById?: ReadonlyMap<number, string>,
  ): Promise<Project> => {
    const response = await apiRequest<BackendProject>(gameCutPath('/projects'), {
      method: 'POST',
      body: JSON.stringify(toBackendProjectCreatePayload(input)),
    })
    return adaptProject(response, gameTitleById)
  },

  updateProject: async (
    projectId: number,
    input: ProjectUpdateInput,
    gameTitleById?: ReadonlyMap<number, string>,
  ): Promise<Project> => {
    const response = await apiRequest<BackendProject>(gameCutPath(`/projects/${projectId}`), {
      method: 'PATCH',
      body: JSON.stringify(toBackendProjectUpdatePayload(input)),
    })
    return adaptProject(response, gameTitleById)
  },

  deleteProject: (projectId: number) =>
    apiRequest<void>(gameCutPath(`/projects/${projectId}`), { method: 'DELETE' }),

  // ---------------------------------------------------------------------------
  // Project <-> Recording links (nested routes return bare arrays)
  // ---------------------------------------------------------------------------
  listProjectRecordings: (projectId: number) =>
    apiRequest<BackendProjectRecording[]>(gameCutPath(`/projects/${projectId}/recordings`)),

  attachProjectRecording: (projectId: number, input: ProjectRecordingAttachInput) =>
    apiRequest<BackendProjectRecording>(gameCutPath(`/projects/${projectId}/recordings`), {
      method: 'POST',
      body: JSON.stringify({
        recording_id: input.recording_id,
        sort_order: input.sort_order ?? 0,
        role: input.role ?? 'primary',
        notes: normalizeNullableText(input.notes),
      }),
    }),

  detachProjectRecording: (projectId: number, recordingId: number) =>
    apiRequest<void>(gameCutPath(`/projects/${projectId}/recordings/${recordingId}`), {
      method: 'DELETE',
    }),

  // ---------------------------------------------------------------------------
  // Deliverables (no revision history, highlight_moment, or upload endpoints)
  // ---------------------------------------------------------------------------
  listProjectDeliverables: async (projectId: number): Promise<BackendDeliverable[]> => {
    const items = await apiRequest<BackendDeliverable[]>(
      gameCutPath(`/projects/${projectId}/deliverables`),
    )
    return items.map(adaptDeliverable)
  },

  createProjectDeliverable: async (
    projectId: number,
    input: DeliverableWriteInput,
  ): Promise<BackendDeliverable> => {
    const created = await apiRequest<BackendDeliverable>(
      gameCutPath(`/projects/${projectId}/deliverables`),
      {
        method: 'POST',
        body: JSON.stringify(toBackendDeliverableCreatePayload(input)),
      },
    )
    return adaptDeliverable(created)
  },

  listDeliverables: async (
    params: ListDeliverablesParams = {},
  ): Promise<PaginatedResponse<BackendDeliverable>> => {
    const query = buildQuery({
      project_id: params.projectId,
      deliverable_type: params.deliverableType,
      lifecycle: params.lifecycle,
      platform: params.platform,
      review_done: params.reviewDone,
      search: params.search?.trim(),
      sort_by: params.sortBy,
      sort_dir: params.sortDir,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    const response = await apiRequest<PaginatedResponse<BackendDeliverable>>(
      gameCutPath(`/deliverables${query}`),
    )
    return {
      ...response,
      items: response.items.map(adaptDeliverable),
    }
  },

  listAllDeliverables: (params: Omit<ListDeliverablesParams, 'limit' | 'offset'> = {}) =>
    fetchAllPages((limit, offset) => gameCutApi.listDeliverables({ ...params, limit, offset })),

  getDeliverable: async (deliverableId: number): Promise<BackendDeliverable> => {
    const item = await apiRequest<BackendDeliverable>(gameCutPath(`/deliverables/${deliverableId}`))
    return adaptDeliverable(item)
  },

  createDeliverable: async (
    projectId: number,
    input: DeliverableWriteInput,
  ): Promise<BackendDeliverable> => {
    const created = await apiRequest<BackendDeliverable>(gameCutPath('/deliverables'), {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        ...toBackendDeliverableCreatePayload(input),
      }),
    })
    return adaptDeliverable(created)
  },

  updateDeliverable: async (
    deliverableId: number,
    input: DeliverableUpdateInput,
  ): Promise<BackendDeliverable> => {
    const updated = await apiRequest<BackendDeliverable>(
      gameCutPath(`/deliverables/${deliverableId}`),
      {
        method: 'PATCH',
        body: JSON.stringify(toBackendDeliverableUpdatePayload(input)),
      },
    )
    return adaptDeliverable(updated)
  },

  deleteDeliverable: (deliverableId: number) =>
    apiRequest<void>(gameCutPath(`/deliverables/${deliverableId}`), { method: 'DELETE' }),

  getDeliverableHistory: async (
    deliverableId: number,
  ): Promise<BackendDeliverableHistoryEntry[]> => {
    const items = await apiRequest<BackendDeliverableHistoryEntry[]>(
      gameCutPath(`/deliverables/${deliverableId}/history`),
    )
    return sortDeliverableHistory(items.map(adaptDeliverableHistoryEntry))
  },

  // ---------------------------------------------------------------------------
  // Productions & Production Jobs (state tracking only — no FFmpeg execution)
  // ---------------------------------------------------------------------------
  listProductions: async (
    params: ListProductionsParams = {},
  ): Promise<PaginatedResponse<BackendProduction>> => {
    const query = buildQuery({
      project_id: params.projectId,
      deliverable_id: params.deliverableId,
      status: params.status,
      sort_by: params.sortBy,
      sort_dir: params.sortDir,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    const response = await apiRequest<PaginatedResponse<BackendProduction>>(
      gameCutPath(`/productions${query}`),
    )
    return {
      ...response,
      items: response.items.map(adaptProduction),
    }
  },

  listAllProductions: (params: Omit<ListProductionsParams, 'limit' | 'offset'> = {}) =>
    fetchAllPages((limit, offset) => gameCutApi.listProductions({ ...params, limit, offset })),

  getProduction: async (productionId: number): Promise<BackendProduction> => {
    const item = await apiRequest<BackendProduction>(gameCutPath(`/productions/${productionId}`))
    return adaptProduction(item)
  },

  createProduction: async (input: ProductionCreateInput): Promise<BackendProduction> => {
    const created = await apiRequest<BackendProduction>(gameCutPath('/productions'), {
      method: 'POST',
      body: JSON.stringify(toBackendProductionCreatePayload(input)),
    })
    return adaptProduction(created)
  },

  updateProduction: async (
    productionId: number,
    input: ProductionUpdateInput,
  ): Promise<BackendProduction> => {
    const updated = await apiRequest<BackendProduction>(
      gameCutPath(`/productions/${productionId}`),
      {
        method: 'PATCH',
        body: JSON.stringify(toBackendProductionUpdatePayload(input)),
      },
    )
    return adaptProduction(updated)
  },

  deleteProduction: (productionId: number) =>
    apiRequest<void>(gameCutPath(`/productions/${productionId}`), { method: 'DELETE' }),

  createProductionJob: async (
    productionId: number,
    input: ProductionJobCreateInput,
  ): Promise<BackendProductionJob> => {
    const created = await apiRequest<BackendProductionJob>(
      gameCutPath(`/productions/${productionId}/jobs`),
      {
        method: 'POST',
        body: JSON.stringify(toBackendProductionJobCreatePayload(input)),
      },
    )
    return adaptProductionJob(created)
  },

  listProductionJobs: async (
    params: ListProductionJobsParams = {},
  ): Promise<PaginatedResponse<BackendProductionJob>> => {
    const query = buildQuery({
      production_id: params.productionId,
      job_type: params.jobType,
      status: params.status,
      sort_by: params.sortBy,
      sort_dir: params.sortDir,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    const response = await apiRequest<PaginatedResponse<BackendProductionJob>>(
      gameCutPath(`/production-jobs${query}`),
    )
    return {
      ...response,
      items: response.items.map(adaptProductionJob),
    }
  },

  listAllProductionJobs: (params: Omit<ListProductionJobsParams, 'limit' | 'offset'> = {}) =>
    fetchAllPages((limit, offset) => gameCutApi.listProductionJobs({ ...params, limit, offset })),

  getProductionJob: async (jobId: number): Promise<BackendProductionJob> => {
    const item = await apiRequest<BackendProductionJob>(gameCutPath(`/production-jobs/${jobId}`))
    return adaptProductionJob(item)
  },

  updateProductionJob: async (
    jobId: number,
    input: ProductionJobUpdateInput,
  ): Promise<BackendProductionJob> => {
    const updated = await apiRequest<BackendProductionJob>(
      gameCutPath(`/production-jobs/${jobId}`),
      {
        method: 'PATCH',
        body: JSON.stringify(toBackendProductionJobUpdatePayload(input)),
      },
    )
    return adaptProductionJob(updated)
  },

  createJobAttempt: (jobId: number, input: JobAttemptCreateInput = {}) =>
    apiRequest<BackendProductionJobAttempt>(gameCutPath(`/production-jobs/${jobId}/attempts`), {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateJobAttempt: (
    jobId: number,
    attemptId: number,
    input: Partial<Omit<JobAttemptCreateInput, 'attempt_number' | 'started_at'>>,
  ) =>
    apiRequest<BackendProductionJobAttempt>(
      gameCutPath(`/production-jobs/${jobId}/attempts/${attemptId}`),
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    ),

  getRenderProfiles: (): Promise<RenderProfilesResponse> =>
    apiRequest<RenderProfilesResponse>(gameCutPath('/productions/render-profiles')),

  startProductionRender: async (
    productionId: number,
    input: RenderStartRequest,
  ): Promise<BackendProductionJob> => {
    const job = await apiRequest<BackendProductionJob>(
      gameCutPath(`/productions/${productionId}/render`),
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    )
    return adaptProductionJob(job)
  },

  cancelProductionJob: async (jobId: number): Promise<BackendProductionJob> => {
    const job = await apiRequest<BackendProductionJob>(
      gameCutPath(`/production-jobs/${jobId}/cancel`),
      { method: 'POST' },
    )
    return adaptProductionJob(job)
  },

  retryProductionJob: async (jobId: number): Promise<BackendProductionJob> => {
    const job = await apiRequest<BackendProductionJob>(
      gameCutPath(`/production-jobs/${jobId}/retry`),
      { method: 'POST' },
    )
    return adaptProductionJob(job)
  },

  getChannelAssetMediaUrl: (assetId: number, options?: { download?: boolean }): string =>
    gameCutPath(
      `/channel-assets/${assetId}/media${options?.download ? '?download=true' : ''}`,
    ),

  listStorageVolumes: async (
    params: ListStorageVolumesParams = {},
  ): Promise<PaginatedResponse<BackendStorageVolume>> => {
    const query = buildQuery({
      is_online: params.isOnline,
      is_default: params.isDefault,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    const response = await apiRequest<PaginatedResponse<BackendStorageVolume>>(
      gameCutPath(`/storage-volumes${query}`),
    )
    return {
      ...response,
      items: response.items.map(adaptStorageVolume),
    }
  },

  listAllStorageVolumes: (params: Omit<ListStorageVolumesParams, 'limit' | 'offset'> = {}) =>
    fetchAllPages((limit, offset) =>
      gameCutApi.listStorageVolumes({ ...params, limit, offset }),
    ),

  listDiscoveredStorageVolumes: (): Promise<DiscoveredStorageVolume[]> =>
    apiRequest<DiscoveredStorageVolume[]>(gameCutPath('/storage-volumes/discovered')),

  registerStorageVolume: async (
    input: StorageVolumeRegisterRequest,
  ): Promise<BackendStorageVolume> => {
    const created = await apiRequest<BackendStorageVolume>(
      gameCutPath('/storage-volumes/register'),
      {
        method: 'POST',
        body: JSON.stringify({
          mount_path: input.mount_path,
          name: normalizeNullableText(input.name),
          notes: normalizeNullableText(input.notes),
        }),
      },
    )
    return adaptStorageVolume(created)
  },

  approveSourceFolder: async (
    input: SourceFolderApproveRequest,
  ): Promise<BackendStorageVolume> => {
    const created = await apiRequest<BackendStorageVolume>(
      gameCutPath('/storage-volumes/approve-folder'),
      {
        method: 'POST',
        body: JSON.stringify({
          folder_path: input.folder_path,
          name: normalizeNullableText(input.name),
          notes: normalizeNullableText(input.notes),
        }),
      },
    )
    return adaptStorageVolume(created)
  },

  deleteStorageVolume: (volumeId: number): Promise<void> =>
    apiRequest<void>(gameCutPath(`/storage-volumes/${volumeId}`), {
      method: 'DELETE',
    }),

  listStorageFiles: (params: ListStorageFilesParams = {}): Promise<StorageFileListResponse> => {
    const query = buildQuery({
      storage_volume_id: params.storageVolumeId ?? undefined,
      subpath: params.subpath,
      recursive: params.recursive,
      limit: params.limit ?? 200,
    })
    return apiRequest<StorageFileListResponse>(gameCutPath(`/recordings/storage-files${query}`))
  },

  importRecordings: async (input: RecordingImportRequest): Promise<RecordingImportResponse> => {
    const response = await apiRequest<RawRecordingImportResponse>(gameCutPath('/recordings/import'), {
      method: 'POST',
      body: JSON.stringify({
        storage_volume_id: input.storage_volume_id ?? null,
        game_id: input.game_id ?? null,
        relative_paths: input.relative_paths,
        notes: normalizeNullableText(input.notes),
        probe_metadata: input.probe_metadata ?? true,
      }),
    })
    return adaptImportResponse(response)
  },

  registerRecordings: async (
    input: RecordingRegisterRequest,
  ): Promise<RecordingRegisterResponse> => {
    const response = await apiRequest<RawRecordingRegisterResponse>(
      gameCutPath('/recordings/register'),
      {
        method: 'POST',
        body: JSON.stringify({
          storage_volume_id: input.storage_volume_id ?? null,
          game_id: input.game_id ?? null,
          relative_paths: input.relative_paths ?? [],
          folder_subpath: input.folder_subpath ?? null,
          recursive: input.recursive ?? true,
          notes: normalizeNullableText(input.notes),
          probe_metadata: input.probe_metadata ?? false,
          wait_for_fingerprint: input.wait_for_fingerprint ?? false,
        }),
      },
    )
    return adaptRegisterResponse(response)
  },

  getRecordingFingerprintStatus: (
    recordingId: number,
  ): Promise<RecordingFingerprintStatusResponse> =>
    apiRequest<RecordingFingerprintStatusResponse>(
      gameCutPath(`/recordings/${recordingId}/fingerprint-status`),
    ),

  refreshRecordingMetadata: (options?: {
    recordingIds?: number[]
    force?: boolean
  }): Promise<{
    ffprobe_available: boolean
    queued_count: number
    skipped_count: number
    recording_ids: number[]
  }> =>
    apiRequest(gameCutPath('/recordings/refresh-metadata'), {
      method: 'POST',
      body: JSON.stringify({
        recording_ids: options?.recordingIds ?? null,
        force: options?.force ?? false,
      }),
    }),

  verifyRecording: async (
    recordingId: number,
    options?: { forceHash?: boolean },
  ): Promise<RecordingVerifyResponse> => {
    const query = buildQuery({ force_hash: options?.forceHash ? true : undefined })
    const response = await apiRequest<RawRecordingVerifyResponse>(
      gameCutPath(`/recordings/${recordingId}/verify${query}`),
      { method: 'POST' },
    )
    return adaptVerifyResponse(response)
  },

  relinkRecording: async (
    recordingId: number,
    input: RecordingRelinkRequest,
  ): Promise<RecordingRelinkResponse> => {
    const response = await apiRequest<RawRecordingRelinkResponse>(
      gameCutPath(`/recordings/${recordingId}/relink`),
      {
        method: 'POST',
        body: JSON.stringify({
          storage_volume_id: input.storage_volume_id ?? null,
          relative_path: input.relative_path,
          register_as_new: input.register_as_new ?? false,
        }),
      },
    )
    return adaptRelinkResponse(response)
  },

  batchRelinkRecordings: (
    input: RecordingBatchRelinkRequest,
  ): Promise<RecordingBatchRelinkResponse> =>
    apiRequest<RecordingBatchRelinkResponse>(gameCutPath('/recordings/relink-batch'), {
      method: 'POST',
      body: JSON.stringify({
        storage_volume_id: input.storage_volume_id ?? null,
        folder_subpath: input.folder_subpath ?? '',
        recursive: input.recursive ?? true,
        recording_ids: input.recording_ids ?? null,
      }),
    }),

  stageRecordingsForEditing: (
    input: RecordingStageRequest,
  ): Promise<RecordingStageResponse> =>
    apiRequest<RecordingStageResponse>(gameCutPath('/recordings/stage'), {
      method: 'POST',
      body: JSON.stringify({
        job_key: input.job_key,
        recording_ids: input.recording_ids,
        reuse_existing: input.reuse_existing ?? true,
      }),
    }),

  cleanupEditingWorkspace: (jobKey: string): Promise<void> =>
    apiRequest<void>(gameCutPath(`/recordings/stage/${encodeURIComponent(jobKey)}`), {
      method: 'DELETE',
    }),

  getPickerCapabilities: (): Promise<NativePickerCapabilities> =>
    apiRequest<NativePickerCapabilities>(gameCutPath('/recordings/picker/capabilities')),

  pickFolderNative: (prompt?: string): Promise<NativePickerResult> =>
    apiRequest<NativePickerResult>(gameCutPath('/recordings/picker/folder'), {
      method: 'POST',
      body: JSON.stringify({ prompt: normalizeNullableText(prompt) }),
    }),

  pickFileNative: (options?: {
    prompt?: string
    allowedExtensions?: string[]
  }): Promise<NativePickerResult> =>
    apiRequest<NativePickerResult>(gameCutPath('/recordings/picker/file'), {
      method: 'POST',
      body: JSON.stringify({
        prompt: normalizeNullableText(options?.prompt),
        allowed_extensions: options?.allowedExtensions ?? null,
      }),
    }),

  scanSourceFolder: (input: {
    folder_path: string
    recursive?: boolean
    probe_metadata?: boolean
    cursor?: string | null
    page_size?: number
  }): Promise<ScanFolderResponse> =>
    apiRequest<ScanFolderResponse>(gameCutPath('/recordings/scan-folder'), {
      method: 'POST',
      body: JSON.stringify({
        folder_path: input.folder_path,
        recursive: input.recursive ?? true,
        probe_metadata: input.probe_metadata ?? false,
        cursor: input.cursor ?? null,
        page_size: input.page_size ?? 200,
      }),
    }),

  getPreviewThumbnailUrl: (token: string): string =>
    gameCutPath(`/recordings/preview-thumbnail?token=${encodeURIComponent(token)}`),

  getRecordingThumbnailUrl: (recordingId: number): string =>
    gameCutPath(`/recordings/${recordingId}/thumbnail`),

  relinkRecordingByFile: async (
    recordingId: number,
    input: { candidate_path: string; notes?: string | null },
  ): Promise<RecordingRelinkResponse> => {
    const response = await apiRequest<RawRecordingRelinkResponse>(
      gameCutPath(`/recordings/${recordingId}/relink-file`),
      {
        method: 'POST',
        body: JSON.stringify({
          candidate_path: input.candidate_path,
          notes: normalizeNullableText(input.notes),
        }),
      },
    )
    return adaptRelinkResponse(response)
  },

  replaceRecordingSource: async (
    recordingId: number,
    input: { candidate_path: string; confirmed: boolean; notes?: string | null },
  ): Promise<RecordingReplaceSourceResponse> => {
    const response = await apiRequest<
      Omit<RecordingReplaceSourceResponse, 'recording'> & { recording?: BackendRecording | null }
    >(gameCutPath(`/recordings/${recordingId}/replace-source`), {
      method: 'POST',
      body: JSON.stringify({
        candidate_path: input.candidate_path,
        confirmed: input.confirmed,
        notes: normalizeNullableText(input.notes),
      }),
    })
    return {
      ...response,
      recording: response.recording ? adaptRecording(response.recording) : null,
    }
  },

  uploadRecording: (input: UploadRecordingInput): Promise<Recording> =>
    new Promise<Recording>((resolve, reject) => {
      if (input.signal?.aborted) {
        const abortError = new Error('Upload cancelled.')
        abortError.name = 'AbortError'
        reject(abortError)
        return
      }

      const formData = new FormData()
      formData.append('file', input.file, input.file.name)
      if (input.storage_volume_id !== undefined && input.storage_volume_id !== null) {
        formData.append('storage_volume_id', String(input.storage_volume_id))
      }
      if (input.game_id !== undefined && input.game_id !== null) {
        formData.append('game_id', String(input.game_id))
      }
      const subdir = normalizeNullableText(input.subdir)
      if (subdir) {
        formData.append('subdir', subdir)
      }
      const notes = normalizeNullableText(input.notes)
      if (notes) {
        formData.append('notes', notes)
      }
      if (input.probe_metadata !== undefined) {
        formData.append('probe_metadata', input.probe_metadata ? 'true' : 'false')
      }

      const xhr = new XMLHttpRequest()
      xhr.open('POST', gameCutPath('/recordings/upload'))

      const cleanupAbort = () => {
        if (input.signal) {
          input.signal.removeEventListener('abort', handleAbort)
        }
      }

      const handleAbort = () => {
        xhr.abort()
      }

      if (input.signal) {
        input.signal.addEventListener('abort', handleAbort, { once: true })
      }

      xhr.upload.onprogress = (event) => {
        if (!input.onProgress) return
        const total = event.lengthComputable && event.total > 0 ? event.total : input.file.size
        const loaded = Math.min(event.loaded, total || event.loaded)
        const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0
        input.onProgress({ loaded, total, percent })
      }

      xhr.onload = () => {
        cleanupAbort()
        let parsed: unknown = null
        if (xhr.responseText) {
          try {
            parsed = JSON.parse(xhr.responseText)
          } catch {
            parsed = null
          }
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          if (parsed && typeof parsed === 'object') {
            input.onProgress?.({
              loaded: input.file.size,
              total: input.file.size,
              percent: 100,
            })
            resolve(adaptRecording(parsed as BackendRecording))
            return
          }
          reject(buildApiErrorFromPayload(xhr.status, { detail: 'Invalid JSON response from upload endpoint.' }))
          return
        }
        reject(buildApiErrorFromPayload(xhr.status, parsed))
      }

      xhr.onerror = () => {
        cleanupAbort()
        reject(new Error('Network error while uploading recording. Please retry.'))
      }

      xhr.onabort = () => {
        cleanupAbort()
        const abortError = new Error('Upload cancelled.')
        abortError.name = 'AbortError'
        reject(abortError)
      }

      xhr.send(formData)
    }),

  listChannelAssets: async (params: {
    project_id?: number
    deliverable_id?: number
    production_id?: number
    asset_type?: ChannelAssetType
    platform?: string
    source?: ChannelAssetSource
    status?: ChannelAssetStatus
    limit?: number
    offset?: number
  } = {}): Promise<PaginatedResponse<BackendChannelAsset>> => {
    type RawChannelAsset = BackendChannelAsset & { file_path?: string | null }
    const page = await apiRequest<PaginatedResponse<RawChannelAsset>>(
      gameCutPath(
        `/channel-assets${buildQuery({
          project_id: params.project_id,
          deliverable_id: params.deliverable_id,
          production_id: params.production_id,
          asset_type: params.asset_type,
          platform: params.platform,
          source: params.source,
          status: params.status,
          limit: params.limit ?? 100,
          offset: params.offset ?? 0,
        })}`,
      ),
    )
    // Never retain or leak backend local OS file_path values in frontend state.
    return {
      ...page,
      items: page.items.map((item) => {
        const { file_path: _omitted, ...safe } = item
        void _omitted
        return safe
      }),
    }
  },
}
