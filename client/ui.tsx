import {
  useCallback,
  useState,
  useEffect,
  useRef,
  type ReactNode,
  type InputHTMLAttributes,
} from "react";
import { Button } from "@astryxdesign/core/Button";
import {
  X,
  FileText,
  CheckCircle2,
  Clock3,
  PencilLine,
  OctagonX,
} from "lucide-react";
import type { Dashboard, RecordView, Status } from "../shared/model";
export const go = (route: string) => {
  location.hash = "/" + route;
};
export const date = (value?: string | null) =>
  value
    ? new Date(value).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";
export function Brand() {
  return (
    <strong className="brand">
      <img src="/mark.svg" width="34" height="34" alt="" />
      Ownvero Sign
    </strong>
  );
}
export function Primary({
  label,
  action,
  disabled,
  busy,
  icon,
  submit,
}: {
  label: string;
  action?: () => void;
  disabled?: boolean;
  busy?: boolean;
  icon?: ReactNode;
  submit?: boolean;
}) {
  return (
    <section className="primary">
      <Button
        type={submit ? "submit" : "button"}
        size="lg"
        variant="primary"
        label={label}
        icon={icon}
        isLoading={busy}
        isDisabled={disabled}
        onClick={action}
      />
    </section>
  );
}
export function Input({
  label,
  ...props
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="input">
      {label}
      <input {...props} />
    </label>
  );
}
export function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: (string | [string, string])[];
  onChange: (s: string) => void;
}) {
  return (
    <label className="input">
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) =>
          typeof o === "string" ? (
            <option key={o}>{o}</option>
          ) : (
            <option value={o[0]} key={o[0]}>
              {o[1]}
            </option>
          ),
        )}
      </select>
    </label>
  );
}
export function StatusLabel({ value }: { value: Status }) {
  const Icon =
    value === "Completed" || value === "Approved"
      ? CheckCircle2
      : value === "Draft"
        ? PencilLine
        : ["Declined", "Voided", "Expired"].includes(value)
          ? OctagonX
          : Clock3;
  return (
    <strong className={"status " + value.split(" ")[0]}>
      <Icon />
      {value}
    </strong>
  );
}
export class Failure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function request(path: string, data?: unknown) {
  const r = await fetch("/api/" + path, {
    method: data === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!r.ok)
    throw new Failure(
      r.status,
      (await r.json().catch(() => null))?.error || "Request failed",
    );
  return r;
}
export async function api<T = unknown>(
  path: string,
  data?: unknown,
): Promise<T> {
  return (await request(path, data)).json();
}
export const fail = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong";
export function useAction() {
  const [error, set] = useState(""),
    [busy, loading] = useState(false),
    lock = useRef(false);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true;
    loading(true);
    set("");
    try {
      await action();
    } catch (e) {
      set(fail(e));
    } finally {
      lock.current = false;
      loading(false);
    }
  }, []);
  return {
    busy,
    run,
    error: error && (
      <p role="alert" className="error">
        {error}
      </p>
    ),
  };
}
export function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close} aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button
          type="button"
          className="icon"
          onClick={close}
          aria-label="Close"
        >
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <section className="empty">
      <FileText />
      {children}
    </section>
  );
}
export type ViewProps = {
  data: Dashboard;
  refresh: () => Promise<void>;
  open: (id: string) => void;
  start: (draft: unknown, parent?: string) => void;
};
export type DocumentProps = ViewProps & { doc: RecordView };
