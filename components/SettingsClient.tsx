"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BOARDS, GLOBAL_LABELS_PROJECT_KEY } from "@/lib/boards";
import { useDialogs } from "./Dialogs";
import { labelStyle } from "@/lib/labelStyle";
import { LIMITS } from "@/lib/limits";
import { resolveInitialProject } from "@/lib/settingsProject";
import {
  deleteGlobalMessage,
  globalLabels,
  placeLabel,
  type SettingsLabel as Lab,
} from "@/lib/settingsLabels";

const PALETTE = [
  "#6b7280", "#ef4444", "#f59e0b", "#10b981",
  "#3b82f6", "#8b5cf6", "#ec4899", "#14b8a6",
];

type Col = { id: string; name: string; board: string; order: number; ticketCount: number };
type Proj = { id: string; name: string; key: string; columns: Col[]; labels: Lab[] };

async function api(path: string, method: string, body?: unknown) {
  try {
    const res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data } as { ok: boolean; data: any };
  } catch {
    return { ok: false, data: { error: "The server could not be reached. Please try again." } };
  }
}

export default function SettingsClient({
  projects: initial,
  initialProjectId,
}: {
  projects: Proj[];
  initialProjectId?: string;
}) {
  const dialogs = useDialogs();
  const [projects, setProjects] = useState<Proj[]>(initial);
  // Open on the requested project (e.g. from a ticket's "Manage labels" link),
  // not the newest one — that mismatch was the VSK-28 bug.
  const [selectedId, setSelectedId] = useState<string>(
    resolveInitialProject(initial, initialProjectId)
  );
  const [newLabelName, setNewLabelName] = useState("");
  const [newLabelColor, setNewLabelColor] = useState(PALETTE[0]);

  // Result of the last global/local switch; shown and announced (WCAG 4.1.3).
  const [labelStatus, setLabelStatus] = useState("");
  const labelHeadingRef = useRef<HTMLHeadingElement>(null);

  const project = projects.find((p) => p.id === selectedId);
  const { owner: globalOwner, labels: globals } = globalLabels(projects);

  function patchProject(fn: (p: Proj) => Proj) {
    setProjects((prev) => prev.map((p) => (p.id === selectedId ? fn(p) : p)));
  }

  // ── Columns ────────────────────────────────────────────────────
  async function addColumn(board: string) {
    const name = await dialogs.prompt({
      title: "Add column",
      label: "Column name",
      placeholder: "e.g. To Do",
      confirmText: "Add",
      maxLength: LIMITS.columnName,
    });
    if (!name?.trim() || !project) return;
    const { ok, data } = await api("/api/columns", "POST", {
      projectId: project.id,
      board,
      name: name.trim(),
    });
    if (!ok) return dialogs.alert({ title: "Couldn't add column", message: data.error });
    patchProject((p) => ({
      ...p,
      columns: [...p.columns, { ...data, ticketCount: 0 }],
    }));
  }

  async function renameColumn(col: Col) {
    const name = await dialogs.prompt({
      title: "Rename column",
      label: "Column name",
      initial: col.name,
      confirmText: "Save",
      maxLength: LIMITS.columnName,
    });
    if (!name?.trim()) return;
    const { ok, data } = await api(`/api/columns/${col.id}`, "PATCH", { name: name.trim() });
    if (!ok) return dialogs.alert({ title: "Couldn't rename", message: data.error });
    patchProject((p) => ({
      ...p,
      columns: p.columns.map((c) => (c.id === col.id ? { ...c, name: data.name } : c)),
    }));
  }

  async function deleteColumn(col: Col) {
    if (col.ticketCount > 0) {
      return dialogs.alert({
        title: "Column not empty",
        message: `"${col.name}" has ${col.ticketCount} ticket(s). Move or delete them first.`,
      });
    }
    const ok = await dialogs.confirm({
      title: "Delete column",
      message: `Delete "${col.name}"?`,
      confirmText: "Delete",
      danger: true,
    });
    if (!ok) return;
    const res = await api(`/api/columns/${col.id}`, "DELETE");
    if (!res.ok) return dialogs.alert({ title: "Couldn't delete", message: res.data.error });
    patchProject((p) => ({ ...p, columns: p.columns.filter((c) => c.id !== col.id) }));
  }

  // ── Labels ─────────────────────────────────────────────────────
  // Dialogs don't give focus back, and a switch or delete can remove the row the
  // user was on. Return to the button, or else to the heading (WCAG 2.4.3).
  // Callers that remove a row do so in flushSync, so isConnected is up to date.
  function restoreFocus(button: HTMLElement) {
    window.setTimeout(() => {
      if (button.isConnected) button.focus();
      else labelHeadingRef.current?.focus();
    });
  }

  async function createLabel() {
    setLabelStatus("");
    const name = newLabelName.trim();
    if (!name || !project) return;
    const { ok, data } = await api("/api/labels", "POST", {
      projectId: project.id,
      name,
      color: newLabelColor,
    });
    if (!ok) return dialogs.alert({ title: "Couldn't create label", message: data.error });
    if (data.isGlobal) {
      // The name belongs to a global label: nothing was created (FR11).
      setProjects((prev) => placeLabel(prev, data));
      setNewLabelName("");
      return dialogs.alert({
        title: "Label already exists",
        message: `"${data.name}" is a global label, so you can already use it in ${project.name}. No new label was created.`,
      });
    }
    patchProject((p) => ({
      ...p,
      labels: p.labels.some((l) => l.id === data.id)
        ? p.labels.map((l) => (l.id === data.id ? data : l))
        : [...p.labels, data],
    }));
    setNewLabelName("");
  }

  async function renameLabel(l: Lab, button: HTMLElement) {
    const name = await dialogs.prompt({
      title: "Rename label",
      label: "Label name",
      initial: l.name,
      confirmText: "Save",
      maxLength: LIMITS.labelName,
    });
    if (!name?.trim()) return restoreFocus(button);
    const { ok, data } = await api(`/api/labels/${l.id}`, "PATCH", { name: name.trim() });
    if (!ok) {
      await dialogs.alert({ title: "Couldn't rename", message: data.error });
      return restoreFocus(button);
    }
    patchProject((p) => ({
      ...p,
      labels: p.labels.map((x) => (x.id === l.id ? { ...x, name: data.name } : x)),
    }));
    restoreFocus(button);
  }

  async function recolorLabel(l: Lab, color: string) {
    if (color === l.color) return;
    const { ok, data } = await api(`/api/labels/${l.id}`, "PATCH", { color });
    if (!ok) return;
    patchProject((p) => ({
      ...p,
      labels: p.labels.map((x) => (x.id === l.id ? { ...x, color: data.color } : x)),
    }));
  }

  async function switchGlobal(l: Lab, button: HTMLElement) {
    setLabelStatus("");
    const { ok, data } = await api(`/api/labels/${l.id}`, "PATCH", { isGlobal: !l.isGlobal });
    if (!ok) {
      await dialogs.alert({
        title: l.isGlobal ? "Couldn't make label local" : "Couldn't make label global",
        message: data.error,
      });
      return restoreFocus(button);
    }
    flushSync(() => setProjects((prev) => placeLabel(prev, data)));
    const owner = projects.find((p) => p.id === data.projectId);
    setLabelStatus(
      data.isGlobal
        ? `"${data.name}" is now a global label. All projects can use it.`
        : `"${data.name}" is now a local label of ${owner?.name} (${owner?.key}).`
    );
    restoreFocus(button);
  }

  async function deleteLabel(l: Lab, button: HTMLElement) {
    setLabelStatus("");
    let message = `Delete "${l.name}"? It will be removed from all tickets.`;
    if (l.isGlobal) {
      // Other projects lose the label too, so say where first (FR14).
      const { ok, data } = await api(`/api/labels/${l.id}`, "GET");
      if (!ok) {
        await dialogs.alert({ title: "Couldn't delete label", message: data.error });
        return restoreFocus(button);
      }
      message = deleteGlobalMessage(l.name, data.usage);
    }
    const ok = await dialogs.confirm({
      title: l.isGlobal ? "Delete global label" : "Delete label",
      message,
      confirmText: "Delete",
      danger: true,
    });
    if (!ok) return restoreFocus(button);
    const res = await api(`/api/labels/${l.id}`, "DELETE");
    if (!res.ok) {
      await dialogs.alert({ title: "Couldn't delete label", message: res.data.error });
      return restoreFocus(button);
    }
    flushSync(() =>
      patchProject((p) => ({ ...p, labels: p.labels.filter((x) => x.id !== l.id) }))
    );
    restoreFocus(button);
  }

  if (!project) return null;

  return (
    <div className="settings">
      <div className="settings-picker">
        <label className="modal-label">Project</label>
        <select
          className="modal-input"
          value={selectedId}
          onChange={(e) => {
            setSelectedId(e.target.value);
            setLabelStatus("");
          }}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.key})
            </option>
          ))}
        </select>
      </div>

      <section className="settings-section">
        <h2 className="settings-heading">Columns</h2>
        {BOARDS.map((b) => {
          const cols = project.columns.filter((c) => c.board === b.slug);
          return (
            <div key={b.slug} className="settings-board">
              <div className="settings-board-head">
                <span>{b.label}</span>
                <button className="btn btn-sm" onClick={() => addColumn(b.slug)}>
                  + Add
                </button>
              </div>
              {cols.length === 0 && <div className="subtle settings-empty">No columns</div>}
              {cols.map((c) => (
                <div key={c.id} className="settings-row">
                  <span className="settings-row-name">{c.name}</span>
                  <span className="settings-count subtle">{c.ticketCount}</span>
                  <button className="btn btn-sm" onClick={() => renameColumn(c)}>
                    Rename
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => deleteColumn(c)}
                    disabled={c.ticketCount > 0}
                    title={c.ticketCount > 0 ? "Column has tickets" : "Delete column"}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          );
        })}
      </section>

      <section className="settings-section">
        <h2 className="settings-heading" ref={labelHeadingRef} tabIndex={-1}>
          Labels for {project.name} ({project.key})
        </h2>
        <div role="status" className="subtle settings-status">
          {labelStatus}
        </div>
        {project.labels.length === 0 && (
          <div className="subtle settings-empty">No labels yet</div>
        )}
        {project.labels.map((l) => (
          <div key={l.id} className="settings-row">
            <span className="chip chip-sm" style={labelStyle(l.color)}>
              {l.name}
            </span>
            {l.isGlobal && <span className="settings-global">Global</span>}
            <div className="swatches settings-swatches">
              {PALETTE.map((c) => (
                <button
                  key={c}
                  className={`swatch${l.color === c ? " selected" : ""}`}
                  style={{ backgroundColor: c }}
                  onClick={() => recolorLabel(l, c)}
                  aria-label={`Recolor ${c}`}
                />
              ))}
            </div>
            <button
              className="btn btn-sm"
              aria-label={`${l.isGlobal ? "Make local" : "Make global"}: ${l.name}`}
              onClick={(e) => switchGlobal(l, e.currentTarget)}
            >
              {l.isGlobal ? "Make local" : "Make global"}
            </button>
            <button
              className="btn btn-sm"
              aria-label={`Rename: ${l.name}`}
              onClick={(e) => renameLabel(l, e.currentTarget)}
            >
              Rename
            </button>
            <button
              className="btn btn-sm btn-danger"
              aria-label={`Delete: ${l.name}`}
              onClick={(e) => deleteLabel(l, e.currentTarget)}
            >
              Delete
            </button>
          </div>
        ))}

        {/* FR4: state the target project right at the point of creation, as
            real text (WCAG 1.4.1), so a label can never be created against the
            wrong project by surprise. Reads the same `project` the create call
            uses, so it can't drift. */}
        <div className="settings-newlabel-caption subtle">
          New label for <strong>{project.name} ({project.key})</strong>
        </div>
        <div className="settings-newlabel">
          <input
            className="modal-input modal-input-inline"
            value={newLabelName}
            maxLength={LIMITS.labelName}
            placeholder="New label…"
            onChange={(e) => setNewLabelName(e.target.value)}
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
                className={`swatch${newLabelColor === c ? " selected" : ""}`}
                style={{ backgroundColor: c }}
                onClick={() => setNewLabelColor(c)}
                aria-label={`Color ${c}`}
              />
            ))}
          </div>
          <button className="btn" onClick={createLabel} disabled={!newLabelName.trim()}>
            Add label
          </button>
        </div>
      </section>

      {/* FR6: other projects can use the global labels but not change them. */}
      {project.key !== GLOBAL_LABELS_PROJECT_KEY && globalOwner && globals.length > 0 && (
        <section className="settings-section">
          <h2 className="settings-heading">Global labels</h2>
          <ul className="modal-chips settings-global-list">
            {globals.map((l) => (
              <li key={l.id} className="chip chip-sm" style={labelStyle(l.color)}>
                {l.name}
              </li>
            ))}
          </ul>
          <a className="modal-manage-labels" href={`/settings?project=${globalOwner.id}`}>
            Manage in {globalOwner.name} →
          </a>
        </section>
      )}
    </div>
  );
}
