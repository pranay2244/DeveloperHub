const STATUSES = ["provisional", "reviewed", "verified"];
let state = null;
let selectedIndex = 0;
let drafts = {};

const $ = (id) => document.getElementById(id);
const clone = (value) => JSON.parse(JSON.stringify(value));
const current = () => state.candidates[selectedIndex];
const offset = () => Number(current().review_clip_offset_seconds);
const candidateAnnotation = () => drafts[current().candidate_id] || current().annotation;

function element(tag, attributes = {}, text = null) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "class") node.className = value;
    else if (name === "dataset") Object.assign(node.dataset, value);
    else if (name === "checked") node.checked = Boolean(value);
    else if (name === "value") node.value = value ?? "";
    else node.setAttribute(name, value);
  }
  if (text !== null) node.textContent = text;
  return node;
}

function field(labelText, control, className = "") {
  const wrapper = element("label", { class: `field ${className}`.trim() });
  wrapper.append(element("span", {}, labelText), control);
  return wrapper;
}

function selectControl(options, value, dataset = {}) {
  const select = element("select", { dataset });
  for (const [optionValue, label] of options) {
    const option = element("option", { value: optionValue }, label);
    if (optionValue === value) option.selected = true;
    select.append(option);
  }
  return select;
}

function numberOrNull(value) {
  if (value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : Number.NaN;
}

function lines(value) {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

function formatTime(value) {
  return Number(value.toFixed(3)).toString();
}

function localInputValue(sourceValue, mode) {
  if (sourceValue === null || sourceValue === undefined) return "";
  return formatTime(mode === "clip_local" ? sourceValue - offset() : sourceValue);
}

function setStatusOptions(select, value) {
  select.replaceChildren(...STATUSES.map((status) => {
    const option = element("option", { value: status }, status);
    option.selected = status === value;
    return option;
  }));
}

function renderRail() {
  const list = $("candidate-list");
  list.replaceChildren();
  let counts = { provisional: 0, reviewed: 0, verified: 0 };
  state.candidates.forEach((candidate, index) => {
    const annotation = drafts[candidate.candidate_id] || candidate.annotation;
    counts[annotation.annotation_status] += 1;
    const button = element("button", {
      class: `candidate-link${index === selectedIndex ? " active" : ""}`,
      type: "button",
      dataset: { index },
    });
    button.append(
      element("span", { class: `nav-recording-number ${annotation.annotation_status}` },
        candidate.recording_number === null ? "REC ·" : `REC ${candidate.recording_number}`),
      element("span", { class: "nav-file" }, candidate.recording_filename),
      element("span", { class: "nav-candidate-id" }, `Candidate ${candidate.candidate_id}`),
    );
    button.addEventListener("click", () => navigate(Number(button.dataset.index)));
    list.append(button);
  });
  $("progress-panel").innerHTML =
    `<strong>${counts.provisional} need first review</strong><br>` +
    `${counts.reviewed} reviewed · ${counts.verified} verified · ${state.candidates.length - counts.verified} not verified`;
}

function renderEvidence(title, name, value) {
  const box = element("fieldset", { class: "evidence-dimension" });
  box.append(element("h5", {}, title));
  const status = selectControl([
    ["not_assessed", "not assessed"], ["provisional", "provisional"],
    ["reviewed", "reviewed"], ["verified", "verified"],
    ["unavailable", "unavailable"], ["not_relevant", "not relevant"],
  ], value.status, { evidence: name, field: "status" });
  box.append(field("Evidence status", status));
  const supports = selectControl([
    ["unknown", "unknown"], ["true", "supports label"], ["false", "does not support label"],
  ], value.supports_label === null ? "unknown" : String(value.supports_label),
  { evidence: name, field: "supports_label" });
  box.append(field("Relation to event label", supports));
  box.append(field("Observations (one per line)", element("textarea", {
    rows: 3, dataset: { evidence: name, field: "observations" },
  }, value.observations.join("\n"))));
  box.append(field("Evidence references (one per line)", element("textarea", {
    rows: 2, dataset: { evidence: name, field: "evidence_refs" },
  }, value.evidence_refs.join("\n"))));
  const context = element("input", {
    type: "checkbox", checked: value.context_needed,
    dataset: { evidence: name, field: "context_needed" },
  });
  box.append(field("More context needed", context));
  return box;
}

function nextEventId(annotation) {
  const prefix = `${current().candidate_id}-E`;
  const max = annotation.events.reduce((highest, event) => {
    const match = event.event_id.match(/-E(\d+)$/);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);
  return `${prefix}${String(max + 1).padStart(2, "0")}`;
}

function renderEventCard(event, index, mode) {
  const labels = state.event_labels;
  const card = element("article", { class: "event-card", dataset: { eventIndex: index } });
  const heading = element("div", { class: "event-header" });
  heading.append(element("strong", {}, `${event.event_id} · Event ${index + 1}`));
  const remove = element("button", { class: "button small secondary", type: "button" }, "Remove event");
  remove.addEventListener("click", () => {
    const draft = collectDraft();
    if (draft.events.length > 1) {
      draft.events.splice(index, 1);
      drafts[current().candidate_id] = draft;
      renderCandidate();
    }
  });
  remove.disabled = candidateAnnotation().events.length <= 1;
  heading.append(remove);
  card.append(heading);

  const fields = element("div", { class: "event-fields" });
  fields.append(field("Event label", selectControl(
    [["", "Unconfirmed / null"], ...labels.map((label) => [label, label])],
    event.event_label ?? "", { eventField: "event_label" },
  )));
  fields.append(field("Subcategory", element("input", {
    type: "text", value: event.subcategory ?? "", dataset: { eventField: "subcategory" },
  })));
  fields.append(field("Event source label", element("input", {
    type: "text", value: event.source_label, dataset: { eventField: "source_label" },
  })));

  const alternatives = element("fieldset", { class: "alternatives" });
  alternatives.append(element("legend", {}, "Alternative labels"));
  for (const label of labels) {
    const checkbox = element("input", {
      type: "checkbox", checked: event.alternative_labels.includes(label),
      dataset: { alternativeLabel: label },
    });
    const labelNode = element("label");
    labelNode.append(checkbox, document.createTextNode(label));
    alternatives.append(labelNode);
  }
  fields.append(alternatives);

  const boundary = element("div", { class: "boundary-row" });
  const startInput = element("input", {
    type: "number", min: "0", step: "0.001", value: localInputValue(event.source_relative_start_seconds, mode),
    dataset: { eventField: "source_relative_start_seconds" },
  });
  const endInput = element("input", {
    type: "number", min: "0", step: "0.001", value: localInputValue(event.source_relative_end_seconds, mode),
    dataset: { eventField: "source_relative_end_seconds" },
  });
  boundary.append(
    field(`Event start (${mode === "clip_local" ? "clip-local" : "source"} seconds)`, startInput),
    field(`Event end (${mode === "clip_local" ? "clip-local" : "source"} seconds)`, endInput),
    field("Boundary status", selectControl(
      [["unknown", "unknown"], ["provisional", "provisional"], ["reviewed", "reviewed"], ["verified", "verified"]],
      event.boundaries_status, { eventField: "boundaries_status" },
    )),
    element("span", { class: "timestamp-hint" }, `Saved values are source-relative. Review clip offset: +${formatTime(offset())} seconds. Leave both fields blank when boundaries are unknown.`),
  );
  fields.append(boundary);
  const hypothesis = element("input", {
    type: "checkbox", checked: event.hypothesis_only, dataset: { eventField: "hypothesis_only" },
  });
  fields.append(field("Hypothesis only (not an established event)", hypothesis, "wide"));
  card.append(fields);
  return card;
}

function renderEvidenceCard(event, index) {
  const card = element("article", { class: "evidence-card", dataset: { eventIndex: index } });
  card.append(element("h4", {}, `${event.event_id} · ${event.event_label || "Unconfirmed event"}`));
  const dimensions = element("div", { class: "evidence-grid" });
  dimensions.append(
    renderEvidence("Visual evidence", "visual_evidence", event.visual_evidence),
    renderEvidence("Audio / dialogue evidence", "audio_dialogue_evidence", event.audio_dialogue_evidence),
  );
  card.append(dimensions);
  return card;
}

function renderEventReviewCard(event, index) {
  const card = element("article", { class: "event-review-card", dataset: { eventIndex: index } });
  card.append(element("h4", {}, `${event.event_id} · Event review notes`));
  const fields = element("div", { class: "field-grid" });
  fields.append(field("Event confidence (0–1; blank = null)", element("input", {
    type: "number", min: "0", max: "1", step: "0.01", value: event.confidence,
    dataset: { eventReviewField: "confidence" },
  })));
  fields.append(field("Event uncertainty notes (one per line)", element("textarea", {
    rows: 2, dataset: { eventReviewField: "uncertainty_notes" },
  }, event.uncertainty_notes.join("\n")), "wide"));
  fields.append(field("Event reviewer notes", element("textarea", {
    rows: 2, dataset: { eventReviewField: "reviewer_notes" },
  }, event.reviewer_notes), "wide"));
  card.append(fields);
  return card;
}

function renderEventStatusCard(event) {
  const card = element("label", { class: "event-status-card" });
  card.append(
    element("span", {}, `${event.event_id} · ${event.event_label || "Unconfirmed event"}`),
    selectControl(
      STATUSES.map((status) => [status, status]), event.annotation_status,
      { eventStatus: event.event_id },
    ),
  );
  return card;
}

function localDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function renderHistory(item, index) {
  const card = element("div", { class: "history-card", dataset: { historyIndex: index } });
  const grid = element("div", { class: "history-grid" });
  grid.append(field("Reviewer ID", element("input", {
    type: "text", value: item.reviewer_id, dataset: { historyField: "reviewer_id" },
  })));
  grid.append(field("Reviewed at", element("input", {
    type: "datetime-local", value: localDateTime(item.reviewed_at), dataset: { historyField: "reviewed_at" },
  })));
  grid.append(field("Status recorded", selectControl(
    STATUSES.map((status) => [status, status]), item.status,
    { historyField: "status" },
  )));
  grid.append(field("Change summary", element("textarea", {
    rows: 2, dataset: { historyField: "change_summary" },
  }, item.change_summary), "wide"));
  const remove = element("button", { type: "button", class: "button small secondary" }, "Remove history entry");
  remove.addEventListener("click", () => {
    const draft = collectDraft();
    draft.review_history.splice(index, 1);
    drafts[current().candidate_id] = draft;
    renderCandidate();
  });
  grid.append(remove);
  card.append(grid);
  return card;
}

function renderCandidate() {
  const candidate = current();
  const annotation = candidateAnnotation();
  const sourceInterval = candidate.source_interval;
  const clipStart = sourceInterval.start_seconds - candidate.review_clip_offset_seconds;
  const clipEnd = sourceInterval.end_seconds_exclusive - candidate.review_clip_offset_seconds;
  $("main-content").hidden = false;
  $("recording-number").textContent = candidate.recording_number === null
    ? `RECORDING ${candidate.recording_id}`
    : `RECORDING ${candidate.recording_number}`;
  $("candidate-id").textContent = candidate.candidate_id;
  $("status-pill").textContent = annotation.annotation_status;
  $("status-pill").className = `status-pill ${annotation.annotation_status}`;
  $("recording-name").textContent = candidate.recording_filename;
  $("recording-meta").textContent = `Candidate interval · source [${sourceInterval.start_seconds}, ${sourceInterval.end_seconds_exclusive}) seconds`;
  $("position-count").textContent = `${candidate.position} of ${state.candidates.length}`;
  $("offset-badge").textContent = `SOURCE OFFSET  +${formatTime(candidate.review_clip_offset_seconds)}s`;
  $("source-interval").textContent = `[${sourceInterval.start_seconds}, ${sourceInterval.end_seconds_exclusive}) s`;
  $("clip-interval").textContent = `[${formatTime(clipStart)}, ${formatTime(clipEnd)}) s`;
  $("manifest-category").textContent = candidate.provisional_category;
  $("source-label").textContent = annotation.provisional_source_label || "Not supplied";
  const provisional = $("provisional-events");
  provisional.replaceChildren();
  for (const event of annotation.events) {
    const item = element("div", { class: "provisional-event" });
    item.append(
      element("strong", {}, `${event.event_id}: ${event.event_label || "uncertain / unconfirmed"}${event.hypothesis_only ? " · hypothesis only" : ""}`),
      element("span", {}, `${event.source_label}${event.alternative_labels.length ? ` · alternatives: ${event.alternative_labels.join(", ")}` : ""}`),
    );
    provisional.append(item);
  }
  const video = $("review-video");
  if (video.dataset.candidate !== candidate.candidate_id) {
    video.pause();
    video.src = candidate.review_clip_url.replace(/^\\/media\\//, '/api/vision-review/media/');
    video.dataset.candidate = candidate.candidate_id;
    video.load();
  }
  $("seek-start").onclick = () => { video.currentTime = Math.max(0, clipStart); };
  $("seek-end").onclick = () => { video.currentTime = Math.max(0, clipEnd); };
  $("previous-button").disabled = candidate.previous_candidate_id === null;
  $("next-button").disabled = candidate.next_candidate_id === null;
  $("previous-button").onclick = () => navigateToCandidate(candidate.previous_candidate_id);
  $("next-button").onclick = () => navigateToCandidate(candidate.next_candidate_id);

  setStatusOptions($("candidate-status"), annotation.annotation_status);
  $("candidate-confidence").value = annotation.confidence ?? "";
  $("candidate-uncertainty").value = annotation.uncertainty_notes.join("\n");
  $("candidate-notes").value = annotation.reviewer_notes;
  const mode = $("timestamp-mode").value;
  $("events-editor").replaceChildren(...annotation.events.map((event, index) => renderEventCard(event, index, mode)));
  $("evidence-editor").replaceChildren(...annotation.events.map((event, index) => renderEvidenceCard(event, index)));
  $("event-review-editor").replaceChildren(...annotation.events.map((event, index) => renderEventReviewCard(event, index)));
  $("event-status-editor").replaceChildren(...annotation.events.map((event) => renderEventStatusCard(event)));
  const history = $("history-editor");
  history.replaceChildren();
  if (!annotation.review_history.length) history.append(element("p", { class: "empty" }, "No review history recorded yet."));
  annotation.review_history.forEach((item, index) => history.append(renderHistory(item, index)));
  renderRail();
}

function collectDraft() {
  if (!state || !$("main-content") || $("main-content").hidden) return null;
  const candidate = current();
  const base = clone(candidateAnnotation());
  base.annotation_status = $("candidate-status").value;
  base.confidence = numberOrNull($("candidate-confidence").value);
  base.uncertainty_notes = lines($("candidate-uncertainty").value);
  base.reviewer_notes = $("candidate-notes").value;
  base.events = [...$("events-editor").querySelectorAll(".event-card")].map((card, index) => {
    const original = clone(candidateAnnotation().events[index]);
    const read = (name) => card.querySelector(`[data-event-field="${name}"]`);
    original.event_label = read("event_label").value || null;
    original.subcategory = read("subcategory").value.trim() || null;
    original.source_label = read("source_label").value;
    original.hypothesis_only = read("hypothesis_only").checked;
    original.boundaries_status = card.querySelector(".boundary-row [data-event-field='boundaries_status']").value;
    const mode = $("timestamp-mode").value;
    const localOffset = mode === "clip_local" ? candidate.review_clip_offset_seconds : 0;
    const start = numberOrNull(read("source_relative_start_seconds").value);
    const end = numberOrNull(read("source_relative_end_seconds").value);
    original.source_relative_start_seconds = start === null ? null : start + localOffset;
    original.source_relative_end_seconds = end === null ? null : end + localOffset;
    original.alternative_labels = [...card.querySelectorAll("[data-alternative-label]:checked")].map((input) => input.dataset.alternativeLabel);
    return original;
  });
  for (const card of $("evidence-editor").querySelectorAll(".evidence-card")) {
    const eventIndex = Number(card.dataset.eventIndex);
    const event = base.events[eventIndex];
    if (!event) continue;
    for (const name of ["visual_evidence", "audio_dialogue_evidence"]) {
      const box = card.querySelector(`[data-evidence="${name}"]`).closest(".evidence-dimension");
      const value = event[name];
      value.status = box.querySelector("[data-field='status']").value;
      const supports = box.querySelector("[data-field='supports_label']").value;
      value.supports_label = supports === "unknown" ? null : supports === "true";
      value.observations = lines(box.querySelector("[data-field='observations']").value);
      value.evidence_refs = lines(box.querySelector("[data-field='evidence_refs']").value);
      value.context_needed = box.querySelector("[data-field='context_needed']").checked;
    }
  }
  for (const card of $("event-review-editor").querySelectorAll(".event-review-card")) {
    const event = base.events[Number(card.dataset.eventIndex)];
    if (!event) continue;
    event.confidence = numberOrNull(card.querySelector("[data-event-review-field='confidence']").value);
    event.uncertainty_notes = lines(card.querySelector("[data-event-review-field='uncertainty_notes']").value);
    event.reviewer_notes = card.querySelector("[data-event-review-field='reviewer_notes']").value;
  }
  for (const control of $("event-status-editor").querySelectorAll("[data-event-status]")) {
    const event = base.events.find((item) => item.event_id === control.dataset.eventStatus);
    if (event) event.annotation_status = control.value;
  }
  base.review_history = [...$("history-editor").querySelectorAll(".history-card")].map((card, index) => {
    const original = clone(candidateAnnotation().review_history[index]);
    original.reviewer_id = card.querySelector("[data-history-field='reviewer_id']").value.trim();
    const localDate = card.querySelector("[data-history-field='reviewed_at']").value;
    original.reviewed_at = localDate ? new Date(localDate).toISOString() : "";
    original.status = card.querySelector("[data-history-field='status']").value;
    original.change_summary = card.querySelector("[data-history-field='change_summary']").value;
    return original;
  });
  drafts[candidate.candidate_id] = base;
  return base;
}

function validateDraft(draft) {
  const candidate = current();
  const errors = [];
  const checkConfidence = (value, label) => {
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 1)) errors.push(`${label} must be between 0 and 1, or blank.`);
  };
  checkConfidence(draft.confidence, "Candidate confidence");
  draft.events.forEach((event) => {
    checkConfidence(event.confidence, `${event.event_id} confidence`);
    const start = event.source_relative_start_seconds;
    const end = event.source_relative_end_seconds;
    if ((start === null) !== (end === null)) errors.push(`${event.event_id}: enter both event boundaries or leave both blank.`);
    if (start !== null && end !== null && !(candidate.source_interval.start_seconds <= start && start < end && end <= candidate.source_interval.end_seconds_exclusive)) {
      errors.push(`${event.event_id}: boundaries must be ordered and inside the candidate interval.`);
    }
  });
  draft.review_history.forEach((item, index) => {
    if (!item.reviewer_id) errors.push(`Review history ${index + 1}: reviewer ID is required.`);
    if (!item.reviewed_at) errors.push(`Review history ${index + 1}: review time is required.`);
  });
  return errors;
}

function setSaveMessage(message, kind = "") {
  const node = $("save-message");
  node.textContent = message;
  node.className = kind;
}

async function saveCurrent() {
  const draft = collectDraft();
  const validationErrors = validateDraft(draft);
  if (validationErrors.length) {
    setSaveMessage(validationErrors.join(" "), "error");
    return;
  }
  const mode = $("timestamp-mode").value;
  const payloadCandidate = clone(draft);
  if (mode === "clip_local") {
    for (const event of payloadCandidate.events) {
      for (const fieldName of ["source_relative_start_seconds", "source_relative_end_seconds"]) {
        if (event[fieldName] !== null) event[fieldName] -= current().review_clip_offset_seconds;
      }
    }
  }
  $("save-button").disabled = true;
  setSaveMessage("Validating and saving…");
  try {
    const response = await fetch("/api/vision-review/api/annotations", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expected_sha256: state.sha256,
        candidate_id: current().candidate_id,
        candidate: payloadCandidate,
        timestamp_mode: mode,
      }),
    });
    const result = await response.json();
    if (response.status === 409) {
      setSaveMessage(`${result.error} Your edits are still in this page.`, "error");
      if (window.confirm("The annotation file changed outside this tool. Reload the latest file now? Your in-page draft will be discarded.")) await loadState(true);
      return;
    }
    if (!response.ok) {
      setSaveMessage((result.errors || [result.error || "Save failed."]).join(" "), "error");
      return;
    }
    current().annotation = result.candidate;
    state.sha256 = result.sha256;
    delete drafts[current().candidate_id];
    renderCandidate();
    setSaveMessage(`Saved. Backup created: ${result.backup_path}`, "success");
  } catch (error) {
    setSaveMessage(`Could not save: ${error.message}`, "error");
  } finally {
    $("save-button").disabled = false;
  }
}

