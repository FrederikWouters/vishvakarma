// @vitest-environment jsdom
//
// VSK-54: a ticket window with unsaved changes never closes without a question,
// and the browser's Back closes the window. The real board, window and editor
// with a fake server.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The editor itself, to type in it without a real keyboard.
const editors = vi.hoisted(() => [] as { commands: { insertContent(s: string): void; undo(): void } }[]);
vi.mock("@tiptap/react", async (original) => {
  const real = await original<typeof import("@tiptap/react")>();
  return {
    ...real,
    useEditor: (options: never) => {
      const editor = real.useEditor(options);
      if (editor) editors.push(editor as never);
      return editor;
    },
  };
});
// Without Next.js there is no lazy loading.
vi.mock("next/dynamic", async () => {
  const modal = (await import("@/components/TicketModal")).default;
  return { default: () => modal };
});

import Board from "@/components/Board";
import { DialogProvider } from "@/components/Dialogs";

const bug = { id: "l1", name: "bug", color: "#ef4444" };
const mobile = { id: "l2", name: "mobile", color: "#14b8a6" };
// Ends in a list: the editor adds an empty line after it by itself.
const TEXT = "<p>Some text</p><ul><li>One</li></ul>";
const HREF = "/projects/p/board/analysis";

let root: Root;
let host: HTMLElement;
let patch: (body: Record<string, unknown>) => Promise<unknown>;
let postLabel: () => Promise<unknown>;
let sent: Record<string, unknown>[];

const wait = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const $ = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const ticketWindow = () => $('[aria-label^="Ticket VSK-"]');
const question = () =>
  [...host.querySelectorAll(".dialog-title")].some((e) => e.textContent === "Discard changes?");
const button = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
  await wait();
};
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const title = () => $<HTMLInputElement>('[aria-label^="Ticket VSK-"] .modal-input');
const key = async (name: string) => {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
  });
  await wait();
};
const press = async (from: HTMLElement, to: HTMLElement) => {
  await act(async () => {
    from.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    to.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    // The browser sends the click to what both have in common.
    (from === to ? to : $(".modal-backdrop")).click();
  });
  await wait();
};
const go = async (steps: number) => {
  await act(async () => window.history.go(steps));
  await wait();
};
const browserAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const openTicket = async (name = "First") => {
  await click(
    [...host.querySelectorAll<HTMLElement>(".ticket-title")].find((e) => e.textContent === name)!
  );
  expect(ticketWindow()).not.toBeNull();
};

