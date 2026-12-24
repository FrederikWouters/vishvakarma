import type { Prisma } from "@prisma/client";

// Single source of truth for the three boards and their columns.

export const BOARDS = [
  { slug: "analysis", label: "Analysis" },
  { slug: "development", label: "Development" },
  { slug: "acceptance", label: "Acceptance" },
] as const;

export type BoardSlug = (typeof BOARDS)[number]["slug"];

export const BOARD_SLUGS: BoardSlug[] = BOARDS.map((b) => b.slug);

export function isBoardSlug(value: string): value is BoardSlug {
  return BOARD_SLUGS.includes(value as BoardSlug);
}

export function boardLabel(slug: string): string {
  return BOARDS.find((b) => b.slug === slug)?.label ?? slug;
}

/** Address of a board, optionally filtered by a label (VSK-49) and, for phones,
 *  with the column that is shown (VSK-52). */
export function boardHref(
  projectId: string,
  board: string,
  labelId?: string | null,
  columnId?: string | null
): string {
  const query = new URLSearchParams();
  if (labelId) query.set("label", labelId);
  if (columnId) query.set("column", columnId);
  const search = query.toString();
  return `/projects/${projectId}/board/${board}${search && `?${search}`}`;
}

// Default column set for a new project, in order. Each column belongs to one board.
export const DEFAULT_COLUMNS: { name: string; board: BoardSlug }[] = [
  { name: "Open", board: "analysis" },
  { name: "Analysing", board: "analysis" },
  { name: "Analysed", board: "analysis" },
  { name: "To Develop", board: "development" },
  { name: "Developing", board: "development" },
  { name: "Developed", board: "development" },
  { name: "To Test", board: "development" },
  { name: "Tested", board: "development" },
  { name: "To Accept", board: "acceptance" },
  { name: "Accepted", board: "acceptance" },
  { name: "Closed", board: "acceptance" },
  { name: "Cancelled", board: "acceptance" },
];

export const CANCELLED_COLUMN = "Cancelled";

// Global labels are available in every project and belong to this one (VSK-48).
export const GLOBAL_LABELS_PROJECT_KEY = "VSK";

// Tickets with this label are shown below all others in every column except
// Closed, whose order shows what was finished when (VSK-46). Both are matched by
// name, like CANCELLED_COLUMN.
export const CLAUDE_LABEL = "Claude";
export const CLOSED_COLUMN = "Closed";

// Stored order of the tickets in a column. Older data can hold equal positions;
// the ticket number then decides, so every reader sees the same order.
export const TICKET_ORDER_BY: Prisma.TicketOrderByWithRelationInput[] = [
  { order: "asc" },
  { number: "asc" },
];
