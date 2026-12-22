// @vitest-environment jsdom
//
// VSK-46 and VSK-49: the real board component with a fake server. Dragging needs a real
// browser; its rules are tested in dragOrder.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import Board, { type ColumnData } from "@/components/Board";
import { DialogProvider } from "@/components/Dialogs";

const claude = { id: "l1", name: "claude", color: "#111111" };
const bug = { id: "l2", name: "bug", color: "#222222" };
const unused = { id: "l3", name: "unused", color: "#333333" };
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

const element = (name: string, initialLabelId: string | null, initialColumns = columns(name)) =>
  createElement(
    DialogProvider,
    null,
    createElement(Board, {
      projectId: "p",
      projectKey: "VSK",
      board: "analysis",
      sequence: [{ id: "col", name, board: "analysis" }],
      labels: [bug, claude, unused],
      initialLabelId,
      initialColumns,
    })
  );
async function render(name = "Open", labelId: string | null = null, cols = columns(name)) {
  await act(async () => root.render(element(name, labelId, cols)));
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

// VSK-49. Stored order a, h, b, H, c; h (ordinary) and H (Claude) lack "bug".
const mixed = (): ColumnData[] => [
  {
    ...columns("Open")[0],
    tickets: ["a", "h", "b", "H", "c"].map((id, i) => ({
      id,
      title: id,
      excerpt: null,
      order: i,
      number: i + 1,
      columnId: "col",
      labels: id === "h" ? [] : id === "H" ? [claude] : [bug],
    })),
  },
];
const select = () => host.querySelector<HTMLSelectElement>(".board-filter select")!;
const count = () => host.querySelector(".column-count")!.textContent;
const tabs = () =>
  [...host.querySelectorAll<HTMLAnchorElement>(".board-tab")].map((a) => a.getAttribute("href"));
const choose = (id: string) =>
  act(async () => {
    select().value = id;
    select().dispatchEvent(new Event("change", { bubbles: true }));
  });
async function add(title: string) {
  await click(host.querySelector<HTMLElement>(".add-ticket")!);
  const input = host.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  const dialog = host.querySelector('[role="dialog"]')!.textContent!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(input, title);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(host.querySelector<HTMLElement>('[role="dialog"] .btn-primary')!);
  return dialog;
}
const created = (labels: object[]) => ({
  ok: true,
  json: async () => ({ id: "n", title: "n", order: 9, number: 9, columnId: "col", labels }),
});

describe("Board — label filter (VSK-49)", () => {
  it("is already filtered in the HTML from the server", () => {
    host.innerHTML = renderToString(element("Open", bug.id, mixed()));
    expect(shown()).toBe("abc");
    expect(select().value).toBe(bug.id);
  });

  it("offers all labels, also unused ones, and shows counts only while filtering", async () => {
    await render("Open", null, mixed());
    expect([...select().options].map((o) => o.text)).toEqual(["All labels", "bug", "claude", "unused"]);
    expect(select().labels![0].querySelector("span")!.textContent).toBe("Label");
    expect(shown()).toBe("ahbcH");
    expect(count()).toBe("5");
    await choose(bug.id);
    expect(shown()).toBe("abc");
    expect(count()).toBe("3 of 5");
    expect(host.querySelector('[role="status"]')!.textContent).toBe("3 of 5 tickets shown");
  });

  it("keeps the choice in the address and the tabs without a history step", async () => {
    const push = vi.spyOn(window.history, "pushState");
    const steps = window.history.length;
    await render("Open", null, mixed());
    await choose(bug.id);
    expect(location.pathname + location.search).toBe("/projects/p/board/analysis?label=l2");
    expect(tabs()[1]).toBe("/projects/p/board/development?label=l2");
    await choose("");
    expect(location.search).toBe("");
    expect(tabs()[1]).toBe("/projects/p/board/development");
    expect(push).not.toHaveBeenCalled();
    expect(window.history.length).toBe(steps);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Move with a filter on sends every ticket of the column, hidden ones included", async () => {
    await render("Open", bug.id, mixed());
    await click(options("a"));
    await click(item("Move down"));
    expect(shown()).toBe("bac");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      columnId: "col",
      orderedIds: ["h", "b", "a", "c", "H"],
    });
  });

  it("disables Move down when only hidden tickets follow", async () => {
    await render("Open", claude.id, mixed());
    await click(options("H"));
    expect(item("Move up").disabled).toBe(true);
    expect(item("Move down").disabled).toBe(true);
  });

  it("says when nothing matches; Show all returns to the full board", async () => {
    await render("Open", unused.id, mixed());
    expect(count()).toBe("0 of 5");
    expect(host.textContent).toContain('No tickets on this board have the label "unused".');
    await click(host.querySelector<HTMLElement>(".board-filter-empty button")!);
    expect(shown()).toBe("ahbcH");
    expect(host.querySelector(".board-filter-empty")).toBeNull();
    expect(document.activeElement).toBe(select());
  });

  it("a ticket added while filtering gets the label, and the dialog says so", async () => {
    fetchMock.mockResolvedValue(created([bug]));
    await render("Open", bug.id, mixed());
    expect(await add("n")).toContain('This ticket gets the label "bug".');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      columnId: "col",
      title: "n",
      labelIds: [bug.id],
    });
    expect(shown()).toBe("abcn");
  });

  it("without a filter the dialog and the request are as before", async () => {
    fetchMock.mockResolvedValue(created([]));
    await render("Open", null, mixed());
    expect(await add("n")).not.toContain("label");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ columnId: "col", title: "n" });
  });

  it("shows all tickets when the label turns out to be gone", async () => {
    fetchMock.mockResolvedValue(created([]));
    await render("Open", bug.id, mixed());
    await add("n");
    expect(shown()).toBe("ahbcnH");
    expect(location.search).toBe("");
    expect([...select().options].map((o) => o.text)).not.toContain("bug");
    expect(host.querySelector('[role="dialog"]')!.textContent).toContain("without a label");
  });
});