const ticket = (id: string, name: string, number: number) => ({
  id, title: name, excerpt: null, order: number, number, columnId: "c1", labels: [bug],
});
async function render() {
  root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(
        DialogProvider,
        null,
        createElement(Board, {
          projectId: "p",
          projectKey: "VSK",
          board: "analysis",
          sequence: [
            { id: "c1", name: "Open", board: "analysis" },
            { id: "c2", name: "Analysing", board: "analysis" },
          ],
          labels: [bug, mobile],
          initialLabelId: null,
          initialColumns: [
            { id: "c1", name: "Open", order: 0, tickets: [ticket("t1", "First", 1), ticket("t2", "Second", 2)] },
            { id: "c2", name: "Analysing", order: 1, tickets: [] },
          ],
        })
      )
    )
  );
  await wait();
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  editors.length = 0;
  sent = [];
  patch = async (body) => ({
    ok: true,
    json: async () => ({ title: body.title, description: body.description, labels: [bug] }),
  });
  postLabel = async () => ({ ok: true, json: async () => ({ id: "l3", name: "new", color: "#6b7280" }) });
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      sent.push(JSON.parse(String(init.body)));
      return patch(sent.at(-1)!);
    }
    if (init?.method === "POST") return postLabel();
    const body = url.startsWith("/api/labels") ? [bug, mobile] : { description: TEXT };
    return Promise.resolve({ ok: true, json: async () => body });
  });
  // Every test starts on its own page of the browser history.
  window.history.pushState(null, "", HREF);
  host = document.body.appendChild(document.createElement("div"));
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("what counts as a change", () => {
  it("closes at once without changes, also after a click in the text", async () => {
    await openTicket();
    // Any step in the editor makes it add the empty line.
    await act(async () => {
      const editor = editors.at(-1) as unknown as { view: { dispatch(t: unknown): void }; state: { tr: unknown } };
      editor.view.dispatch(editor.state.tr);
    });
    await wait();
    expect(browserAsks()).toBe(false);
    await click($(".modal-close"));
    expect(question()).toBe(false);
    expect(ticketWindow()).toBeNull();
  });

  const changes: Record<string, [change: () => Promise<unknown>, back: () => Promise<unknown>]> = {
    title: [() => type(title(), "Other"), () => type(title(), "First")],
    description: [
      () => act(async () => editors.at(-1)!.commands.insertContent("typed")),
      () => act(async () => editors.at(-1)!.commands.undo()),
    ],
    status: [
      async () => (await click($(".status-dropdown-trigger")), await click(button("Analysing"))),
      async () => (await click($(".status-dropdown-trigger")), await click(button("Open"))),
    ],
    label: [() => click($(".modal .chip-removable")), () => click(button("+ bug"))],
    "typed label name": [
      () => type($(".modal-input-inline"), "new"),
      () => type($(".modal-input-inline"), " "),
    ],
  };
  for (const [name, [change, putBack]] of Object.entries(changes))
    it(`asks after a changed ${name}, and not when it is put back`, async () => {
      await openTicket();
      await change();
      expect(browserAsks()).toBe(true);
      await click(button("Cancel"));
      expect(question()).toBe(true);
      await click(button("Keep editing"));
      expect(ticketWindow()).not.toBeNull();
      await putBack();
      expect(browserAsks()).toBe(false);
      await click(button("Cancel"));
      expect(question()).toBe(false);
      expect(ticketWindow()).toBeNull();
    });
});

describe("ways to close", () => {
  const ways: Record<string, () => Promise<unknown>> = {
    "×": () => click($(".modal-close")),
    Cancel: () => click(button("Cancel")),
    Escape: () => key("Escape"),
    "a click next to the window": () => press($(".modal-backdrop"), $(".modal-backdrop")),
    Back: () => go(-1),
    "the link to Settings": () => click($(".modal-manage-labels")),
  };
  for (const [name, close] of Object.entries(ways))
    it(`asks first: ${name}`, async () => {
      await openTicket();
      await type(title(), "Other");
      await close();
      expect(question()).toBe(true);
      expect(document.activeElement).toBe(button("Keep editing"));
      await click(button("Keep editing"));
      expect(question()).toBe(false);
      expect(title().value).toBe("Other");
      // Still one step: Back asks again and does not leave the board.
      await go(-1);
      expect(question()).toBe(true);
      await click(button("Discard"));
      expect(ticketWindow()).toBeNull();
      expect(location.pathname).toBe(HREF);
      expect(sent).toEqual([]);
    });

  it("does not close when a text selection ends outside the window", async () => {
    await openTicket();
    await press(title(), $(".modal-backdrop"));
    expect(ticketWindow()).not.toBeNull();
    expect(question()).toBe(false);
  });

  it("Escape in the question closes only the question and gives the focus back", async () => {
    await openTicket();
    await type(title(), "Other");
    title().focus();
    await key("Escape");
    expect(question()).toBe(true);
    await key("Escape");
    expect(question()).toBe(false);
    expect(ticketWindow()).not.toBeNull();
    expect(document.activeElement).toBe(title());
  });

  it("Enter in the question does not discard", async () => {
    await openTicket();
    await type(title(), "Other");
    await key("Escape");
    await key("Enter");
    expect(ticketWindow()).not.toBeNull();
    expect(title().value).toBe("Other");
  });

  it("asks once when Back is pressed again during the question", async () => {
    await openTicket();
    await type(title(), "Other");
    await click($(".modal-close"));
    await go(-1);
    expect(host.querySelectorAll(".dialog-title")).toHaveLength(1);
    await click(button("Keep editing"));
    expect(title().value).toBe("Other");
    expect(window.history.state).toMatchObject({ vskTicket: "t1" });
  });
});

