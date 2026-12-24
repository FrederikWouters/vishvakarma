"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useVisibleArea } from "@/lib/phone";
import { trapTab } from "./focusTrap";

type PromptOpts = {
  title: string;
  message?: string;
  label?: string;
  placeholder?: string;
  initial?: string;
  confirmText?: string;
  maxLength?: number;
};
type ConfirmOpts = {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  /** The focus starts on Cancel (VSK-54). */
  cancelFirst?: boolean;
};
type AlertOpts = { title: string; message?: string; confirmText?: string };

type DialogState =
  | { kind: "prompt"; opts: PromptOpts; resolve: (v: string | null) => void }
  | { kind: "confirm"; opts: ConfirmOpts; resolve: (v: boolean) => void }
  | { kind: "alert"; opts: AlertOpts; resolve: () => void };

type DialogApi = {
  prompt: (o: PromptOpts) => Promise<string | null>;
  confirm: (o: ConfirmOpts) => Promise<boolean>;
  alert: (o: AlertOpts) => Promise<void>;
};

const DialogContext = createContext<DialogApi | null>(null);

export function useDialogs(): DialogApi {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error("useDialogs must be used within a DialogProvider");
  return ctx;
}

export function DialogProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<DialogState | null>(null);
  // Here, because this component is around every page: for the dialogs and the
  // ticket window.
  useVisibleArea();

  const prompt = useCallback(
    (opts: PromptOpts) =>
      new Promise<string | null>((resolve) => setState({ kind: "prompt", opts, resolve })),
    []
  );
  const confirm = useCallback(
    (opts: ConfirmOpts) =>
      new Promise<boolean>((resolve) => setState({ kind: "confirm", opts, resolve })),
    []
  );
  const alert = useCallback(
    (opts: AlertOpts) =>
      new Promise<void>((resolve) => setState({ kind: "alert", opts, resolve })),
    []
  );

  return (
    <DialogContext.Provider value={{ prompt, confirm, alert }}>
      {children}
      {state && <DialogHost key={dialogKey(state)} state={state} close={() => setState(null)} />}
    </DialogContext.Provider>
  );
}

let counter = 0;
function dialogKey(_s: DialogState) {
  // A fresh key per opened dialog so input state resets between opens.
  return ++counter;
}

function DialogHost({ state, close }: { state: DialogState; close: () => void }) {
  const initial = state.kind === "prompt" ? state.opts.initial ?? "" : "";
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const cancelFirst = state.kind === "confirm" && state.opts.cancelFirst;
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const inputId = useId();
  const messageId = useId();

  function cancel() {
    if (state.kind === "prompt") state.resolve(null);
    else if (state.kind === "confirm") state.resolve(false);
    else state.resolve();
    close();
  }

  function accept() {
    if (state.kind === "prompt") {
      const v = value.trim();
      if (!v) return;
      state.resolve(v);
    } else if (state.kind === "confirm") {
      state.resolve(true);
    } else {
      state.resolve();
    }
    close();
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        // This key is for the dialog only, not for a ticket window behind it.
        e.stopImmediatePropagation();
        if (!e.repeat) cancel();
      }
      // Enter works like a click on the focused button; the browser does that. A
      // key still held down from before must not answer the question (VSK-55).
      if (e.key === "Enter" && e.repeat) e.preventDefault();
    }
    window.addEventListener("keydown", onKey, true);
    (state.kind === "prompt" ? inputRef : cancelFirst ? cancelRef : confirmRef).current?.focus();
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const danger = state.kind === "confirm" && state.opts.danger;

  return (
    <div className="modal-backdrop" onClick={cancel}>
      <div
        ref={dialogRef}
        className="modal modal-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => trapTab(e, dialogRef.current)}
      >
        <div className="dialog-title" id={titleId}>{state.opts.title}</div>

        {state.kind === "prompt" && (
          <>
            {state.opts.message && (
              <p className="dialog-message" id={messageId}>
                {state.opts.message}
              </p>
            )}
            {state.opts.label && (
              <label className="modal-label" htmlFor={inputId}>
                {state.opts.label}
              </label>
            )}
            <input
              id={inputId}
              aria-describedby={state.opts.message ? messageId : undefined}
              ref={inputRef}
              className="modal-input"
              value={value}
              maxLength={state.opts.maxLength}
              placeholder={state.opts.placeholder}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  accept();
                }
              }}
            />
          </>
        )}

        {state.kind !== "prompt" && state.opts.message && (
          <p className="dialog-message">{state.opts.message}</p>
        )}

        <div className="modal-actions">
          {state.kind !== "alert" && (
            <button ref={cancelRef} className="btn" onClick={cancel}>
              {state.kind === "confirm" ? state.opts.cancelText ?? "Cancel" : "Cancel"}
            </button>
          )}
          <button
            ref={confirmRef}
            className={`btn ${danger ? "btn-danger" : "btn-primary"}`}
            onClick={accept}
            disabled={state.kind === "prompt" && !value.trim()}
          >
            {state.kind === "prompt"
              ? state.opts.confirmText ?? "OK"
              : state.kind === "confirm"
                ? state.opts.confirmText ?? "Confirm"
                : state.opts.confirmText ?? "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}
