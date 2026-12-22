import type { Prisma } from "@prisma/client";

// Label rules shared by the API routes and scripts/board.ts (VSK-48). Do not
// import lib/db here: board.ts must load .env before a Prisma client exists.

/** The labels a project can use: its own plus all global ones. */
export function availableLabelsWhere(projectId: string): Prisma.LabelWhereInput {
  return { OR: [{ projectId }, { isGlobal: true }] };
}

/** Label names clash with a global label regardless of upper/lower case. */
export function sameLabelName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * The label to filter a board by, from `?label=` in its address (VSK-49).
 * `null` = all labels: also for a label that was deleted or that the project
 * can't use, and for a repeated parameter.
 */
export function resolveLabelId(
  labels: { id: string }[],
  requested: string | string[] | undefined
): string | null {
  return labels.find((l) => l.id === requested)?.id ?? null;
}

/** Add labels the list does not have yet, sorted by name. */
export function addLabels<T extends { id: string; name: string }>(list: T[], extra: T[]): T[] {
  const missing = extra.filter((l) => !list.some((x) => x.id === l.id));
  if (missing.length === 0) return list;
  return [...list, ...missing].sort((a, b) => a.name.localeCompare(b.name, "en"));
}
