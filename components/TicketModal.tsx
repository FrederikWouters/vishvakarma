"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import type { Ticket, Label, SequenceColumn } from "./Board";
import { RichTextEditor, sanitizeHtml, stripHtml } from "./RichText";
import { useDialogs } from "./Dialogs";
import { labelStyle } from "@/lib/labelStyle";
import { LIMITS } from "@/lib/limits";
import { trapTab } from "./focusTrap";

/** The shape the modal passes back on save — includes description so the board
 *  can compute an excerpt. This is intentionally NOT the board Ticket type
 *  (which has excerpt, not description). */
type SavedTicket = {
  id: string;
  title: string;
  description: string | null;
  order?: number;
  number?: number;
  columnId: string;
  labels: Label[];
};

const PALETTE = [
  "#6b7280", "#ef4444", "#f59e0b", "#10b981",
  "#3b82f6", "#8b5cf6", "#ec4899", "#14b8a6",
];

function StatusDropdown({
  sequence,
  value,
  onChange,
}: {
  sequence: SequenceColumn[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = sequence.find((c) => c.id === value);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  return (
    <div className="status-dropdown" ref={ref}>
      <button
        type="button"
        className="status-dropdown-trigger"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Ticket status"
      >
        {current?.name ?? "—"} <span aria-hidden>▾</span>
      </button>
      {open && (
        <div className="status-dropdown-menu" role="listbox">
          {(["analysis", "development", "acceptance"] as const).map((board) => {
            const cols = sequence.filter((c) => c.board === board);
            if (cols.length === 0) return null;
            return (
              <div key={board}>
                <div className="status-dropdown-group">
                  {board[0].toUpperCase() + board.slice(1)}
                </div>
                {cols.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="option"
                    aria-selected={c.id === value}
                    className={`status-dropdown-item${c.id === value ? " selected" : ""}`}
                    onClick={() => { onChange(c.id); setOpen(false); }}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function TicketModal({
  ticket,
  projectId,
  projectKey,
  sequence,
  onClose,
  onSaved,
}: {
  ticket: Ticket;
  projectId: string;
  projectKey: string;
  sequence: SequenceColumn[];
  onClose: () => void;
  onSaved: (t: SavedTicket, newColumnId?: string) => void;
}) {
  const [title, setTitle] = useState(ticket.title);
  const [description, setDescription] = useState("");
  const [descLoading, setDescLoading] = useState(true);
  const [descError, setDescError] = useState(false);
  /** Whether the description was ever successfully loaded. When false and the
   *  user saves, we omit description from the PATCH body so the existing DB
   *  value is preserved (the endpoint only updates description when present). */
  const [descLoaded, setDescLoaded] = useState(false);
  const [selectedColumnId, setSelectedColumnId] = useState(ticket.columnId);
  const [labels, setLabels] = useState<Label[]>(ticket.labels);
  const [allLabels, setAllLabels] = useState<Label[]>([]);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(PALETTE[0]);
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const dialogs = useDialogs();

  // Fetch the full ticket (including description) on mount.
  const fetchDescription = useCallback(async () => {
    setDescLoading(true);
    setDescError(false);
    try {
      const res = await fetch(`/api/tickets/${ticket.id}`);
      if (!res.ok) throw new Error("fetch failed");
      const data = await res.json();
      setDescription(data.description ?? "");
      setDescLoaded(true);
    } catch {
      setDescError(true);
    } finally {
      setDescLoading(false);
    }
  }, [ticket.id]);

  useEffect(() => {
    fetchDescription();
  }, [fetchDescription]);

  // Load the project's existing labels for the picker.
  useEffect(() => {
    fetch(`/api/labels?projectId=${projectId}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((data: Label[]) => setAllLabels(data))
      .catch(() => setAllLabels([]));
  }, [projectId]);

  // Close on Esc.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    titleRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const hasLabel = (id: string) => labels.some((l) => l.id === id);

  function toggleLabel(label: Label) {
    setLabels((prev) =>
      prev.some((l) => l.id === label.id)
        ? prev.filter((l) => l.id !== label.id)
        : [...prev, label]
    );
  }

  async function createLabel(): Promise<Label | null> {
    const name = newName.trim();
    if (!name) return null;
    const res = await fetch("/api/labels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, name, color: newColor }),
    });
    if (!res.ok) return null;
    const label: Label = await res.json();
    setAllLabels((prev) => (prev.some((l) => l.id === label.id) ? prev : [...prev, label]));
    setLabels((prev) => (prev.some((l) => l.id === label.id) ? prev : [...prev, label]));
    setNewName("");
    return label;
  }

  async function save() {
    setSaving(true);
    try {
      // Flush a label the user typed but didn't click "Add" — otherwise Save
      // would silently drop it. Build the final id list from the result, not
      // from React state (setState is async and wouldn't be visible yet).
      let finalLabels = labels;
      if (newName.trim()) {
        const created = await createLabel();
        if (created && !finalLabels.some((l) => l.id === created.id)) {
          finalLabels = [...finalLabels, created];
        }
      }
      const patchBody: Record<string, unknown> = {
        title: title.trim() || ticket.title,
        labelIds: finalLabels.map((l) => l.id),
      };
      // Only include description if it was successfully loaded. When the fetch
      // failed, omitting the field preserves the existing DB value (the PATCH
      // endpoint only updates description when typeof body.description === "string").
      if (descLoaded) {
        const cleanHtml = sanitizeHtml(description);
        const descOut = stripHtml(cleanHtml) ? cleanHtml : "";
        patchBody.description = descOut;
      }
      if (selectedColumnId !== ticket.columnId) {
        patchBody.columnId = selectedColumnId;
      }
      const res = await fetch(`/api/tickets/${ticket.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patchBody),
      });
      if (!res.ok) {
        // Surface the failure instead of silently returning; the modal stays
        // open so the user's edits aren't lost (VSK-21).
        await dialogs.alert({
          title: "Couldn't save ticket",
          message: "Your changes weren't saved. Please try again.",
        });
        return;
      }
      const updated = await res.json();
      const newColumnId = selectedColumnId !== ticket.columnId ? selectedColumnId : undefined;
      onSaved(
        {
          id: ticket.id,
          title: updated.title,
          description: updated.description ?? null,
          columnId: updated.columnId ?? ticket.columnId,
          labels: updated.labels ?? finalLabels,
        },
        newColumnId,
      );
      onClose();
    } catch {
      // Network error / fetch threw — don't leave the button stuck on "Saving…".
      await dialogs.alert({
        title: "Couldn't save ticket",
        message: "Your changes weren't saved. Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  const unusedLabels = allLabels.filter((l) => !hasLabel(l.id));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Ticket ${projectKey}-${ticket.number}`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => trapTab(e, modalRef.current)}
      >
        <div className="modal-head">
          <span className="modal-key">
            {projectKey}-{ticket.number}
          </span>
          <StatusDropdown
            sequence={sequence}
            value={selectedColumnId}
            onChange={setSelectedColumnId}
          />
          <button className="modal-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <label className="modal-label">Title</label>
        <input
          ref={titleRef}
          className="modal-input"
          value={title}
          maxLength={LIMITS.ticketTitle}
          onChange={(e) => setTitle(e.target.value)}
        />

        <label className="modal-label">Description</label>
        {descLoading ? (
          <div className="desc-skeleton" aria-busy="true" aria-label="Loading description">
            <div className="desc-skeleton-line" style={{ width: "90%" }} />
            <div className="desc-skeleton-line" style={{ width: "70%" }} />
            <div className="desc-skeleton-line" style={{ width: "80%" }} />
          </div>
        ) : descError ? (
          <div className="desc-error" role="alert">
            <span>Could not load description.</span>
            <button className="btn btn-sm" onClick={fetchDescription}>
              Retry
            </button>
          </div>
        ) : (
          <RichTextEditor initialValue={description} onChange={setDescription} />
        )}

        <label className="modal-label">Labels</label>
        <div className="modal-chips">
          {labels.length === 0 && <span className="subtle">None</span>}
          {labels.map((l) => (
            <button
              key={l.id}
              className="chip chip-removable"
              style={labelStyle(l.color)}
              onClick={() => toggleLabel(l)}
              title="Remove label"
            >
              {l.name} <span aria-hidden>×</span>
            </button>
          ))}
        </div>

        {unusedLabels.length > 0 && (
          <div className="modal-chips modal-chips-add">
            {unusedLabels.map((l) => (
              <button
                key={l.id}
                className="chip chip-add"
                style={labelStyle(l.color)}
                onClick={() => toggleLabel(l)}
                title="Add label"
              >
                + {l.name}
              </button>
            ))}
          </div>
        )}

        <div className="modal-newlabel">
          <input
            className="modal-input modal-input-inline"
            value={newName}
            maxLength={LIMITS.labelName}
            placeholder="New label…"
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                createLabel();
              }
            }}
          />
          <div className="swatches">
            {PALETTE.map((c) => (
              <button
                key={c}
                className={`swatch${newColor === c ? " selected" : ""}`}
                style={{ backgroundColor: c }}
                onClick={() => setNewColor(c)}
                aria-label={`Color ${c}`}
              />
            ))}
          </div>
          <button className="btn" onClick={createLabel} disabled={!newName.trim()}>
            Add
          </button>
        </div>

        {/* Deep-link to Settings pre-scoped to THIS ticket's project, so the
            labels managed there match the ones offered here (VSK-28 FR1/FR2).
            A real <a href> — keyboard-focusable and new-tab friendly. */}
        <a className="modal-manage-labels" href={`/settings?project=${projectId}`}>
          Manage labels in Settings →
        </a>

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
