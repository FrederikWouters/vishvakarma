import { CLAUDE_LABEL, CLOSED_COLUMN } from "./boards";
import { sameLabelName } from "./labels";

// Pure geometry / ordering helpers for the board's custom pointer-drag (VSK-14).
//
// The drag interaction itself (pointer capture, hit-testing, requestAnimationFrame
// auto-scroll, FLIP-ish snap) lives in components/Board.tsx and can only be
// exercised in a real browser. These functions hold the *decisions* that drive
// it, extracted so they are unit-testable. Keep them free of DOM references.
//
// Two orders exist per column (VSK-46): the STORED order, which the board keeps
// in its state, and the order SHOWN, which is groupClaudeLast of it. Positions
// are always "before ticket X" or null = at the end, so they need no translation
// between the two.
//
// A label filter can hide tickets (VSK-49). Positions are then chosen among the
// visible tickets, but plans always start from the full column: the reorder
// endpoint moves tickets that are missing from a save to the end.

type OrderedTicket = { id: string; columnId: string; labels: { id?: string; name: string }[] };
type OrderedColumn = { id: string; name: string; tickets: OrderedTicket[] };

/** What a drag or Move changes: the new board state and the lists to save. */
export type ReorderPlan<C> = {
  columns: C[];
  saves: { columnId: string; orderedIds: string[] }[];
};

/**
 * Which ticket id the dragged card should be inserted BEFORE within a column,
 * given the pointer's Y and the column's other cards from top to bottom.
 * `null` = append at the end.
 *
 * Midpoint rule: the first card whose vertical midpoint is not above the
 * pointer. It looks only at the cards, not at what is under the pointer, so the
 * opened gap or the space between two cards keeps the position stable.
 */
export function computeDropBeforeId(
  pointerY: number,
  cards: { id: string; top: number; height: number }[]
): string | null {
  return cards.find((c) => pointerY <= c.top + c.height / 2)?.id ?? null;
}

type IsVisible = (ticket: OrderedTicket) => boolean;
const everything: IsVisible = () => true;

// The tickets always come from the same board, so the column type stays the same.
const withTickets = <C extends OrderedColumn>(column: C, tickets: OrderedTicket[]): C => ({
  ...column,
  tickets,
});

const isClaude = (t: { labels: { name: string }[] }) =>
  t.labels.some((l) => sameLabelName(l.name, CLAUDE_LABEL));

/**
 * Limit a drop position to the ticket's own group (VSK-46). A position in the
 * other group becomes the border between the two. `shown` is the column as
 * shown, without the moved ticket.
 */
export function limitDropPosition(
  shown: { id: string; labels: { name: string }[] }[],
  moved: { labels: { name: string }[] },
  beforeId: string | null,
  columnName: string
): string | null {
  const before = shown.find((t) => t.id === beforeId);
  const inOwnGroup = before ? isClaude(before) === isClaude(moved) : isClaude(moved);
  if (columnName === CLOSED_COLUMN || inOwnGroup) return before?.id ?? null;
  return shown.find(isClaude)?.id ?? null;
}

/**
 * Drop a ticket into a column before `beforeId`. The target column takes the
 * order shown; a different source column keeps its stored order. Returns null
 * when nothing changes, e.g. when the ticket stays where it is shown among the
 * visible tickets.
 */
export function planDrop<C extends OrderedColumn>(
  columns: C[],
  ticketId: string,
  toColumnId: string,
  beforeId: string | null,
  isVisible: IsVisible = everything
): ReorderPlan<C> | null {
  const from = columns.find((c) => c.tickets.some((t) => t.id === ticketId));
  const to = columns.find((c) => c.id === toColumnId);
  const moved = from?.tickets.find((t) => t.id === ticketId);
  if (!from || !to || !moved) return null;

  const shown = groupClaudeLast(to.tickets, to.name);
  const others = shown.filter((t) => t.id !== ticketId);
  // First the place of the gap, among the visible tickets; then the real one.
  const gap = limitDropPosition(others.filter(isVisible), moved, beforeId, to.name);
  if (from === to) {
    const after = shown.slice(shown.findIndex((t) => t.id === ticketId) + 1);
    const next = after.find(isVisible)?.id ?? null;
    if (beforeId === ticketId || gap === next) return null;
  }
  const target = limitDropPosition(others, moved, gap, to.name);

  const at = target ? others.findIndex((t) => t.id === target) : others.length;
  others.splice(at, 0, { ...moved, columnId: to.id });
  const saves = [{ columnId: to.id, orderedIds: others.map((t) => t.id) }];
  const rest = from.tickets.filter((t) => t.id !== ticketId);
  if (from !== to) saves.push({ columnId: from.id, orderedIds: rest.map((t) => t.id) });
  return {
    columns: columns.map((c) =>
      c === to ? withTickets(c, others) : c === from ? withTickets(c, rest) : c
    ),
    saves,
  };
}

/**
 * Move a ticket directly past the nearest visible one above or below it, and so
 * also past the hidden tickets in between. Returns null at an end of the column
 * or at the border between the groups. Powers the ⋯-menu "Move up"/"Move down"
 * items — the non-drag, keyboard-reachable reorder path required by WCAG 2.5.7
 * (Dragging Movements).
 */
export function planMove<C extends OrderedColumn>(
  columns: C[],
  columnId: string,
  ticketId: string,
  dir: "up" | "down",
  isVisible: IsVisible = everything
): ReorderPlan<C> | null {
  const column = columns.find((c) => c.id === columnId);
  if (!column) return null;
  const shown = groupClaudeLast(column.tickets, column.name);
  const idx = shown.findIndex((t) => t.id === ticketId);
  if (idx < 0) return null;
  const [moved] = shown.splice(idx, 1);
  const other =
    dir === "up"
      ? shown.slice(0, idx).findLastIndex(isVisible)
      : shown.findIndex((t, i) => i >= idx && isVisible(t));
  if (other < 0) return null;
  if (column.name !== CLOSED_COLUMN && isClaude(moved) !== isClaude(shown[other])) return null;
  shown.splice(dir === "up" ? other : other + 1, 0, moved);
  return {
    columns: columns.map((c) => (c === column ? withTickets(c, shown) : c)),
    saves: [{ columnId, orderedIds: shown.map((t) => t.id) }],
  };
}

/**
 * Edge-proximity auto-scroll direction along one axis: -1 (scroll toward the
 * start / up / left), 1 (toward the end / down / right), or 0 (no scroll).
 * `band` is the px distance from an edge inside which scrolling triggers.
 * A pointer drag does not auto-scroll like native DnD, so the board needs this
 * to reach an off-screen slot (esp. on mobile).
 */
export function autoScrollDir(
  pointer: number,
  start: number,
  end: number,
  band: number
): -1 | 0 | 1 {
  if (pointer - start < band) return -1;
  if (end - pointer < band) return 1;
  return 0;
}

/**
 * The order in which a column shows its tickets: those labelled Claude below all
 * others, each group in the order received; Closed keeps the order received
 * (VSK-46). Returns a NEW array. A display rule only — `Ticket.order` stays the
 * manual order — shared by the board and `scripts/board.ts list`.
 */
export function groupClaudeLast<T extends { labels: { name: string }[] }>(
  tickets: T[],
  columnName: string
): T[] {
  if (columnName === CLOSED_COLUMN) return tickets.slice();
  return [...tickets.filter((t) => !isClaude(t)), ...tickets.filter(isClaude)];
}
