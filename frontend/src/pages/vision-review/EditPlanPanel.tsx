import { useState } from 'react'
import { Check, Copy, Download, Plus, Trash2 } from 'lucide-react'
import { CustomSelect } from '../../components/ui/SelectControls'
import { SegmentedControl } from '../../components/ui/UiPrimitives'
import {
  formatClock,
  formatSeconds,
  fromDisplayTime,
  toDisplayTime,
} from '../../services/visionReviewApi'
import type {
  EditPlanCreationMode,
  EditPlanJson,
  EditPlanSegment,
  ManualInstructionParseIssue,
  SegmentDecision,
  TimestampMode,
} from '../../types/visionReview'

const MODIFY_TEMPLATES = [
  'Keep highlights only and remove idle downtime.',
  'Tighten pauses longer than 1.5s between actions.',
  'Prioritize sequences with clear visual action before dialogue.',
]

const DECISION_OPTIONS = [
  { value: 'keep', label: 'Keep' },
  { value: 'trim', label: 'Trim' },
  { value: 'remove', label: 'Remove' },
]

export function EditPlanWorkflowTab({
  creationMode,
  onCreationModeChange,
  timestampMode,
  offsetSeconds,
  existingSegments,
  aiInstructions,
  onAiInstructionsChange,
  modifyInstructions,
  onModifyInstructionsChange,
  manualInstructions,
  onManualInstructionsChange,
  manualParseIssues,
  onParseManualInstructions,
  onLoadCurrentIntoManual,
  onUseManualExample,
  manualSegments,
  onUpdateManualSegment,
  onAddManualSegment,
  onRemoveManualSegment,
  plan,
  canApprove,
  saving,
  onApprove,
  onRevokeApproval,
}: {
  creationMode: EditPlanCreationMode
  onCreationModeChange: (next: EditPlanCreationMode) => void
  timestampMode: TimestampMode
  offsetSeconds: number
  existingSegments: EditPlanSegment[]
  aiInstructions: string
  onAiInstructionsChange: (next: string) => void
  modifyInstructions: string
  onModifyInstructionsChange: (next: string) => void
  manualInstructions: string
  onManualInstructionsChange: (next: string) => void
  manualParseIssues: ManualInstructionParseIssue[]
  onParseManualInstructions: () => void
  onLoadCurrentIntoManual: () => void
  onUseManualExample: () => void
  manualSegments: EditPlanSegment[]
  onUpdateManualSegment: (index: number, patch: Partial<EditPlanSegment>) => void
  onAddManualSegment: () => void
  onRemoveManualSegment: (index: number) => void
  plan: EditPlanJson
  canApprove: boolean
  saving?: boolean
  onApprove: () => void
  onRevokeApproval: () => void
}) {
  const [copied, setCopied] = useState(false)
  const jsonText = JSON.stringify(plan, null, 2)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      // Clipboard may be restricted in sandbox
    }
  }

  const handleDownload = () => {
    const blob = new Blob([jsonText], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${plan.plan_id}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="vr-inspector-section">
      <div className="vr-workflow-switch">
        <SegmentedControl<EditPlanCreationMode>
          ariaLabel="Edit plan creation workflow"
          compact
          value={creationMode}
          onChange={onCreationModeChange}
          options={[
            { value: 'ai_generate', label: 'AI generate' },
            { value: 'modify_existing', label: 'Modify plan' },
            { value: 'manual', label: 'Manual' },
          ]}
        />
      </div>

      {creationMode === 'ai_generate' ? (
        <div className="vr-workflow-body">
          <div className="vr-note">
            <strong>Future local AI workflow (not implemented)</strong> — Notes entered below are
            kept in the exported JSON preview as <code>ai_metadata.instructions_text</code>.
          </div>
          <label className="form-field">
            <span>Desired plan direction (optional brief)</span>
            <textarea
              rows={4}
              value={aiInstructions}
              placeholder="e.g. Build a tight 90s highlight cut focusing on boss phases and clean transitions..."
              onChange={(event) => onAiInstructionsChange(event.target.value)}
            />
          </label>
        </div>
      ) : null}

      {creationMode === 'modify_existing' ? (
        <div className="vr-workflow-body">
          <div className="vr-context-box">
            <div className="vr-context-head">
              <span>Current plan context</span>
              <span className="tabular">{existingSegments.length} segments</span>
            </div>
            {existingSegments.length ? (
              <div className="vr-context-list">
                {existingSegments.map((seg) => (
                  <div key={seg.segment_id} className="vr-context-row">
                    <span className={`vr-ctx-action action-${seg.action}`}>{seg.action}</span>
                    <span className="vr-ctx-time tabular">
                      {formatClock(seg.source_start_seconds)}–{formatClock(seg.source_end_seconds)}
                    </span>
                    <span className="vr-ctx-label">{seg.label}</span>
                  </div>
                ))}
              </div>
            ) : (
              <span className="vr-subtle-label">No segments defined yet.</span>
            )}
          </div>

          <label className="form-field">
            <span>Modification instructions (natural language)</span>
            <textarea
              rows={4}
              value={modifyInstructions}
              placeholder="Describe how to adjust the existing segments above..."
              onChange={(event) => onModifyInstructionsChange(event.target.value)}
            />
          </label>

          <div className="vr-template-list">
            <span className="vr-subtle-label">Quick starters</span>
            <div className="vr-template-btns">
              {MODIFY_TEMPLATES.map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  className="btn btn-secondary btn-sm vr-template-btn"
                  onClick={() =>
                    onModifyInstructionsChange(
                      modifyInstructions.trim() ? `${modifyInstructions.trim()}\n${tpl}` : tpl,
                    )
                  }
                >
                  + {tpl}
                </button>
              ))}
            </div>
          </div>

          <p className="vr-note">
            Local AI modification inference is pending. Instructions are preserved in{' '}
            <code>ai_metadata.instructions_text</code> alongside the current segment context.
          </p>
        </div>
      ) : null}

      {creationMode === 'manual' ? (
        <div className="vr-workflow-body">
          <div className="vr-manual-head">
            <span className="vr-subtle-label">
              Manual timestamp instructions ({timestampMode === 'clip' ? 'clip' : 'source'} clock)
            </span>
            <div className="row-actions">
              <button
                type="button"
                className="text-btn"
                onClick={onUseManualExample}
              >
                Example
              </button>
              <button
                type="button"
                className="text-btn"
                onClick={onLoadCurrentIntoManual}
              >
                From segments
              </button>
            </div>
          </div>

          <textarea
            className="vr-manual-textarea"
            rows={5}
            value={manualInstructions}
            placeholder={'Keep 00:00–05:12\nTrim 05:12–05:20\nKeep 05:20–12:45\nRemove 12:45–13:10'}
            onChange={(event) => onManualInstructionsChange(event.target.value)}
          />

          <div className="vr-manual-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onParseManualInstructions}
            >
              Apply instructions to table
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onAddManualSegment}
            >
              <Plus size={12} /> Add row
            </button>
          </div>

          <p className="vr-note">
            <strong>Manual deterministic mode</strong> — Parses exact <code>Keep</code>,{' '}
            <code>Trim</code>, and <code>Remove</code> timestamp lines directly into the plan
            table below.
          </p>

          {manualParseIssues.length ? (
            <div className="vr-parse-issues" role="alert">
              {manualParseIssues.map((issue) => (
                <div key={`${issue.lineNumber}-${issue.rawLine}`}>
                  Line {issue.lineNumber}: {issue.message}
                </div>
              ))}
            </div>
          ) : null}

          <div className="vr-manual-table">
            {manualSegments.map((seg, idx) => (
              <div key={seg.segment_id} className="vr-manual-row">
                <div className="vr-manual-row-top">
                  <div className="vr-manual-select">
                    <CustomSelect
                      id={`vr-man-action-${idx}`}
                      ariaLabel={`Action for manual segment ${idx + 1}`}
                      compact
                      value={seg.action}
                      onChange={(next) =>
                        onUpdateManualSegment(idx, { action: next as SegmentDecision })
                      }
                      options={DECISION_OPTIONS}
                    />
                  </div>
                  <input
                    className="vr-compact-input tabular"
                    type="number"
                    step="0.1"
                    aria-label={`Start seconds for manual segment ${idx + 1}`}
                    value={toDisplayTime(seg.source_start_seconds, offsetSeconds, timestampMode)}
                    onChange={(event) => {
                      const nextStart = fromDisplayTime(
                        event.target.value,
                        offsetSeconds,
                        timestampMode,
                      )
                      onUpdateManualSegment(idx, {
                        source_start_seconds: Number.isFinite(nextStart) ? nextStart : null,
                      })
                    }}
                    placeholder="Start"
                  />
                  <input
                    className="vr-compact-input tabular"
                    type="number"
                    step="0.1"
                    aria-label={`End seconds for manual segment ${idx + 1}`}
                    value={toDisplayTime(seg.source_end_seconds, offsetSeconds, timestampMode)}
                    onChange={(event) => {
                      const nextEnd = fromDisplayTime(
                        event.target.value,
                        offsetSeconds,
                        timestampMode,
                      )
                      onUpdateManualSegment(idx, {
                        source_end_seconds: Number.isFinite(nextEnd) ? nextEnd : null,
                      })
                    }}
                    placeholder="End"
                  />
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label={`Remove manual segment ${idx + 1}`}
                    onClick={() => onRemoveManualSegment(idx)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <input
                  className="vr-compact-input"
                  type="text"
                  aria-label={`Label or note for manual segment ${idx + 1}`}
                  value={seg.label}
                  placeholder="Label or note"
                  onChange={(event) =>
                    onUpdateManualSegment(idx, {
                      label: event.target.value,
                      notes: event.target.value,
                    })
                  }
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="vr-plan-divider" />

      <p className="vr-note">
        Approving saves this candidate&apos;s annotation as <code>approved</code> via{' '}
        <code>PUT /api/gamecut/vision-review/annotations</code>. Deliverable-level plan revision
        storage is not exposed by the unified backend.
      </p>

      <div className="vr-plan-summary">
        <div className="vr-plan-stat">
          <span>Source</span>
          <strong>{plan.instruction_source === 'manual' ? 'Manual' : 'AI / NL brief'}</strong>
        </div>
        <div className="vr-plan-stat">
          <span>Decisions</span>
          <strong className="tabular">
            {plan.summary.kept_segments}K · {plan.summary.trimmed_segments}T ·{' '}
            {plan.summary.removed_segments}R
          </strong>
        </div>
        <div className="vr-plan-stat">
          <span>Kept length</span>
          <strong className="tabular">{formatSeconds(plan.summary.kept_duration_seconds)}</strong>
        </div>
        <div className="vr-plan-stat">
          <span>Approval</span>
          <strong
            className={`vr-status-${plan.approval_status === 'approved' ? 'approved' : 'pending'}`}
          >
            {plan.approval_status}
          </strong>
        </div>
      </div>

      <div className="vr-plan-actions">
        {plan.approval_status === 'approved' ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRevokeApproval}>
            Revert to draft
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!canApprove || saving || plan.segments.length === 0}
            onClick={onApprove}
          >
            <Check size={13} /> {saving ? 'Saving...' : 'Approve candidate'}
          </button>
        )}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleCopy()}>
          <Copy size={13} /> {copied ? 'Copied' : 'Copy JSON'}
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownload}>
          <Download size={13} /> Download
        </button>
      </div>

      <pre className="vr-json-preview" aria-label="Structured edit plan JSON">
        {jsonText}
      </pre>
    </div>
  )
}
