import { useEffect, useRef, useState } from 'react'
import { Pause, Play, Scissors } from 'lucide-react'
import { SegmentedControl } from '../../components/ui/UiPrimitives'
import { isSafeMediaUrl } from '../../services/visionReviewAdapter'
import { formatSeconds, visionReviewApi } from '../../services/visionReviewApi'
import type {
  BackendAnnotationSegment,
  CandidateView,
  MediaProbeResult,
  TimestampMode,
} from '../../types/visionReview'

type MediaSourceMode = 'clip' | 'recording'

export function ClipTimeline({
  candidate,
  segments,
  selectedSegmentId,
  timestampMode,
  mediaRootsConfigured,
  onTimestampModeChange,
  onSelectSegment,
  onSplitAtTime,
}: {
  candidate: CandidateView
  segments: BackendAnnotationSegment[]
  selectedSegmentId: string | null
  timestampMode: TimestampMode
  mediaRootsConfigured: number
  onTimestampModeChange: (next: TimestampMode) => void
  onSelectSegment: (segmentId: string) => void
  onSplitAtTime: (sourceSeconds: number) => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const isDraggingRef = useRef(false)
  const pendingSeekRef = useRef<number | null>(null)

  const [sourceMode, setSourceMode] = useState<MediaSourceMode>(
    candidate.has_dedicated_clip ? 'clip' : 'recording',
  )
  const [isPlaying, setIsPlaying] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [mediaError, setMediaError] = useState(false)
  const [probe, setProbe] = useState<MediaProbeResult | null>(null)
  const [playheadSource, setPlayheadSource] = useState(candidate.window_start_seconds)

  const windowStart = candidate.window_start_seconds
  const maxSegmentEnd = segments.reduce((max, seg) => Math.max(max, seg.end_seconds), windowStart)
  const windowEnd =
    candidate.window_end_seconds !== null && candidate.window_end_seconds > windowStart
      ? Math.max(candidate.window_end_seconds, maxSegmentEnd)
      : Math.max(windowStart + 60, maxSegmentEnd)
  const windowDuration = Math.max(0.1, windowEnd - windowStart)

  const usingDedicatedClip = sourceMode === 'clip' && candidate.has_dedicated_clip
  const offset = usingDedicatedClip ? candidate.clip_offset_seconds : 0
  const rawMediaUrl =
    sourceMode === 'recording' ? candidate.recording_media_url : candidate.clip_url
  const mediaUrl = isSafeMediaUrl(rawMediaUrl) ? rawMediaUrl : ''
  const mediaRootsMissing = mediaRootsConfigured <= 0

  useEffect(() => {
    setSourceMode(candidate.has_dedicated_clip ? 'clip' : 'recording')
  }, [candidate.candidate_key, candidate.has_dedicated_clip])

  useEffect(() => {
    isDraggingRef.current = false
    setIsDragging(false)
    setIsPlaying(false)
    setMediaError(false)
    setProbe(null)
    pendingSeekRef.current = null
    setPlayheadSource(candidate.window_start_seconds)
  }, [candidate.candidate_key, candidate.window_start_seconds, mediaUrl])

  useEffect(() => {
    if (!mediaUrl || mediaRootsMissing) return
    let cancelled = false
    void visionReviewApi.probeMedia(mediaUrl).then((result) => {
      if (cancelled) return
      setProbe(result)
      if (!result.ok) {
        setMediaError(true)
      }
    })
    return () => {
      cancelled = true
    }
  }, [mediaUrl, mediaRootsMissing])

  const clampSource = (sourceSeconds: number) =>
    Math.max(windowStart, Math.min(windowEnd, sourceSeconds))

  const applyVideoTime = (sourceSeconds: number) => {
    const video = videoRef.current
    if (!video || mediaError || mediaRootsMissing) return
    const playerTime = Math.max(0, sourceSeconds - offset)
    if (video.readyState >= 1) {
      video.currentTime = playerTime
      pendingSeekRef.current = null
    } else {
      pendingSeekRef.current = playerTime
    }
  }

  const seekSourceSeconds = (sourceSeconds: number) => {
    const clamped = clampSource(sourceSeconds)
    setPlayheadSource(clamped)
    applyVideoTime(clamped)
  }

  const sourceFromClientX = (clientX: number): number | null => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return null
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return windowStart + ratio * windowDuration
  }

  const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest('.vr-timeline-seg')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    isDraggingRef.current = true
    setIsDragging(true)
    const next = sourceFromClientX(event.clientX)
    if (next !== null) seekSourceSeconds(next)
  }

  const handleTrackPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return
    const next = sourceFromClientX(event.clientX)
    if (next !== null) seekSourceSeconds(next)
  }

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return
    isDraggingRef.current = false
    setIsDragging(false)
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture may already be released
    }
  }

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    const primaryDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
    if (primaryDelta === 0) return
    event.preventDefault()
    const direction = primaryDelta > 0 ? 1 : -1
    const step = event.shiftKey ? 0.25 : Math.max(0.5, windowDuration / 60)
    seekSourceSeconds(playheadSource + direction * step)
  }

  const handleTogglePlay = () => {
    const video = videoRef.current
    if (!video || mediaError || mediaRootsMissing) return
    if (video.paused) {
      void video.play().catch(() => setIsPlaying(false))
    } else {
      video.pause()
    }
  }

  const playheadPct = Math.max(
    0,
    Math.min(100, ((playheadSource - windowStart) / windowDuration) * 100),
  )

  const displayStart =
    timestampMode === 'clip' ? Math.max(0, windowStart - candidate.clip_offset_seconds) : windowStart
  const displayEnd =
    timestampMode === 'clip' ? Math.max(0, windowEnd - candidate.clip_offset_seconds) : windowEnd
  const displayPlayhead =
    timestampMode === 'clip' ? Math.max(0, playheadSource - candidate.clip_offset_seconds) : playheadSource

  const playerDisabled = mediaRootsMissing || mediaError || !mediaUrl

  return (
    <div className="vr-media-col">
      <div className="vr-media-switch">
        <SegmentedControl<MediaSourceMode>
          ariaLabel="Media stream source"
          compact
          value={sourceMode}
          onChange={setSourceMode}
          options={[
            { value: 'clip', label: candidate.has_dedicated_clip ? 'Candidate clip' : 'Clip (recording)' },
            { value: 'recording', label: 'Source recording' },
          ]}
        />
        <span className="vr-media-status">
          {mediaRootsMissing
            ? 'Media roots not configured on backend'
            : probe
              ? probe.message
              : mediaUrl
                ? 'Checking stream availability...'
                : 'No safe media endpoint available'}
        </span>
      </div>

      <div className="vr-player-frame">
        {!playerDisabled ? (
          <video
            ref={videoRef}
            key={mediaUrl}
            className="vr-video"
            src={mediaUrl}
            preload="metadata"
            controls
            onLoadedMetadata={(event) => {
              if (pendingSeekRef.current !== null) {
                event.currentTarget.currentTime = pendingSeekRef.current
                pendingSeekRef.current = null
              } else {
                const initialTime = Math.max(0, windowStart - offset)
                if (Math.abs(event.currentTarget.currentTime - initialTime) > 0.1) {
                  event.currentTarget.currentTime = initialTime
                }
              }
            }}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onError={() => {
              setMediaError(true)
              if (!probe && mediaUrl) {
                void visionReviewApi.probeMedia(mediaUrl).then(setProbe)
              }
            }}
            onTimeUpdate={(event) => {
              if (isDraggingRef.current) return
              setPlayheadSource(clampSource(event.currentTarget.currentTime + offset))
            }}
            onSeeked={(event) => {
              if (isDraggingRef.current) return
              setPlayheadSource(clampSource(event.currentTarget.currentTime + offset))
            }}
          />
        ) : (
          <div className="vr-player-fallback">
            <strong>
              {mediaRootsMissing
                ? 'Media roots are not configured'
                : 'Video stream unavailable'}
            </strong>
            <span>
              {mediaRootsMissing
                ? 'Configure approved media roots on the DeveloperHub backend to stream clips and enable Range seeking. Segment editing and saving remain active below.'
                : probe?.message ||
                  'The backend media endpoint could not stream this asset. Segment editing and saving remain active below.'}
            </span>
            {mediaUrl ? <code>{mediaUrl}</code> : null}
          </div>
        )}
      </div>

      <div className="vr-timeline-panel" onWheel={handleWheel}>
        <div className="vr-transport">
          <div className="vr-transport-left">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={playerDisabled}
              onClick={handleTogglePlay}
            >
              {isPlaying ? <Pause size={13} /> : <Play size={13} />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onSplitAtTime(playheadSource)}
              title="Split segment at current playhead"
            >
              <Scissors size={13} /> Split
            </button>
            <span className="vr-time-readout tabular">
              {formatSeconds(displayPlayhead)} / {formatSeconds(displayEnd)}
            </span>
          </div>

          <div className="vr-transport-right">
            <SegmentedControl<TimestampMode>
              ariaLabel="Timestamp reference mode"
              compact
              value={timestampMode}
              onChange={onTimestampModeChange}
              options={[
                { value: 'source', label: 'Source' },
                { value: 'clip', label: 'Clip' },
              ]}
            />
          </div>
        </div>

        <div
          ref={trackRef}
          className={`vr-timeline-track${isDragging ? ' is-dragging' : ''}`}
          role="slider"
          aria-label="Clip timeline"
          aria-valuemin={Number(displayStart.toFixed(2))}
          aria-valuemax={Number(displayEnd.toFixed(2))}
          aria-valuenow={Number(displayPlayhead.toFixed(2))}
          tabIndex={0}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 0.25 : 1
            if (event.key === 'ArrowRight') {
              event.preventDefault()
              seekSourceSeconds(playheadSource + step)
            } else if (event.key === 'ArrowLeft') {
              event.preventDefault()
              seekSourceSeconds(playheadSource - step)
            } else if (event.key === 'Home') {
              event.preventDefault()
              seekSourceSeconds(windowStart)
            } else if (event.key === 'End') {
              event.preventDefault()
              seekSourceSeconds(windowEnd)
            }
          }}
        >
          {segments.map((seg) => {
            if (seg.end_seconds <= seg.start_seconds) return null
            const leftPct = Math.max(0, ((seg.start_seconds - windowStart) / windowDuration) * 100)
            const widthPct = Math.max(
              1.5,
              Math.min(100 - leftPct, ((seg.end_seconds - seg.start_seconds) / windowDuration) * 100),
            )
            const isSelected = seg.segment_id === selectedSegmentId

            return (
              <button
                key={seg.segment_id}
                type="button"
                className={`vr-timeline-seg seg-${seg.action}${isSelected ? ' selected' : ''}`}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                title={`${seg.label || seg.segment_id} (${seg.action})`}
                onClick={(event) => {
                  event.stopPropagation()
                  onSelectSegment(seg.segment_id)
                  seekSourceSeconds(seg.start_seconds)
                }}
              >
                <span>{seg.label || seg.segment_id}</span>
              </button>
            )
          })}
          <div className="vr-playhead" style={{ left: `${playheadPct}%` }} aria-hidden="true" />
        </div>

        <div className="vr-timeline-axis tabular">
          <span>{formatSeconds(displayStart)}</span>
          <span className="vr-axis-hint">
            {timestampMode === 'clip'
              ? `Clip clock (offset ${formatSeconds(candidate.clip_offset_seconds)})`
              : 'Source clock'}{' '}
            · Drag or scroll to scrub
          </span>
          <span>{formatSeconds(displayEnd)}</span>
        </div>
      </div>
    </div>
  )
}
