import { useEffect, useRef, useState } from 'react'
import { Pause, Play, Scissors } from 'lucide-react'
import { SegmentedControl } from '../../components/ui/UiPrimitives'
import { formatSeconds, resolveVisionMediaUrl } from '../../services/visionReviewApi'
import type {
  SegmentDecision,
  TimestampMode,
  VisionCandidate,
  VisionEvent,
} from '../../types/visionReview'

export function ClipTimeline({
  candidate,
  events,
  decisions,
  selectedEventId,
  timestampMode,
  onTimestampModeChange,
  onSelectEvent,
  onSplitAtTime,
}: {
  candidate: VisionCandidate
  events: VisionEvent[]
  decisions: Record<string, SegmentDecision>
  selectedEventId: string | null
  timestampMode: TimestampMode
  onTimestampModeChange: (next: TimestampMode) => void
  onSelectEvent: (eventId: string) => void
  onSplitAtTime: (sourceSeconds: number) => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const isDraggingRef = useRef(false)
  const pendingSeekRef = useRef<number | null>(null)

  const [isPlaying, setIsPlaying] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [mediaError, setMediaError] = useState(false)
  const [playheadSource, setPlayheadSource] = useState(candidate.source_interval.start_seconds)

  const windowStart = candidate.source_interval.start_seconds
  const windowEnd = candidate.source_interval.end_seconds_exclusive
  const windowDuration = Math.max(0.1, windowEnd - windowStart)
  const offset = candidate.review_clip_offset_seconds
  const mediaUrl = resolveVisionMediaUrl(candidate.review_clip_url)

  useEffect(() => {
    isDraggingRef.current = false
    setIsDragging(false)
    setIsPlaying(false)
    setMediaError(false)
    pendingSeekRef.current = null
    setPlayheadSource(candidate.source_interval.start_seconds)
  }, [candidate.candidate_id, candidate.source_interval.start_seconds])

  const clampSource = (sourceSeconds: number) =>
    Math.max(windowStart, Math.min(windowEnd, sourceSeconds))

  const applyVideoTime = (sourceSeconds: number) => {
    const video = videoRef.current
    if (!video || mediaError) return
    const clipTime = Math.max(0, sourceSeconds - offset)
    if (video.readyState >= 1) {
      video.currentTime = clipTime
      pendingSeekRef.current = null
    } else {
      pendingSeekRef.current = clipTime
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
    if (!video || mediaError) return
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
    timestampMode === 'clip_local' ? Math.max(0, windowStart - offset) : windowStart
  const displayEnd =
    timestampMode === 'clip_local' ? Math.max(0, windowEnd - offset) : windowEnd
  const displayPlayhead =
    timestampMode === 'clip_local' ? Math.max(0, playheadSource - offset) : playheadSource

  return (
    <div className="vr-media-col">
      <div className="vr-player-frame">
        {!mediaError && mediaUrl ? (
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
                const startClip = Math.max(0, windowStart - offset)
                if (Math.abs(event.currentTarget.currentTime - startClip) > 0.1) {
                  event.currentTarget.currentTime = startClip
                }
              }
            }}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onError={() => setMediaError(true)}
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
            <strong>Video stream unavailable in this environment</strong>
            <span>
              In local mode, GameCut serves the clip from{' '}
              <code>{mediaUrl || 'media endpoint'}</code>. Drag or scroll the timeline below to
              scrub and edit segments.
            </span>
          </div>
        )}
      </div>

      <div className="vr-timeline-panel" onWheel={handleWheel}>
        <div className="vr-transport">
          <div className="vr-transport-left">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={mediaError || !mediaUrl}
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
                { value: 'clip_local', label: 'Clip-local' },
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
          {events.map((ev) => {
            const s = ev.source_relative_start_seconds
            const e = ev.source_relative_end_seconds
            if (s === null || e === null || e <= s) return null
            const leftPct = Math.max(0, ((s - windowStart) / windowDuration) * 100)
            const widthPct = Math.max(1.5, Math.min(100 - leftPct, ((e - s) / windowDuration) * 100))
            const decision = decisions[ev.event_id] ?? 'keep'
            const isSelected = ev.event_id === selectedEventId

            return (
              <button
                key={ev.event_id}
                type="button"
                className={`vr-timeline-seg seg-${decision}${isSelected ? ' selected' : ''}`}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                title={`${ev.event_label || ev.event_id} (${decision})`}
                onClick={(event) => {
                  event.stopPropagation()
                  onSelectEvent(ev.event_id)
                  seekSourceSeconds(s)
                }}
              >
                <span>{ev.event_label || ev.event_id}</span>
              </button>
            )
          })}
          <div className="vr-playhead" style={{ left: `${playheadPct}%` }} aria-hidden="true" />
        </div>

        <div className="vr-timeline-axis tabular">
          <span>{formatSeconds(displayStart)}</span>
          <span className="vr-axis-hint">
            {timestampMode === 'clip_local'
              ? `Clip-local (offset ${formatSeconds(offset)})`
              : 'Source clock'}{' '}
            · Drag or scroll to scrub
          </span>
          <span>{formatSeconds(displayEnd)}</span>
        </div>
      </div>
    </div>
  )
}