describe("browser history", () => {
  it("is where it was after closing in any way, and a double click is one step", async () => {
    window.history.replaceState({ here: 1 }, "");
    await openTicket();
    expect(window.history.state).toMatchObject({ vskTicket: "t1" });
    await act(async () => {
      const x = $(".modal-close");
      x.click();
      x.click();
    });
    await wait();
    expect(ticketWindow()).toBeNull();
    expect(window.history.state).toEqual({ here: 1 });
    const steps = window.history.length;
    await openTicket("Second");
    await go(-1);
    expect(window.history.state).toEqual({ here: 1 });
    expect(window.history.length).toBe(steps);
  });

  it("Forward opens the ticket again, with the filter that is on now", async () => {
    await openTicket();
    await go(-1);
    await act(async () => {
      const select = $<HTMLSelectElement>(".board-filter select");
      select.value = "l1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await go(1);
    expect(ticketWindow()).not.toBeNull();
    expect(location.search).toBe("?label=l1");
    await go(-1);
    expect(ticketWindow()).toBeNull();
    expect(location.search).toBe("?label=l1");
  });

  it("a reload shows the ticket again, or takes the step back when it is gone", async () => {
    await openTicket();
    await act(async () => root.unmount());
    await render();
    expect(ticketWindow()).not.toBeNull();
    await go(-1);
    window.history.pushState({ vskTicket: "gone" }, "");
    await act(async () => root.unmount());
    await render();
    expect(ticketWindow()).toBeNull();
    expect(window.history.state?.vskTicket).toBeUndefined();
  });
});

describe("saving", () => {
  it("cannot be closed or saved again while a save is running", async () => {
    let finish!: (v: unknown) => void;
    patch = () => new Promise((r) => (finish = r));
    await openTicket();
    await type(title(), "Other");
    await click(button("Save"));
    expect(ticketWindow().hasAttribute("inert")).toBe(true);
    await key("Escape");
    await press($(".modal-backdrop"), $(".modal-backdrop"));
    await go(-1);
    expect(question()).toBe(false);
    expect(ticketWindow()).not.toBeNull();
    expect(browserAsks()).toBe(true);
    await act(async () =>
      finish({ ok: true, json: async () => ({ title: "Other", description: TEXT, labels: [bug] }) })
    );
    await wait();
    expect(sent).toHaveLength(1);
    expect(ticketWindow()).toBeNull();
    expect(question()).toBe(false);
    expect($(".ticket-title").textContent).toBe("Other");
    expect(window.history.state?.vskTicket).toBeUndefined();
  });

  it("keeps everything after a failed save, also when the message is closed with Escape", async () => {
    patch = async () => ({ ok: false });
    await openTicket();
    await type(title(), "Other");
    await click(button("Save"));
    expect(host.textContent).toContain("Couldn't save ticket");
    await key("Escape");
    expect(host.textContent).not.toContain("Couldn't save ticket");
    expect(ticketWindow().hasAttribute("inert")).toBe(false);
    expect(title().value).toBe("Other");
    expect(document.activeElement).toBe(button("Save"));
    await click($(".modal-close"));
    expect(question()).toBe(true);
  });

  it("does not save again while Enter is held down (VSK-55)", async () => {
    await openTicket();
    const enter = (repeat: boolean) =>
      button("Save").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true })
      );
    // The browser turns a key press that is not stopped into a click.
    expect(enter(false)).toBe(true);
    expect(enter(true)).toBe(false);
  });

  it("does not save without a typed label that could not be made", async () => {
    postLabel = async () => ({ ok: false });
    await openTicket();
    await type($(".modal-input-inline"), "new");
    await click(button("Save"));
    expect(host.textContent).toContain("Couldn't save ticket");
    expect(sent).toEqual([]);
    expect($<HTMLInputElement>(".modal-input-inline").value).toBe("new");
  });
});
