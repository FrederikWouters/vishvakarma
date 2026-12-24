"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import dynamic from "next/dynamic";
import { BOARDS, boardHref, CANCELLED_COLUMN } from "@/lib/boards";
// The ticket modal pulls in the whole TipTap/RichText editor (~150 kB of JS).
// The board itself never needs it until a card is opened, so load it lazily:
// this keeps the editor out of the board route's first-load bundle and only
// fetches it on the first modal open. ssr:false is safe — the modal is
// interactive-only and never rendered on the server (it opens on click).
const TicketModal = dynamic(() => import("./TicketModal"), { ssr: false });
import { useDialogs } from "./Dialogs";
import { computeExcerpt } from "@/lib/html";
import { addLabels } from "@/lib/labels";
import { labelStyle } from "@/lib/labelStyle";
import { LIMITS } from "@/lib/limits";
import {
  autoScrollDir,
  computeDropBeforeId,
  groupClaudeLast,
  limitDropPosition,
  planDrop,
  planMove,
  type ReorderPlan,
} from "@/lib/dragOrder";

export type Label = {
  id: string;
  name: string;
  color: string;
};

export type Ticket = {
  id: string;
  title: string;
  excerpt: string | null;
  order: number;
  number: number;
  columnId: string;
  labels: Label[];
};

export type ColumnData = {
  id: string;
  name: string;
  order: number;
  tickets: Ticket[];
};

export type SequenceColumn = { id: string; name: string; board: string };

// An open ticket window is one step in the browser history, so Back closes it
// (VSK-54). The step holds the ticket's id under this key.
const HISTORY_KEY = "vskTicket";
const historyTicketId = (): string | null => window.history.state?.[HISTORY_KEY] ?? null;

// Tuning for the custom pointer-drag (VSK-14).
const MOVE_THRESHOLD = 7; // px before a mouse press becomes a drag
const HOLD_MS = 180; // press-and-hold to start a drag on touch
const EDGE_BAND = 48; // px from an edge that triggers auto-scroll
const SCROLL_SPEED = 14; // px per frame while auto-scrolling
const SNAP_MS = 150; // settle animation on drop

type DragState = {
  ticketId: string;
  fromColumnId: string;
  cardW: number;
  cardH: number;
  grabDx: number;
  grabDy: number;
  x: number;
  y: number;
};

