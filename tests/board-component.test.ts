// @vitest-environment jsdom
//
// VSK-46: the real board component with a fake server. Dragging needs a real
// browser; its rules are tested in dragOrder.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import Board, { type ColumnData } from "@/components/Board";
import { DialogProvider } from "@/components/Dialogs";

const claude = { id: "l1", name: "claude", color: "#111111" };
// Stored order X, a, b, c with X labelled Claude.
const columns = (name: string): ColumnData[] => [
  {
    id: "col",
    name,
    order: 0,
    tickets: ["X", "a", "b", "c"].map((id, i) => ({
      id,
      title: id,
      excerpt: null,
      order: i,
      number: i + 1,
      columnId: "col",
      labels: id === "X" ? [claude] : [],
    })),
  },
];

let root: Root;
let host: HTMLElement;
const fetchMock = vi.fn();

async function render(name = "Open") {
  await act(async () =>
    root.render(
      createElement(
        DialogProvider,
        null,
        createElement(Board, {
          projectId: "p",
          projectKey: "VSK",
          board: "analysis",
          sequence: [{ id: "col", name, board: "analysis" }],
          initialColumns: columns(name),
        })
      )
    )
  );
}
const shown = () => [...host.querySelectorAll(".ticket-title")].map((e) => e.textContent).join("");
const options = (id: string) =>
  host.querySelector<HTMLButtonElement>(`[data-ticket-id="${id}"] .ticket-menu-btn`)!;
const item = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>(".ticket-menu-item")].find((b) =>
    b.textContent!.includes(text)
  )!;
const click = (el: HTMLElement) => act(async () => el.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockResolvedValue({ ok: true });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Board — Claude tickets last (VSK-46)", () => {
  it("shows the Claude group last, and stored order in Closed", async () => {
    await render();
    expect(shown()).toBe("abcX");
    await act(async () => root.unmount());
    root = createRoot(host);
    await render("Closed");
    expect(shown()).toBe("Xabc");
  });

  it("Move down saves the full column as shown and keeps focus on the ticket", async () => {
    await render();
    await click(options("a"));
    await click(item("Move down"));
    expect(shown()).toBe("bacX");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/tickets/reorder");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      columnId: "col",
      orderedIds: ["b", "a", "c", "X"],
    });
    expect(document.activeElement).toBe(options("a"));
  });

  it("disables Move up/down at the border between the groups", async () => {
    await render();
    await click(options("c"));
    expect(item("Move up").disabled).toBe(false);
    expect(item("Move down").disabled).toBe(true);
    await click(options("c"));
    await click(options("X"));
    expect(item("Move up").disabled).toBe(true);
  });

  it("restores the board when the save fails", async () => {
    fetchMock.mockResolvedValue({ ok: false });
    await render();
    await click(options("a"));
    await click(item("Move down"));
    expect(shown()).toBe("abcX");
    expect(host.textContent).toContain("Couldn't move ticket");
  });
});
