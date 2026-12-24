"use client";

import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import type { Ticket, Label, SequenceColumn } from "./Board";
import { RichTextEditor, sanitizeHtml, stripHtml } from "./RichText";
import { useDialogs } from "./Dialogs";
import { BOARDS } from "@/lib/boards";
import { labelStyle } from "@/lib/labelStyle";
import { LIMITS } from "@/lib/limits";
import { usePhone } from "@/lib/phone";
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

// The title on a phone: as high as its text, so all of it can be read.
function TitleArea({
  areaRef,
  ...props
}: { areaRef: RefObject<HTMLTextAreaElement | null> } & ComponentProps<"textarea">) {
  useLayoutEffect(() => {
    function fit() {
      const area = areaRef.current!;
      area.style.height = "auto";
      area.style.height = `${area.scrollHeight + 2}px`; // 2: its borders
    }
    fit();
    window.addEventListener("resize", fit); // the phone is turned
    return () => window.removeEventListener("resize", fit);
  }, [areaRef, props.value]);
  return <textarea ref={areaRef} rows={1} {...props} />;
}

export default function TicketModal({
  ticket,
  projectId,
  projectKey,
  sequence,
  mayCloseRef,
  onClose,
  onKeepOpen,
  onSaved,
}: {
  ticket: Ticket;
  projectId: string;
  projectKey: string;
  sequence: SequenceColumn[];
  /** For the browser's Back: true when the window can close. Otherwise the
   *  window stays, and asks what to do if there are unsaved changes. */
  mayCloseRef: RefObject<(() => boolean) | null>;
  onClose: () => void;
  /** The window stays open after a question or a failed save. */
  onKeepOpen: () => void;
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
  const [descChanged, setDescChanged] = useState(false);
  const [selectedColumnId, setSelectedColumnId] = useState(ticket.columnId);
  const [labels, setLabels] = useState<Label[]>(ticket.labels);
  const [allLabels, setAllLabels] = useState<Label[]>([]);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(PALETTE[0]);
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const dialogs = useDialogs();

  // On a phone the window opens for reading, and Edit makes the title and the
  // description fields (VSK-52). A wide screen shows them as fields right away.
  const phone = usePhone();
  const [editing, setEditing] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  const titleAreaRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const descRef = useRef<HTMLDivElement>(null);
  const titleCaret = useRef<[number, number] | null>(null);
  const readAt = useRef<{ el: Element; top: number } | null>(null);
  // Folding a phone can switch the layout while the user is typing.
  const [layout, setLayout] = useState(phone);
  if (layout !== phone) {
    setLayout(phone);
    // The page still has the old layout here.
    const active = document.activeElement;
    const field = phone ? titleRef.current : titleAreaRef.current;
    const inTitle = !!field && field === active;
    if (inTitle) titleCaret.current = [field.selectionStart ?? 0, field.selectionEnd ?? 0];
    // Save also adds a typed label name, so that must stay in view.
    if (phone && newName.trim()) setLabelsOpen(true);
    if (phone && (inTitle || descRef.current?.contains(active))) setEditing(true);
  }
  useLayoutEffect(() => {
    // The title is another element in each layout: put the cursor back.
    const field = phone ? titleAreaRef.current : titleRef.current;
    if (!titleCaret.current || !field) return;
    const [start, end] = titleCaret.current;
    titleCaret.current = null;
    field.focus({ preventScroll: true });
    field.setSelectionRange(start, end);
  }, [phone, editing]);

  function startEditing() {
    // The first paragraph in view.
    const top = bodyRef.current!.getBoundingClientRect().top;
    const el =
      [...descRef.current!.querySelectorAll(".rte-editor > *")].find(
        (e) => e.getBoundingClientRect().bottom > top
      ) ?? descRef.current!;
    readAt.current = { el, top: el.getBoundingClientRect().top };
    setEditing(true);
  }
  useLayoutEffect(() => {
    // Same place in the text as before, although the fields need more room. No
    // field gets the focus: the user taps where the typing should start.
    // Once the toolbar is there: it moves the text down.
    if (!toolbarSlot || readAt.current === null) return;
    const shift = readAt.current.el.getBoundingClientRect().top - readAt.current.top;
    readAt.current = null;
    if (bodyRef.current!.scrollTop > 0) bodyRef.current!.scrollTop += shift;
    modalRef.current?.focus({ preventScroll: true });
  }, [toolbarSlot]);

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

  const hasLabel = (id: string) => labels.some((l) => l.id === id);

  // Unsaved changes (VSK-54).
  const changed =
    title !== ticket.title ||
    descChanged ||
    selectedColumnId !== ticket.columnId ||
    newName.trim() !== "" ||
    labels.length !== ticket.labels.length ||
    !ticket.labels.every((l) => hasLabel(l.id));
  const asking = useRef(false);
  const leaving = useRef(false);
  const pressedOutside = useRef(false);

  // Runs `leave` at once, or after the user agrees to lose the changes. While a
  // save is running the window stays; it closes by itself when that succeeds.
  async function leaveOrAsk(leave: () => void) {
    if (saving || asking.current) return;
    if (!changed) return leave();
    asking.current = true;
    const focused = document.activeElement;
    const discard = await dialogs.confirm({
      title: "Discard changes?",
      message: "Your changes to this ticket are not saved.",
      confirmText: "Discard",
      cancelText: "Keep editing",
      danger: true,
      cancelFirst: true,
    });
    asking.current = false;
    if (discard) return leave();
    onKeepOpen();
    // The field can be gone, if a phone was folded during the question.
    (focused instanceof HTMLElement && focused !== document.body && focused.isConnected
      ? focused
      : (titleRef.current ?? modalRef.current)
    )?.focus();
  }
  const requestClose = () => leaveOrAsk(onClose);

  function openSettings(e: ReactMouseEvent<HTMLAnchorElement>) {
    // Only when it replaces this page; a new tab leaves the window as it is.
    if (!changed || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const { href } = e.currentTarget;
    leaveOrAsk(() => {
      leaving.current = true;
      window.location.assign(href);
    });
  }

  // The listeners below live as long as the window and call the latest version.
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  useEffect(() => {
    mayCloseRef.current = () => {
      if (!saving && !changed) return true;
      requestCloseRef.current();
      return false;
    };
    return () => {
      mayCloseRef.current = null;
    };
  }, [mayCloseRef, saving, changed]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.repeat) requestCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    // On a phone no field: that would open the keyboard.
    (titleRef.current ?? modalRef.current)?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Reload, closing the tab and other links: the browser asks.
  useEffect(() => {
    if (!changed) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!leaving.current) e.preventDefault();
    };
    // "Back" can restore this page with the changes still in it.
    const onShow = () => {
      leaving.current = false;
    };
    window.addEventListener("beforeunload", onLeave);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("beforeunload", onLeave);
      window.removeEventListener("pageshow", onShow);
    };
  }, [changed]);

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

  async function saveFailed() {
    // The window stays open so the user's edits aren't lost (VSK-21).
    await dialogs.alert({
      title: "Couldn't save ticket",
      message: "Your changes weren't saved. Please try again.",
    });
    flushSync(() => setSaving(false)); // the window accepts focus again
    saveRef.current?.focus();
    onKeepOpen();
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
        if (!created) return saveFailed();
        if (!finalLabels.some((l) => l.id === created.id)) {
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
      if (!res.ok) return saveFailed();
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
      // `saving` stays on, so nothing can be saved again until the window is gone.
      onClose();
    } catch {
      // Network error / fetch threw — don't leave the button stuck on "Saving…".
      return saveFailed();
    }
  }

  const unusedLabels = allLabels.filter((l) => !hasLabel(l.id));

  const titleField = {
    className: "modal-input",
    value: title,
    maxLength: LIMITS.ticketTitle,
    "aria-label": "Title",
    onChange: (e: { target: { value: string } }) => setTitle(e.target.value.replace(/\n/g, " ")),
  };

  const descriptionPart = descLoading ? (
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
    <RichTextEditor
      initialValue={description}
      editable={!phone || editing}
      toolbarSlot={phone ? toolbarSlot : null}
      onChange={(html, isChanged) => {
        setDescription(html);
        setDescChanged(isChanged);
      }}
    />
  );

  const labelsPart = (
    <>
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
      <a
        className="modal-manage-labels"
        href={`/settings?project=${projectId}`}
        onClick={openSettings}
      >
        Manage labels in Settings →
      </a>
    </>
  );

  const ticketKey = (
    <span className="modal-key">
      {projectKey}-{ticket.number}
    </span>
  );
  const closeButton = (
    <button className="modal-close" onClick={requestClose} aria-label="Close">
      ×
    </button>
  );
  const saveButton = (
    <button
      ref={saveRef}
      className="btn btn-primary"
      onClick={save}
      // Holding Enter must not save again after each failed save (VSK-55).
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.repeat) e.preventDefault();
      }}
      // A phone has no Cancel; a grey Save shows that nothing has changed.
      disabled={saving || (phone && !changed)}
    >
      {saving ? "Saving…" : "Save"}
    </button>
  );

  return (
    <div
      className="modal-backdrop ticket-backdrop"
      // Selecting text and letting go out here also gives a click. Only a click
      // that started here closes the window.
      onMouseDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressedOutside.current) requestClose();
      }}
    >
      <div
        ref={modalRef}
        className={`modal ticket-window${phone && !editing ? " reading" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={`Ticket ${projectKey}-${ticket.number}`}
        tabIndex={phone ? -1 : undefined}
        // No typing or closing while a save is running.
        inert={saving}
        onKeyDown={(e) => trapTab(e, modalRef.current)}
      >
        {phone ? (
          <div className="modal-head">
            {closeButton}
            {ticketKey}
            {!editing && (
              <button className="btn" onClick={startEditing}>
                Edit
              </button>
            )}
            {saveButton}
            {editing && <div className="toolbar-slot" ref={setToolbarSlot} />}
          </div>
        ) : (
          <div className="modal-head">
            {ticketKey}
            <StatusDropdown
              sequence={sequence}
              value={selectedColumnId}
              onChange={setSelectedColumnId}
            />
            {closeButton}
          </div>
        )}

        {/* On a wide screen this element does nothing (display: contents). The
            description stays the same element in both layouts, with its key, so
            the editor survives a switch. */}
        <div className="modal-body" ref={bodyRef}>
          {!phone ? (
            <Fragment key="title">
              <label className="modal-label">Title</label>
              <input ref={titleRef} {...titleField} />
            </Fragment>
          ) : editing ? (
            <TitleArea key="title-area" areaRef={titleAreaRef} {...titleField} />
          ) : (
            <h2 key="title-text" className="ticket-heading">
              {title}
            </h2>
          )}

          {phone && (
            <div key="meta" className="ticket-meta">
              <label>
                Status
                <select
                  autoComplete="off"
                  value={selectedColumnId}
                  onChange={(e) => setSelectedColumnId(e.target.value)}
                >
                  {BOARDS.map((b) => (
                    <optgroup key={b.slug} label={b.label}>
                      {sequence
                        .filter((c) => c.board === b.slug)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <button
                className="btn"
                aria-expanded={labelsOpen}
                onClick={() => setLabelsOpen((open) => !open || newName.trim() !== "")}
              >
                Labels <span aria-hidden>{labelsOpen ? "▴" : "▾"}</span>
              </button>
              {!labelsOpen &&
                labels.map((l) => (
                  <span key={l.id} className="chip" style={labelStyle(l.color)}>
                    {l.name}
                  </span>
                ))}
              {labelsOpen && <div className="ticket-labels-edit">{labelsPart}</div>}
            </div>
          )}

          {!phone && (
            <label key="description-label" className="modal-label">
              Description
            </label>
          )}
          <div key="description" ref={descRef}>
            {descriptionPart}
            {phone && !editing && descLoaded && !stripHtml(description) && (
              <p className="subtle">No description.</p>
            )}
          </div>

          {!phone && (
            <Fragment key="rest">
              <label className="modal-label">Labels</label>
              {labelsPart}
              <div className="modal-actions">
                <button className="btn" onClick={requestClose}>
                  Cancel
                </button>
                {saveButton}
              </div>
            </Fragment>
          )}
        </div>
      </div>
    </div>
  );
}