function navigate(index) {
  if (index < 0 || index >= state.candidates.length || index === selectedIndex) return;
  if (!$("main-content").hidden) collectDraft();
  selectedIndex = index;
  renderCandidate();
  setSaveMessage("");
}

function navigateToCandidate(candidateId) {
  if (!candidateId) return;
  const index = state.candidates.findIndex((candidate) => candidate.candidate_id === candidateId);
  if (index >= 0) navigate(index);
}

async function loadState(discardDrafts = false) {
  const response = await fetch("/api/vision-review/api/state", { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error((data.errors || [data.error || "Could not load dataset."]).join(" "));
  state = data;
  if (discardDrafts) drafts = {};
  $("candidate-total").textContent = String(data.candidates.length);
  renderCandidate();
}

$("previous-button").addEventListener("click", () => navigate(selectedIndex - 1));
$("next-button").addEventListener("click", () => navigate(selectedIndex + 1));
$("save-button").addEventListener("click", saveCurrent);
$("timestamp-mode").addEventListener("change", () => {
  if (state) {
    collectDraft();
    renderCandidate();
  }
});
$("events-editor").addEventListener("input", () => { collectDraft(); renderRail(); });
$("events-editor").addEventListener("change", () => { collectDraft(); renderRail(); });
for (const id of ["candidate-status", "candidate-confidence", "candidate-uncertainty", "candidate-notes"]) {
  $(id).addEventListener("input", () => { collectDraft(); renderRail(); });
  $(id).addEventListener("change", () => { collectDraft(); renderRail(); });
}
$("history-editor").addEventListener("input", () => { collectDraft(); });
$("history-editor").addEventListener("change", () => { collectDraft(); });
$("add-event").addEventListener("click", () => {
  const draft = collectDraft();
  draft.events.push({
    event_id: nextEventId(draft), source_label: "reviewer-added", event_label: null,
    alternative_labels: [], subcategory: null, hypothesis_only: false,
    annotation_status: "provisional", source_relative_start_seconds: null,
    source_relative_end_seconds: null, boundaries_status: "unknown", confidence: null,
    visual_evidence: { status: "not_assessed", supports_label: null, observations: [], evidence_refs: [], context_needed: false },
    audio_dialogue_evidence: { status: "not_assessed", supports_label: null, observations: [], evidence_refs: [], context_needed: false },
    uncertainty_notes: [], reviewer_notes: "",
  });
  drafts[current().candidate_id] = draft;
  renderCandidate();
});
$("add-history").addEventListener("click", () => {
  const draft = collectDraft();
  const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  draft.review_history.push({
    reviewer_id: "", reviewed_at: new Date(local).toISOString(),
    status: draft.annotation_status, change_summary: "",
  });
  drafts[current().candidate_id] = draft;
  renderCandidate();
});

loadState().catch((error) => {
  $("progress-panel").textContent = `Could not load review data: ${error.message}`;
});
