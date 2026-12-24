// @vitest-environment jsdom
//
// VSK-55: in a question or message a key does what the focused button says.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Board from "@/components/Board";
import SettingsClient from "@/components/SettingsClient";
import { DialogProvider, useDialogs } from "@/components/Dialogs";

let root: Root;
let host: HTMLElement;
let deleted: string[];

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));
const dialog = () => host.querySelector<HTMLElement>('[role="dialog"]');
const focused = () => document.activeElement!.textContent;
const button = (text: string) =>
  [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === text)!;

// jsdom does not turn keys into clicks and focus moves; do it as a browser does.
async function press(key: string, { shift = false, times = 1 } = {}) {
  await act(async () => {
    const send = (type: string, repeat = false) => {
      const target = document.activeElement!;
      const allowed = target.dispatchEvent(
        new KeyboardEvent(type, { key, repeat, shiftKey: shift, bubbles: true, cancelable: true })
      );
      return allowed && target instanceof HTMLButtonElement ? target : null;
    };
    for (let i = 0; i < times; i++) {
      const target = send("keydown", i > 0);
      if (key === "Enter") target?.click();
      if (key === "Tab" && target) {
        const all = [...host.querySelectorAll("button")];
        all[all.indexOf(target) + (shift ? -1 : 1)].focus();
      }
      await Promise.resolve();
    }
    const target = send("keyup");
    if (key === " ") target?.click();
  });
  await settle();
}
async function render(element: ReactElement) {
  await act(async () => root.render(createElement(DialogProvider, null, element)));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  deleted = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") deleted.push(url);
    return { ok: true, json: async () => ({ usage: [] }) };
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const label = (id: string, name: string, isGlobal: boolean) => ({
  id, name, color: "#111111", isGlobal, projectId: "p",
});
const settings = () =>
  createElement(SettingsClient, {
    initialProjectId: "p",
    projects: [
      {
        id: "p", name: "Project", key: "VSK",
        columns: [{ id: "c", name: "Open", board: "analysis", order: 0, ticketCount: 0 }],
        labels: [label("local", "bug", false), label("global", "claude", true)],
      },
    ],
  } as never);
const board = () =>
  createElement(Board, {
    projectId: "p",
    projectKey: "VSK",
    board: "analysis",
    sequence: [{ id: "c", name: "Open", board: "analysis" }],
    labels: [],
    initialLabelId: null,
    initialColumns: [
      {
        id: "c", name: "Open", order: 0,
        tickets: [{ id: "t", title: "First", excerpt: null, order: 0, number: 1, columnId: "c", labels: [] }],
      },
    ],
  });

const questions: Record<string, { element: () => ReactElement; open: string[]; url: string }> = {
  "Delete ticket": {
    element: board,
    open: [".ticket-menu-btn", ".ticket-menu-item.danger"],
    url: "/api/tickets/t",
  },
  "Delete column": { element: settings, open: ['[title="Delete column"]'], url: "/api/columns/c" },
  "Delete label": {
    element: settings,
    open: ['[aria-label="Delete: bug"]'],
    url: "/api/labels/local",
  },
  "Delete global label": {
    element: settings,
    open: ['[aria-label="Delete: claude"]'],
    url: "/api/labels/global",
  },
};

for (const [title, { element, open, url }] of Object.entries(questions))
  describe(title, () => {
    beforeEach(async () => {
      await render(element());
      for (const selector of open) {
        await act(async () => host.querySelector<HTMLElement>(selector)!.click());
        await settle();
      }
      expect(dialog()!.querySelector(".dialog-title")!.textContent).toBe(title);
      expect(focused()).toBe("Delete");
    });

    for (const [name, key] of [["Enter", "Enter"], ["space", " "]]) {
      it(`${name} on Cancel deletes nothing, reached with Tab or Shift+Tab`, async () => {
        for (const shift of [true, false]) {
          await press("Tab", { shift });
          expect(focused()).toBe("Cancel");
          if (shift) await press("Tab");
        }
        await press(key);
        expect(dialog()).toBeNull();
        expect(deleted).toEqual([]);
      });

      it(`${name} on Delete deletes once`, async () => {
        await press(key);
        expect(dialog()).toBeNull();
        expect(deleted).toEqual([url]);
      });
    }

    it("Escape deletes nothing", async () => {
      await press("Escape");
      expect(dialog()).toBeNull();
      expect(deleted).toEqual([]);
    });

    it("Enter without a focused button does nothing", async () => {
      button("Delete").blur(); // a click on the text does this
      await press("Enter");
      expect(dialog()).not.toBeNull();
      expect(deleted).toEqual([]);
    });
  });

describe("a key that is held down", () => {
  // A button that opens a question, and what was answered.
  let answers: boolean[];
  function Opener() {
    const dialogs = useDialogs();
    return createElement(
      "button",
      {
        onClick: async () => {
          answers.push(await dialogs.confirm({ title: "Sure?", confirmText: "Yes" }));
        },
      },
      "Open"
    );
  }

  it("opens the question, but does not answer it", async () => {
    answers = [];
    await render(createElement(Opener));
    host.querySelector("button")!.focus();
    await press("Enter", { times: 5 });
    expect(focused()).toBe("Yes");
    expect(answers).toEqual([]);
    await press("Enter");
    expect(answers).toEqual([true]);
  });
});
