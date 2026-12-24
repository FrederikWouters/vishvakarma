"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useEditor, EditorContent, useEditorState, type Editor } from "@tiptap/react";
import { editorExtensions } from "./richTextExtensions";
import { toInitialHtml } from "@/lib/html";
import { isPhone } from "@/lib/phone";

// Re-exported for existing importers; the implementations live in lib/html.
export { sanitizeHtml, stripHtml } from "@/lib/html";

type ToggleState = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  h2: boolean;
  h3: boolean;
  paragraph: boolean;
  bullet: boolean;
  ordered: boolean;
  code: boolean;
  codeBlock: boolean;
  details: boolean;
  inTable: boolean;
};

const EMPTY_STATE: ToggleState = {
  bold: false, italic: false, underline: false, h2: false, h3: false,
  paragraph: false, bullet: false, ordered: false, code: false,
  codeBlock: false, details: false, inTable: false,
};

// A toolbar toggle: reflects its active mark/node via aria-pressed for screen
// readers (WCAG 4.1.2). mousedown (not click) keeps the editor selection.
function Toggle({
  label,
  title,
  active,
  onRun,
}: {
  label: string;
  title: string;
  active: boolean;
  onRun: () => void;
}) {
  return (
    <button
      type="button"
      className={`rte-btn${active ? " active" : ""}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      onMouseDown={(e) => {
        e.preventDefault();
        onRun();
      }}
    >
      {label}
    </button>
  );
}

// A one-shot action (no toggle state): insert table, add/remove row/column.
function Action({
  label,
  title,
  onRun,
}: {
  label: string;
  title: string;
  onRun: () => void;
}) {
  return (
    <button
      type="button"
      className="rte-btn"
      title={title}
      aria-label={title}
      onMouseDown={(e) => {
        e.preventDefault();
        onRun();
      }}
    >
      {label}
    </button>
  );
}

function Toolbar({ editor }: { editor: Editor | null }) {
  const state = useEditorState<ToggleState>({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            bold: e.isActive("bold"),
            italic: e.isActive("italic"),
            underline: e.isActive("underline"),
            h2: e.isActive("heading", { level: 2 }),
            h3: e.isActive("heading", { level: 3 }),
            paragraph: e.isActive("paragraph"),
            bullet: e.isActive("bulletList"),
            ordered: e.isActive("orderedList"),
            code: e.isActive("code"),
            codeBlock: e.isActive("codeBlock"),
            details: e.isActive("details"),
            inTable: e.isActive("table"),
          }
        : EMPTY_STATE,
  }) ?? EMPTY_STATE;

  if (!editor) return <div className="rte-toolbar" role="toolbar" aria-label="Formatting" />;

  const chain = () => editor.chain().focus();

  return (
    <div className="rte-toolbar" role="toolbar" aria-label="Text formatting">
      <Toggle label="B" title="Bold" active={state.bold} onRun={() => chain().toggleBold().run()} />
      <Toggle label="I" title="Italic" active={state.italic} onRun={() => chain().toggleItalic().run()} />
      <Toggle label="U" title="Underline" active={state.underline} onRun={() => chain().toggleUnderline().run()} />
      <Toggle label="H2" title="Heading" active={state.h2} onRun={() => chain().toggleHeading({ level: 2 }).run()} />
      <Toggle label="H3" title="Subheading" active={state.h3} onRun={() => chain().toggleHeading({ level: 3 }).run()} />
      <Toggle label="P" title="Normal text" active={state.paragraph} onRun={() => chain().setParagraph().run()} />
      <Toggle label="•" title="Bullet list" active={state.bullet} onRun={() => chain().toggleBulletList().run()} />
      <Toggle label="1." title="Numbered list" active={state.ordered} onRun={() => chain().toggleOrderedList().run()} />
      <Toggle label="</>" title="Inline code" active={state.code} onRun={() => chain().toggleCode().run()} />
      <Toggle label="{ }" title="Code block" active={state.codeBlock} onRun={() => chain().toggleCodeBlock().run()} />
      <Toggle
        label="Spoiler"
        title="Spoiler / collapsible section (for FA / TA)"
        active={state.details}
        onRun={() =>
          state.details ? chain().unsetDetails().run() : chain().setDetails().run()
        }
      />
      <Action
        label="Table"
        title="Insert table"
        onRun={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
      />
      {state.inTable && (
        <>
          <span className="rte-sep" aria-hidden="true" />
          <Action label="+Row" title="Add row below" onRun={() => chain().addRowAfter().run()} />
          <Action label="−Row" title="Delete row" onRun={() => chain().deleteRow().run()} />
          <Action label="+Col" title="Add column right" onRun={() => chain().addColumnAfter().run()} />
          <Action label="−Col" title="Delete column" onRun={() => chain().deleteColumn().run()} />
          <Action label="✕Table" title="Delete table" onRun={() => chain().deleteTable().run()} />
        </>
      )}
    </div>
  );
}

export function RichTextEditor({
  initialValue,
  editable = true,
  toolbarSlot,
  onChange,
}: {
  initialValue: string;
  /** False shows the text only; spoilers still open. */
  editable?: boolean;
  /** Puts the toolbar in that element instead of above the text (VSK-52). */
  toolbarSlot?: HTMLElement | null;
  /** `changed` is false again when the text is back to what it was (VSK-54). */
  onChange: (html: string, changed: boolean) => void;
}) {
  const original = useRef("");
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const editor = useEditor({
    extensions: editorExtensions,
    // Seed once from the stored HTML (or legacy plain text). We never re-push
    // content on prop change, so the caret never jumps — the parent mounts a new
    // editor per ticket, matching the old seed-once contract.
    content: toInitialHtml(initialValue),
    // App Router SSR: do not render during SSR, avoids hydration mismatch.
    immediatelyRender: false,
    editable,
    editorProps: {
      attributes: (): Record<string, string> =>
        editableRef.current
          ? {
              class: "rte-editor",
              role: "textbox",
              "aria-multiline": "true",
              "aria-label": "Ticket description",
            }
          : { class: "rte-editor" },
    },
    onCreate: ({ editor }) => {
      // At its first step the editor adds an empty line after a closing list or
      // table. Let it do that now, so it does not look like a change by the user.
      const { state, view } = editor;
      view.dispatch(state.tr.setMeta("preventUpdate", true).setMeta("addToHistory", false));
      original.current = editor.getHTML();
    },
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      onChange(html, html !== original.current);
    },
  });

  // The same editor all the time, so the text, the cursor and "undo" stay.
  useEffect(() => {
    if (editor && editor.isEditable !== editable) editor.setEditable(editable, false);
  }, [editor, editable]);

  // The keyboard of a phone takes half of the screen when it opens. Keep the line
  // that is being typed in view.
  useEffect(() => {
    const area = window.visualViewport;
    if (!editor || !area) return;
    // Zooming also resizes this area, but the place to read is then up to the user
    // (WCAG 1.4.4). Times the scale, the height only changes for the keyboard or
    // for turning the phone.
    const unzoomed = () => area.height * area.scale;
    let height = unzoomed();
    const onResize = () => {
      const before = height;
      height = unzoomed();
      if (Math.abs(height - before) < 2) return; // rounding
      if (editor.isFocused && isPhone()) editor.commands.scrollIntoView();
    };
    area.addEventListener("resize", onResize);
    return () => area.removeEventListener("resize", onResize);
  }, [editor]);

  const toolbar = <Toolbar editor={editor} />;
  return (
    <div className="rte">
      {editable && (toolbarSlot ? createPortal(toolbar, toolbarSlot) : toolbar)}
      <EditorContent editor={editor} />
    </div>
  );
}
