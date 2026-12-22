import { GLOBAL_LABELS_PROJECT_KEY } from "@/lib/boards";

// Label bookkeeping for the Settings screen (VSK-48), kept free of React so the
// rules are unit-testable. Each project holds the labels it owns; global labels
// are owned by the Vishvakarma project.

export type SettingsLabel = { id: string; name: string; color: string; isGlobal: boolean };
type WithLabels = { id: string; key: string; labels: SettingsLabel[] };

/**
 * Put a label returned by the API under the project that now owns it, and
 * remove it everywhere else. Returns a new list.
 */
export function placeLabel<P extends WithLabels>(
  projects: P[],
  label: SettingsLabel & { projectId: string }
): P[] {
  const { id, name, color, isGlobal, projectId } = label;
  return projects.map((p) => {
    const others = p.labels.filter((l) => l.id !== id);
    if (p.id !== projectId) return { ...p, labels: others };
    const labels = [...others, { id, name, color, isGlobal }].sort((a, b) =>
      a.name.localeCompare(b.name, "en")
    );
    return { ...p, labels };
  });
}

/** The project that owns the global labels, and those labels. */
export function globalLabels<P extends WithLabels>(
  projects: P[]
): { owner: P | undefined; labels: SettingsLabel[] } {
  const owner = projects.find((p) => p.key === GLOBAL_LABELS_PROJECT_KEY);
  return { owner, labels: owner?.labels.filter((l) => l.isGlobal) ?? [] };
}

/** Confirmation text for deleting a global label, with its use per project. */
export function deleteGlobalMessage(
  name: string,
  usage: { projectKey: string; projectName: string; ticketCount: number }[]
): string {
  if (usage.length === 0) return `Delete "${name}"? No tickets use it.`;
  const parts = usage.map(
    (u) =>
      `${u.ticketCount} ticket${u.ticketCount === 1 ? "" : "s"} in ${u.projectName} (${u.projectKey})`
  );
  const last = parts.pop();
  const list = parts.length > 0 ? `${parts.join(", ")} and ${last}` : last;
  return `Delete "${name}"? It will be removed from ${list}.`;
}