// The visual body of a ticket card, shared by the in-column card and the
// full-opacity card carried under the pointer so the two look identical.
function TicketCardBody({
  ticket,
  projectKey,
}: {
  ticket: Ticket;
  projectKey: string;
}) {
  return (
    <>
      <div className="ticket-id">
        {projectKey}-{ticket.number}
      </div>
      <div className="ticket-title">{ticket.title}</div>
      {ticket.excerpt && (
        <div className="ticket-desc">{ticket.excerpt}</div>
      )}
      {ticket.labels.length > 0 && (
        <div className="ticket-labels">
          {ticket.labels.map((l) => (
            <span
              key={l.id}
              className="chip chip-sm"
              style={labelStyle(l.color)}
            >
              {l.name}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

export default function Board({
  projectId,
  projectKey,
  board,
  sequence,
  labels,
  initialLabelId,
  initialColumns,
}: {
  projectId: string;
  projectKey: string;
  board: string;
  sequence: SequenceColumn[];
  labels: Label[];
  initialLabelId: string | null;
  initialColumns: ColumnData[];
}) {
  // Tickets are kept in stored order; groupClaudeLast gives the order shown.
  const [columns, setColumns] = useState<ColumnData[]>(initialColumns);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [modalTicketId, setModalTicketId] = useState<string | null>(null);
  const dialogs = useDialogs();

  // Label filter (VSK-49). It only hides tickets when drawing; `columns` always
  // holds all of them, because every save must contain the full column.
  const [filterLabels, setFilterLabels] = useState<Label[]>(labels);
  const [filterId, setFilterId] = useState<string | null>(initialLabelId);
  const filterRef = useRef<HTMLSelectElement | null>(null);
  const filterLabel = filterLabels.find((l) => l.id === filterId);
  const isVisible = (t: { labels: { id?: string }[] }) =>
    !filterId || t.labels.some((l) => l.id === filterId);

  function changeFilter(labelId: string | null) {
    setFilterId(labelId);
    // Next.js keeps its router in step with replaceState. No request to the
    // server and no extra step in the browser history.
    window.history.replaceState(null, "", boardHref(projectId, board, labelId));
  }

  // The ticket window follows the browser history (VSK-54).
  const mayCloseRef = useRef<(() => boolean) | null>(null);
  const closing = useRef(false);

  function addTicketStep(ticketId: string) {
    // Without an address: only a step, no work for the Next.js router.
    if (historyTicketId() !== ticketId) {
      window.history.pushState({ [HISTORY_KEY]: ticketId }, "");
    }
  }
  function openTicket(ticketId: string) {
    addTicketStep(ticketId);
    setModalTicketId(ticketId);
  }
  function closeTicket() {
    if (closing.current) return;
    // Back is already done when the browser's button was used.
    if (!historyTicketId()) return setModalTicketId(null);
    closing.current = true;
    window.history.back(); // followHistory closes the window
  }
  function followHistory() {
    const id = historyTicketId();
    // A window with changes stays open, and asks. If the user keeps it, it gets
    // its step back (onKeepOpen).
    if (!id && !closing.current && mayCloseRef.current?.() === false) return;
    closing.current = false;
    if (id && !columnsRef.current.some((c) => c.tickets.some((t) => t.id === id))) {
      window.history.back(); // the ticket is no longer on this board
      return;
    }
    if (id) {
      // Forward: this step can still have the address of an earlier filter.
      const href = boardHref(projectId, board, filterId);
      if (window.location.pathname + window.location.search !== href) {
        window.history.replaceState({ [HISTORY_KEY]: id }, "", href);
      }
    }
    setModalTicketId(id);
  }
  const followHistoryRef = useRef(followHistory);
  followHistoryRef.current = followHistory;
  useEffect(() => {
    // After a reload, or Back from another page, the step can be a ticket's.
    if (historyTicketId()) followHistoryRef.current();
    const onPop = () => followHistoryRef.current();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Drag visuals (drive rendering).
  const [drag, setDrag] = useState<DragState | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  // The ticket the gap sits *before* within `overCol`; null = end of column.
  const [dropBeforeId, setDropBeforeId] = useState<string | null>(null);
  const [snapPos, setSnapPos] = useState<{ x: number; y: number } | null>(null);

  // Gesture bookkeeping (no re-render).
  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const dropTargetRef = useRef<{ col: string | null; before: string | null }>({
    col: null,
    before: null,
  });
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const rafId = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const gapRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);

  async function addTicket(columnId: string) {
    const title = await dialogs.prompt({
      title: "Add ticket",
      message: filterLabel && `The board is filtered. This ticket gets the label "${filterLabel.name}".`,
      label: "Ticket title",
      placeholder: "What needs doing?",
      confirmText: "Add",
      maxLength: LIMITS.ticketTitle,
    });
    if (!title?.trim()) return;
    // The API returns a Prisma-shaped ticket (with description, no excerpt).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let created: any = null;
    try {
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          columnId,
          title: title.trim(),
          labelIds: filterId ? [filterId] : undefined,
        }),
      });
      if (res.ok) created = await res.json();
    } catch {
      created = null;
    }
    if (!created) {
      dialogs.alert({
        title: "Couldn't add ticket",
        message: "The ticket wasn't created. Please try again.",
      });
      return;
    }
    // The create endpoint returns a Prisma Ticket (with description and labels).
    // Map to the board type: set excerpt to null (new tickets have no content),
    // drop description so it never enters board state.
    const ticket: Ticket = {
      id: created.id,
      title: created.title,
      excerpt: null,
      order: created.order,
      number: created.number,
      columnId: created.columnId,
      labels: created.labels.map(({ id, name, color }: Label) => ({ id, name, color })),
    };
    setColumns((prev) =>
      prev.map((c) => (c.id === columnId ? { ...c, tickets: [...c.tickets, ticket] } : c))
    );
    if (filterId && !isVisible(ticket)) {
      // The label was deleted or made unavailable in the meantime. Show all
      // tickets, so the new one does not seem lost.
      setFilterLabels((prev) => prev.filter((l) => l.id !== filterId));
      changeFilter(null);
      dialogs.alert({
        title: "Ticket added without a label",
        message: `The label "${filterLabel?.name}" is no longer available. The board shows all tickets again.`,
      });
    }
  }

  function updateTicket(updated: Ticket, newColumnId?: string) {
    if (newColumnId) {
      // columnId already updated on the ticket object from the API response;
      // remove it from the old column and add to the new one if visible.
      setColumns((prev) => {
        const cleared = prev.map((c) => ({
          ...c,
          tickets: c.tickets.filter((t) => t.id !== updated.id),
        }));
        const targetVisible = cleared.some((c) => c.id === newColumnId);
        if (!targetVisible) return cleared;
        return cleared.map((c) =>
          c.id === newColumnId
            ? { ...c, tickets: [...c.tickets, { ...updated, columnId: newColumnId }] }
            : c
        );
      });
    } else {
      setColumns((prev) =>
        prev.map((c) => ({
          ...c,
          tickets: c.tickets.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)),
        }))
      );
    }
  }

  async function saveOrder(columnId: string, orderedIds: string[]): Promise<boolean> {
    try {
      const res = await fetch("/api/tickets/reorder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ columnId, orderedIds }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  // Show a planned drag or Move at once, then save it: the target column first,
  // then the source column if there is one. If a write fails, roll the board
  // back so it doesn't drift from the database.
  async function applyPlan(plan: ReorderPlan<ColumnData>, snapshot: ColumnData[]): Promise<boolean> {
    flushSync(() => setColumns(plan.columns));
    for (const { columnId, orderedIds } of plan.saves) {
      if (await saveOrder(columnId, orderedIds)) continue;
      setColumns(snapshot);
      await dialogs.alert({
        title: "Couldn't move ticket",
        message: "The change wasn't saved. The board has been restored.",
      });
      return false;
    }
    return true;
  }

  // Drop the dragged ticket into `toColumnId` immediately before `beforeId`
  // (null = at the end). Reads columnsRef, because the drag handlers belong to
  // the render in which the drag started.
  function dropTicket(ticketId: string, toColumnId: string, beforeId: string | null) {
    const current = columnsRef.current;
    const plan = planDrop(current, ticketId, toColumnId, beforeId, isVisible);
    if (plan) applyPlan(plan, current);
  }

  // Non-drag reorder within a lane (⋯-menu Move up/down) — the keyboard-reachable
  // alternative to dragging required by WCAG 2.5.7.
  async function moveTicketWithin(columnId: string, ticketId: string, dir: "up" | "down") {
    const plan = planMove(columns, columnId, ticketId, dir, isVisible);
    if (!plan) return;
    // The menu closes with the move; give focus back to its button (WCAG 2.4.3).
    const focusOptions = () =>
      boardRef.current
        ?.querySelector<HTMLElement>(`[data-ticket-id="${ticketId}"] .ticket-menu-btn`)
        ?.focus();
    const done = applyPlan(plan, columns);
    focusOptions();
    if (!(await done)) focusOptions();
  }

  // Adjacent columns in the whole project sequence, or null at the ends.
  // The Cancelled column is off-flow: reachable only by explicit status change
  // (dropdown/drag), never by stepping with Back/Advance.
  const flowSequence = sequence.filter((c) => c.name !== CANCELLED_COLUMN);

  function nextColumn(columnId: string): SequenceColumn | null {
    const idx = flowSequence.findIndex((c) => c.id === columnId);
    if (idx < 0 || idx >= flowSequence.length - 1) return null;
    return flowSequence[idx + 1];
  }

  function prevColumn(columnId: string): SequenceColumn | null {
    const idx = flowSequence.findIndex((c) => c.id === columnId);
    if (idx <= 0) return null;
    return flowSequence[idx - 1];
  }

  // Move a ticket to an adjacent column (used by both Advance and Back).
  async function moveToColumn(ticket: Ticket, target: SequenceColumn) {
    const targetVisible = columns.some((c) => c.id === target.id);
    const snapshot = columns;
    setColumns((prev) => {
      const cleared = prev.map((c) =>
        c.id === ticket.columnId
          ? { ...c, tickets: c.tickets.filter((t) => t.id !== ticket.id) }
          : c
      );
      // If the target column is on this board, drop the ticket in; otherwise it
      // moves to another board and leaves this view.
      if (!targetVisible) return cleared;
      return cleared.map((c) =>
        c.id === target.id
          ? { ...c, tickets: [...c.tickets, { ...ticket, columnId: target.id }] }
          : c
      );
    });

    // Server appends to the end of the target column (no order sent).
    let ok = false;
    try {
      const res = await fetch(`/api/tickets/${ticket.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ columnId: target.id }),
      });
      ok = res.ok;
    } catch {
      ok = false;
    }
    if (!ok) {
      setColumns(snapshot);
      dialogs.alert({
        title: "Couldn't move ticket",
        message: "The change wasn't saved. The board has been restored.",
      });
    }
  }

  async function deleteTicket(ticket: Ticket) {
    const ok = await dialogs.confirm({
      title: "Delete ticket",
      message: `Delete "${ticket.title}"? This cannot be undone.`,
      confirmText: "Delete",
      danger: true,
    });
    if (!ok) return;
    const snapshot = columns;
    setColumns((prev) =>
      prev.map((c) =>
        c.id === ticket.columnId
          ? { ...c, tickets: c.tickets.filter((t) => t.id !== ticket.id) }
          : c
      )
    );
    let deleted = false;
    try {
      const res = await fetch(`/api/tickets/${ticket.id}`, { method: "DELETE" });
      deleted = res.ok;
    } catch {
      deleted = false;
    }
    if (!deleted) {
      setColumns(snapshot);
      dialogs.alert({
        title: "Couldn't delete ticket",
        message: "The ticket wasn't deleted. The board has been restored.",
      });
    }
  }

  // ---- Custom pointer-drag (VSK-14) ---------------------------------------

  // Find the projected drop target under (x, y). The carried card is
  // pointer-events:none, so elementFromPoint sees the column beneath the pointer.
  // The position follows from the cards in that column, limited to where the
  // ticket may land (VSK-46), so the gap always shows the real landing place.
  function hitTest(x: number, y: number, draggedId: string) {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const colEl = el?.closest("[data-col-id]") as HTMLElement | null;
    if (!colEl) return; // pointer outside any column → keep last target
    const colId = colEl.dataset.colId!;
    const col = columnsRef.current.find((c) => c.id === colId);
    const dragged = columnsRef.current.flatMap((c) => c.tickets).find((t) => t.id === draggedId);
    if (!col || !dragged) return;

    const cards = [...colEl.querySelectorAll<HTMLElement>("[data-ticket-id]")]
      .filter((card) => card.dataset.ticketId !== draggedId)
      .map((card) => {
        const { top, height } = card.getBoundingClientRect();
        return { id: card.dataset.ticketId!, top, height };
      });
    const before = limitDropPosition(
      groupClaudeLast(col.tickets, col.name).filter((t) => t.id !== draggedId && isVisible(t)),
      dragged,
      computeDropBeforeId(y, cards),
      col.name
    );
    dropTargetRef.current = { col: colId, before };
    setOverCol(colId);
    setDropBeforeId(before);
  }

  function stopAutoScroll() {
    if (rafId.current != null) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }
  }

  function startAutoScroll() {
    stopAutoScroll();
    const tick = () => {
      const p = lastPointer.current;
      if (p) {
        // Board horizontal scroll (many columns on a narrow viewport).
        const b = boardRef.current;
        if (b) {
          const r = b.getBoundingClientRect();
          const dir = autoScrollDir(p.x, r.left, r.right, EDGE_BAND);
          if (dir) b.scrollLeft += dir * SCROLL_SPEED;
        }
        // Vertical scroll of the page toward a long column's off-screen slots.
        const vdir = autoScrollDir(p.y, 0, window.innerHeight, EDGE_BAND);
        if (vdir) window.scrollBy(0, vdir * SCROLL_SPEED);
      }
      rafId.current = requestAnimationFrame(tick);
    };
    rafId.current = requestAnimationFrame(tick);
  }

  function endDrag() {
    stopAutoScroll();
    document.body.classList.remove("board-dragging");
    setDrag(null);
    setOverCol(null);
    setDropBeforeId(null);
    setSnapPos(null);
    lastPointer.current = null;
    dropTargetRef.current = { col: null, before: null };
  }

  function onCardPointerDown(e: React.PointerEvent<HTMLDivElement>, ticket: Ticket, colId: string) {
    // Left button only for mouse; let the ⋯ menu / Back / Advance buttons work;
    // don't start a drag while a menu is open.
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    if (openMenuId) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const cardEl = e.currentTarget;
    const rect = cardEl.getBoundingClientRect();
    const grabDx = startX - rect.left;
    const grabDy = startY - rect.top;
    const pointerId = e.pointerId;
    const isTouch = e.pointerType !== "mouse";
    let active = false;
    let holdTimer: number | null = null;

    const activate = () => {
      if (active) return;
      active = true;
      if (holdTimer != null) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      try {
        cardEl.setPointerCapture(pointerId);
      } catch {
        // Some browsers throw if the pointer already ended; safe to ignore.
      }
      document.body.classList.add("board-dragging");
      lastPointer.current = { x: startX, y: startY };
      setDrag({
        ticketId: ticket.id,
        fromColumnId: colId,
        cardW: rect.width,
        cardH: rect.height,
        grabDx,
        grabDy,
        x: startX,
        y: startY,
      });
      dropTargetRef.current = { col: colId, before: ticket.id };
      setOverCol(colId);
      setDropBeforeId(ticket.id);
      hitTest(startX, startY, ticket.id);
      startAutoScroll();
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!active) {
        if (isTouch) {
          // Movement before the hold fires = the user is scrolling, not
          // dragging → abandon the pending drag and let the browser scroll.
          if (dist > MOVE_THRESHOLD) cleanup();
          return;
        }
        if (dist > MOVE_THRESHOLD) activate();
        else return;
      }
      ev.preventDefault(); // active drag: suppress scroll / text selection
      lastPointer.current = { x: ev.clientX, y: ev.clientY };
      setDrag((d) => (d ? { ...d, x: ev.clientX, y: ev.clientY } : d));
      hitTest(ev.clientX, ev.clientY, ticket.id);
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cleanup();
      if (!active) return; // never activated → a plain tap; let onClick open modal
      ev.preventDefault();
      suppressClick.current = true; // swallow the click that follows the drop
      // Self-heal: on touch a drop may emit no click, which would otherwise
      // leave the flag set and swallow the next genuine tap.
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 350);
      finishDrop(ticket.id);
    };

    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cleanup();
      if (active) endDrag(); // OS reclaimed the gesture → no persist, restore
    };

    const cleanup = () => {
      if (holdTimer != null) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    if (isTouch) holdTimer = window.setTimeout(activate, HOLD_MS);
  }

  // Animate the carried card into the opened gap, then commit the reorder.
  function finishDrop(ticketId: string) {
    const { col, before } = dropTargetRef.current;
    const target = col ?? drag?.fromColumnId ?? null;
    const gap = gapRef.current;
    const commit = () => {
      if (target) dropTicket(ticketId, target, before);
      endDrag();
    };
    if (gap) {
      const r = gap.getBoundingClientRect();
      setSnapPos({ x: r.left, y: r.top }); // CSS transitions the carried card here
      window.setTimeout(commit, SNAP_MS);
    } else {
      commit();
    }
  }

  // Clean up any in-flight rAF if the component unmounts mid-drag.
  useEffect(() => () => stopAutoScroll(), []);

  // -------------------------------------------------------------------------

  const draggedTicket = drag
    ? columns.flatMap((c) => c.tickets).find((t) => t.id === drag.ticketId) ?? null
    : null;

  const allTickets = columns.flatMap((c) => c.tickets);
  const visibleCount = allTickets.filter(isVisible).length;

  return (
    <>
      <div className="board-toolbar">
        <nav className="board-tabs">
          {BOARDS.map((b) => (
            <a
              key={b.slug}
              href={boardHref(projectId, b.slug, filterId)}
              aria-current={b.slug === board ? "page" : undefined}
              className={`board-tab${b.slug === board ? " active" : ""}`}
            >
              {b.label}
            </a>
          ))}
        </nav>
        <label className="board-filter">
          <span>Label</span>
          {/* autoComplete off: Firefox can otherwise restore an old choice on
              reload that no longer matches the address. */}
          <select
            ref={filterRef}
            autoComplete="off"
            value={filterId ?? ""}
            onChange={(e) => changeFilter(e.target.value || null)}
          >
            <option value="">All labels</option>
            {filterLabels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div role="status" className="visually-hidden">
        {filterId
          ? `${visibleCount} of ${allTickets.length} tickets shown`
          : `All ${allTickets.length} tickets shown`}
      </div>
      {filterLabel && visibleCount === 0 && (
        <div className="board-filter-empty">
          <span>{`No tickets on this board have the label "${filterLabel.name}".`}</span>
          <button
            className="btn btn-sm"
            onClick={() => {
              changeFilter(null);
              filterRef.current?.focus();
            }}
          >
            Show all
          </button>
        </div>
      )}

      <div className="board" ref={boardRef}>
        {columns.map((col) => (
          <div
            key={col.id}
            data-col-id={col.id}
            className={`column${overCol === col.id ? " drag-over" : ""}`}
          >
            <div className="column-title">
              <span>{col.name}</span>
              <span className="column-count">
                {filterId
                  ? `${col.tickets.filter(isVisible).length} of ${col.tickets.length}`
                  : col.tickets.length}
              </span>
            </div>

            {groupClaudeLast(col.tickets, col.name).filter(isVisible).map((t) => {
              const isDragged = drag?.ticketId === t.id;
              const showGap = !!drag && overCol === col.id && dropBeforeId === t.id;
              return (
                <div key={`slot-${t.id}`}>
                  {showGap && (
                    <div
                      ref={gapRef}
                      className="ticket-gap"
                      style={{ height: drag!.cardH }}
                      aria-hidden
                    />
                  )}
                  {/* The dragged card is lifted onto the pointer (rendered once
                      at the board root), so it is not drawn in-flow here — its
                      slot collapses and the gap shows where it will land. */}
                  {!isDragged && (
                    <div
                      data-ticket-id={t.id}
                      className="ticket"
                      draggable={false}
                      onPointerDown={(e) => onCardPointerDown(e, t, col.id)}
                      onClick={(e) => {
                        // A drag just ended → swallow the synthetic click so the
                        // drop doesn't open the modal (FR7).
                        if (suppressClick.current) {
                          suppressClick.current = false;
                          return;
                        }
                        // Don't open the modal when clicking a button (⋯ menu,
                        // Back/Advance) or while the options menu is open.
                        if ((e.target as HTMLElement).closest("button")) return;
                        if (openMenuId) return;
                        openTicket(t.id);
                      }}
                    >
                      {(() => {
                        const prev = prevColumn(t.columnId);
                        const next = nextColumn(t.columnId);
                        const open = openMenuId === t.id;
                        const canUp = open && !!planMove(columns, col.id, t.id, "up", isVisible);
                        const canDown = open && !!planMove(columns, col.id, t.id, "down", isVisible);
                        return (
                          <>
                            <button
                              className="ticket-menu-btn"
                              title="Options"
                              aria-label="Ticket options"
                              aria-expanded={open}
                              onClick={() => setOpenMenuId(open ? null : t.id)}
                            >
                              ⋯
                            </button>
                            {open && (
                              <>
                                <div
                                  className="dropdown-backdrop"
                                  onClick={() => setOpenMenuId(null)}
                                />
                                <div className="ticket-menu">
                                  <button
                                    className="ticket-menu-item"
                                    disabled={!canUp}
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      moveTicketWithin(col.id, t.id, "up");
                                    }}
                                  >
                                    ↑ Move up
                                  </button>
                                  <button
                                    className="ticket-menu-item"
                                    disabled={!canDown}
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      moveTicketWithin(col.id, t.id, "down");
                                    }}
                                  >
                                    ↓ Move down
                                  </button>
                                  <button
                                    className="ticket-menu-item"
                                    disabled={!prev}
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      if (prev) moveToColumn(t, prev);
                                    }}
                                  >
                                    ← Back{prev ? ` to ${prev.name}` : ""}
                                  </button>
                                  <button
                                    className="ticket-menu-item"
                                    disabled={!next}
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      if (next) moveToColumn(t, next);
                                    }}
                                  >
                                    Advance{next ? ` to ${next.name}` : ""} →
                                  </button>
                                  <button
                                    className="ticket-menu-item danger"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      deleteTicket(t);
                                    }}
                                  >
                                    Delete
                                  </button>
                                </div>
                              </>
                            )}
                          </>
                        );
                      })()}
                      <TicketCardBody ticket={t} projectKey={projectKey} />
                      {(() => {
                        const prev = prevColumn(t.columnId);
                        const next = nextColumn(t.columnId);
                        if (!prev && !next) return null;
                        return (
                          <div className="ticket-actions">
                            {prev && (
                              <button
                                className="move-btn back-btn"
                                title={`Back to ${prev.name}`}
                                onClick={() => moveToColumn(t, prev)}
                              >
                                ← Back
                              </button>
                            )}
                            {next && (
                              <button
                                className="move-btn advance-btn"
                                title={`Advance to ${next.name}`}
                                onClick={() => moveToColumn(t, next)}
                              >
                                Advance →
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}
            {!!drag && overCol === col.id && dropBeforeId === null && (
              <div
                ref={gapRef}
                className="ticket-gap"
                style={{ height: drag.cardH }}
                aria-hidden
              />
            )}

            <button className="add-ticket" onClick={() => addTicket(col.id)}>
              + Add ticket
            </button>
          </div>
        ))}
      </div>

      {/* The card carried under the pointer: full opacity, lifted, and
          pointer-events:none so hit-testing sees the board beneath it (FR1). */}
      {drag && draggedTicket && (
        <div
          className={`ticket ticket-carried${snapPos ? " snapping" : ""}`}
          style={{
            width: drag.cardW,
            transform: `translate(${(snapPos ? snapPos.x : drag.x - drag.grabDx)}px, ${
              snapPos ? snapPos.y : drag.y - drag.grabDy
            }px)`,
          }}
          aria-hidden
        >
          <TicketCardBody ticket={draggedTicket} projectKey={projectKey} />
        </div>
      )}

      {modalTicketId && (() => {
        const t = columns.flatMap((c) => c.tickets).find((x) => x.id === modalTicketId);
        if (!t) return null;
        return (
          <TicketModal
            ticket={t}
            projectId={projectId}
            projectKey={projectKey}
            sequence={sequence}
            mayCloseRef={mayCloseRef}
            onClose={closeTicket}
            onKeepOpen={() => addTicketStep(t.id)}
            onSaved={(updated, newColumnId) => {
              // Compute excerpt from description returned by the modal, then
              // discard description so it never enters board state.
              const boardTicket: Ticket = {
                id: updated.id,
                title: updated.title,
                excerpt: computeExcerpt(updated.description),
                order: updated.order ?? t.order,
                number: updated.number ?? t.number,
                columnId: updated.columnId ?? t.columnId,
                labels: updated.labels ?? t.labels,
              };
              updateTicket(boardTicket, newColumnId);
              setFilterLabels((prev) => addLabels(prev, boardTicket.labels));
            }}
          />
        );
      })()}
    </>
  );
}
