import { Visual } from "./visual";
import { ClauseDrafting } from "./clause-drafting";
import { Negotiation } from "./negotiation";
import { Redline } from "./redline";
import { revertChange } from "../shared/redline";
import { Arrange } from "./arrange";
import { Review } from "./review";
import { Distribution } from "./distribution";
import {
  useEffectEvent,
  useState,
  useRef,
  useEffect,
  type PointerEvent,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  Trash2,
  Copy,
  Undo2,
  Redo2,
  Bold,
  Heading2,
  Table2,
  Columns2,
  FileUp,
  FilePlus2,
  History,
  BookOpen,
  RotateCw,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { VStack } from "@astryxdesign/core/Stack";
import {
  amount,
  assurances,
  assuranceLabels,
  privateDelivery,
  type Assurance,
  price,
  totals,
  lineSchema,
  validAmount,
  precision,
  types,
  type Draft,
  type Field,
  type Party,
  type Line,
  type RecordView,
} from "../shared/model";
import {
  api,
  request,
  Input,
  Select,
  fail,
  Primary,
  Dialog,
  go,
  useAction,
  type DocumentProps,
} from "./ui";
import { Pages } from "./pages";
import { Originals, importFiles, ImageDescriptions } from "./imports";
import { TermsForm } from "./detail";
const first: Party = {
  name: "",
  email: "",
  role: "signer",
  order: 1,
  otp: false,
};
function localTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
const line: Line = {
  name: "",
  price: "0",
  quantity: 1,
  period: "Once",
  discount: 0,
  tax: 0,
  included: true,
};
async function rotate(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.height;
  c.height = img.width;
  const ctx = c.getContext("2d");
  if (!ctx) throw Error("Canvas unavailable");
  ctx.translate(c.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(img, 0, 0);
  return c.toDataURL("image/jpeg", 0.94);
}
const bound = (v: number, max: number) =>
  Math.min(max, Math.max(0, Math.round(v * 200) / 200));
export function Studio({ data, doc, refresh }: DocumentProps) {
  const [d, set] = useState(doc.draft),
    [visual, editVisually] = useState(false),
    [reviewing, review] = useState(false),
    [tab, choose] = useState("Write"),
    [preview, view] = useState<Blob | null>(null),
    [problem, warn] = useState(""),
    [status, state] = useState("Saved"),
    [saved, announce] = useState("");
  const [count, pages] = useState(1),
    [zoom, scale] = useState(100),
    [codes, code] = useState<string[]>([]),
    [version, compare] = useState<RecordView>(),
    [selected, select] = useState(0);
  const { run, error, busy } = useAction();
  const path = "documents/" + doc.id,
    revision = useRef(doc.revision),
    persisted = useRef(d),
    current = useRef(d),
    pending = useRef(Promise.resolve()),
    input = useRef<HTMLTextAreaElement>(null),
    undo = useRef<Draft[]>([]),
    redo = useRef<Draft[]>([]);
  function change(partial: Partial<Draft>, track = true) {
    if (track) {
      undo.current = [...undo.current.slice(-39), current.current];
      redo.current = [];
    }
    const next = { ...current.current, ...partial };
    current.current = next;
    set(next);
    state("Unsaved");
    announce("");
  }
  function save() {
    const snapshot = current.current;
    const task = pending.current
      .catch(() => {})
      .then(async () => {
        if (persisted.current === snapshot) return;
        state("Saving…");
        try {
          const r = await api<{ revision: number }>(path + "/save", {
            draft: snapshot,
            revision: revision.current,
          });
          revision.current = r.revision;
          persisted.current = snapshot;
          if (snapshot === current.current) state("Saved");
        } catch (e) {
          state(fail(e));
          throw e;
        }
      });
    pending.current = task;
    return task;
  }
  const commitChanges = useEffectEvent(save);
  useEffect(() => {
    if (current.current !== d) return;
    const timer = setTimeout(() => void commitChanges().catch(() => {}), 600);
    function leave(e: BeforeUnloadEvent) {
      if (current.current !== persisted.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    addEventListener("beforeunload", leave);
    return () => {
      clearTimeout(timer);
      removeEventListener("beforeunload", leave);
    };
  }, [d]);
  useEffect(() => {
    const controller = new AbortController();
    const t = setTimeout(async () => {
      try {
        const blob = await (await request("preview", d)).blob();
        if (!controller.signal.aborted) {
          view(blob);
          warn("");
        }
      } catch (e) {
        if (!controller.signal.aborted) warn(fail(e));
      }
    }, 450);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [d]);
  function travel(back: boolean) {
    const a = back ? undo : redo,
      b = back ? redo : undo,
      prev = a.current.pop();
    if (prev) {
      b.current.push(d);
      change(prev, false);
    }
  }
  function insert(before: string, after = "", fallback = "") {
    const el = input.current,
      start = el?.selectionStart ?? d.body.length,
      end = el?.selectionEnd ?? start;
    const text = d.body.slice(start, end) || fallback;
    change({
      body: d.body.slice(0, start) + before + text + after + d.body.slice(end),
    });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(
        start + before.length,
        start + before.length + text.length,
      );
    });
  }
  const [importCount, refreshOriginals] = useState(0);
  const [asText, setAsText] = useState(false);
  const [retained, report] = useState("");
  async function imported(files: File[]) {
    report("");
    await save();
    try {
      const { patch, held } = await importFiles(
        doc.id,
        revision.current,
        d,
        files,
        asText,
      );
      if (held.length)
        report(
          "Original only · " +
            held.join(", ") +
            ". Detected protected or unsupported content, such as a signature, annotation or revision. No conversion was applied to these files.",
        );
      if (patch) {
        if (current.current !== d)
          throw Error(
            "The draft changed during import. Review the saved originals and retry.",
          );
        change(patch);
      }
    } finally {
      refreshOriginals((value) => value + 1);
    }
  }
  const parties = d.parties;
  const updateParty = (i: number, p: Partial<Party>) =>
    change({ parties: parties.map((a, j) => (j === i ? { ...a, ...p } : a)) });
  const updateLine = (i: number, p: Partial<Line>) =>
    change({ lines: d.lines.map((a, j) => (j === i ? { ...a, ...p } : a)) });
  function updateField(i: number, p: Partial<Field>, track = true) {
    change(
      {
        fields: current.current.fields.map((f, j) =>
          j === i ? { ...f, ...p } : f,
        ),
      },
      track,
    );
  }
  function move(i: number, x: number, y: number, track = true) {
    const f = d.fields[i];
    updateField(i, { x: bound(x, 1 - f.w), y: bound(y, 1 - f.h) }, track);
  }
  function drag(e: PointerEvent<HTMLButtonElement>, i: number) {
    const node = e.currentTarget;
    if (!node.parentElement) return;
    const box = node.parentElement.getBoundingClientRect(),
      src = d.fields[i],
      a = e.clientX,
      b = e.clientY;
    node.setPointerCapture(e.pointerId);
    select(i);
    choose("Fields");
    undo.current.push(d);
    redo.current = [];
    node.onpointermove = (ev) =>
      move(
        i,
        src.x + (ev.clientX - a) / box.width,
        src.y + (ev.clientY - b) / box.height,
        false,
      );
    node.onlostpointercapture = () => {
      node.onpointermove = null;
    };
  }
  function addField(type: Field["type"], copy?: Field) {
    const party = Math.max(
      0,
      d.parties.findIndex((p) => ["signer", "witness"].includes(p.role)),
    );
    const f = copy
      ? { ...copy, y: bound(copy.y + 0.06, 1 - copy.h) }
      : {
          type,
          page: 1,
          x: 0.12,
          y: 0.6 + (d.fields.length % 5) * 0.065,
          w: 0.26,
          h: 0.05,
          party,
          label: "",
          required: true,
          options: "",
          when: -1,
        };
    select(d.fields.length);
    change({ fields: [...d.fields, f] });
  }
  const f = d.fields[selected],
    approval = parties.some((p) => p.role === "approver");
  const vars = Array.from(
    new Set(
      [d.title, d.body, d.header, d.footer].join(" ").matchAll(/{{#?(\w+)}}/g),
    ),
  ).map((x) => x[1]);
  const lines = d.body.split("\n"),
    importedPages = lines
      .map((s, i) => ({ i, id: Number(s.match(/^\[page:(\d+)\]$/)?.[1]) }))
      .filter((p) => d.images[p.id]);
  const saveAsset = (kind: string) => {
    const name = prompt("Name this " + kind, d.title);
    if (name)
      void run(async () => {
        await api("assets", {
          kind,
          name,
          data:
            kind === "template"
              ? JSON.stringify({
                  ...d,
                  deliverAt: undefined,
                  parties: d.parties.map((p) => ({
                    ...p,
                    name: "",
                    email: "",
                  })),
                  variables: {},
                })
              : d.body.slice(
                  input.current?.selectionStart,
                  input.current?.selectionEnd,
                ) || d.body,
        });
        await refresh();
        announce("Saved to library");
      });
  };
  return (
    <section className={"studio " + (tab === "Preview" ? "viewonly" : "")}>
      <header className="top">
        <button
          type="button"
          className="icon"
          title="Save and close"
          onClick={() =>
            void run(async () => {
              await save();
              go("Documents");
            })
          }
        >
          <ArrowLeft />
        </button>
        <input
          className="title"
          aria-label="Document title"
          dir="auto"
          value={d.title}
          maxLength={140}
          onChange={(e) => change({ title: e.target.value })}
        />
        <small
          className={
            ["Saved", "Unsaved", "Saving…"].includes(status) ? "saved" : "error"
          }
        >
          {status}
        </small>
        <button
          type="button"
          className="icon"
          title="Undo"
          disabled={!undo.current.length}
          onClick={() => travel(true)}
        >
          <Undo2 />
        </button>
        <button
          type="button"
          className="icon"
          title="Redo"
          disabled={!redo.current.length}
          onClick={() => travel(false)}
        >
          <Redo2 />
        </button>
        <button
          type="button"
          className="icon"
          title="Version history"
          onClick={() =>
            void run(async () => {
              await save();
              compare(await api<RecordView>(path));
            })
          }
        >
          <History />
        </button>
        <Primary
          label={approval ? "Request approval" : "Send for signature"}
          busy={busy}
          icon={<ArrowRight />}
          action={() => {
            if (!parties.length) {
              change({ parties: [first] });
              choose("Recipients");
              return;
            }
            review(true);
          }}
        />
      </header>
      {reviewing && (
        <Review
          draft={d}
          codes={codes}
          mail={data.smtp}
          back={(tab) => {
            review(false);
            if (tab) choose(tab);
          }}
          send={async (digest) => {
            await save();
            await api(path + "/route", {
              revision: revision.current,
              reviewed: digest,
              codes: parties.map((_, i) => codes[i] || ""),
            });
            await refresh();
          }}
        />
      )}
      {error}
      {saved && <output>{saved}</output>}
      <nav className="tabs">
        {["Write", "Recipients", "Fields", "Pricing", "Terms", "Preview"].map(
          (t) => (
            <button
              type="button"
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                if (t === "Recipients" && !parties.length)
                  change({ parties: [first] });
                choose(t);
              }}
            >
              {t}
            </button>
          ),
        )}
      </nav>
      <section className="desk">
        <aside>
          <VStack gap={4}>
            {tab === "Write" && (
              <>
                <section className="flex">
                  <button
                    type="button"
                    className="secondary"
                    aria-pressed={visual}
                    onClick={() => editVisually(!visual)}
                  >
                    {visual ? "PDF preview" : "Visual editor"}
                  </button>
                  <Select
                    label="Document theme"
                    value={d.theme ?? "Classic"}
                    options={["Classic", "Maritime", "Graphite"]}
                    onChange={(theme) =>
                      change({ theme: theme as Draft["theme"] })
                    }
                  />
                </section>
                <section className="tools">
                  {(
                    [
                      ["Bold", Bold, "**", "**", "Important"],
                      ["Heading", Heading2, "\n## ", "", "Heading"],
                      [
                        "Table",
                        Table2,
                        "\n| Item | Details |\n| 1 | Description |\n",
                      ],
                      ["Columns", Columns2, "\nLeft column || Right column\n"],
                      ["Page break", FilePlus2, "\n---\n"],
                    ] as const
                  ).map(([label, Icon, start, end, text]) => (
                    <button
                      type="button"
                      className="icon"
                      key={label}
                      title={label}
                      onClick={() => insert(start, end, text)}
                    >
                      <Icon />
                    </button>
                  ))}
                  <label className="upload" title="Import PDF, Word or image">
                    <FileUp /> Import
                    <input
                      aria-label="Import files"
                      disabled={busy}
                      type="file"
                      multiple
                      accept="application/pdf,.docx,image/png,image/jpeg"
                      onChange={(e) => {
                        const files = Array.from(e.target.files || []);
                        e.target.value = "";
                        if (files.length) void run(() => imported(files));
                      }}
                    />
                  </label>
                </section>
                <textarea
                  ref={input}
                  aria-label="Document content"
                  dir="auto"
                  className="editor"
                  placeholder="Write your agreement here. Use ## for a heading, **bold** for emphasis or {{client}} for a variable."
                  value={d.body}
                  onChange={(e) => change({ body: e.target.value })}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    if (e.dataTransfer.files.length) {
                      e.preventDefault();
                      void run(() =>
                        imported(Array.from(e.dataTransfer.files)),
                      );
                    } else if (e.dataTransfer.getData("text/clause")) {
                      e.preventDefault();
                      insert(
                        "\n" + e.dataTransfer.getData("text/clause") + "\n",
                      );
                    }
                  }}
                />
                <small>
                  Imports save the original PDF or Word file for editors. Drafts
                  use PDF page images or Word paragraphs. Keep signed evidence
                  separate and check every page before sending.
                </small>
                <label>
                  <input
                    type="checkbox"
                    checked={asText}
                    onChange={(event) => setAsText(event.target.checked)}
                  />{" "}
                  Import editable PDF text without layout
                </label>
                {retained && <p role="status">{retained}</p>}
                <ImageDescriptions draft={d} change={change} />
                <Originals key={doc.id + ":" + importCount} id={doc.id} />
                <Negotiation
                  id={doc.id}
                  revision={revision.current}
                  getSelection={() => {
                    const start = input.current?.selectionStart ?? 0;
                    return {
                      start,
                      excerpt: d.body.slice(
                        start,
                        input.current?.selectionEnd ?? 0,
                      ),
                    };
                  }}
                  save={async () => {
                    await save();
                    return revision.current;
                  }}
                  accepted={(next, body) => {
                    if (
                      current.current !== persisted.current ||
                      revision.current + 1 !== next
                    ) {
                      throw new Error(
                        "Proposal saved remotely. Keep a copy of your unsaved edits and reopen this draft.",
                      );
                    }
                    change({ body });
                    revision.current = next;
                    persisted.current = current.current;
                    state("Saved");
                    announce("Proposal saved as version " + next);
                  }}
                />
                <Arrange body={d.body} onChange={(body) => change({ body })} />
                {importedPages.map(({ i, id }, n) => (
                  <section className="flex" key={i}>
                    <b>PDF page {n + 1}</b>
                    <button
                      type="button"
                      title="Rotate page"
                      onClick={() =>
                        void run(async () => {
                          const rotated = await rotate(d.images[id]);
                          if (current.current !== d)
                            throw Error(
                              "The draft changed. Try rotating again.",
                            );
                          const size = d.pageSizes?.[id];
                          change({
                            pageSizes: size
                              ? {
                                  ...d.pageSizes,
                                  [id]: {
                                    width: size.height,
                                    height: size.width,
                                  },
                                }
                              : d.pageSizes,
                            images: d.images.map((s, k) =>
                              k === id ? rotated : s,
                            ),
                          });
                        })
                      }
                    >
                      <RotateCw />
                    </button>
                    {[-1, 1].map((k) => (
                      <button
                        type="button"
                        key={k}
                        title={k === 1 ? "Move down" : "Move up"}
                        disabled={!importedPages[n + k]}
                        onClick={() => {
                          const j = importedPages[n + k].i;
                          [lines[i], lines[j]] = [lines[j], lines[i]];
                          change({ body: lines.join("\n") });
                        }}
                      >
                        {k === 1 ? <ArrowDown /> : <ArrowUp />}
                      </button>
                    ))}
                  </section>
                ))}
                {[...new Set(vars)].map((key) => (
                  <Input
                    key={key}
                    label={key}
                    value={d.variables[key] || ""}
                    onChange={(e) =>
                      change({
                        variables: { ...d.variables, [key]: e.target.value },
                      })
                    }
                  />
                ))}
                <section className="formgrid">
                  <Input
                    label="Page header"
                    value={d.header}
                    onChange={(e) => change({ header: e.target.value })}
                  />
                  <Input
                    label="Footer"
                    value={d.footer}
                    onChange={(e) => change({ footer: e.target.value })}
                  />
                </section>
                <section className="flex">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => saveAsset("template")}
                  >
                    <BookOpen /> Save template
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => saveAsset("clause")}
                  >
                    Save selection as clause
                  </button>
                </section>
                <ClauseDrafting
                  id={doc.id}
                  save={async () => {
                    await save();
                    return revision.current;
                  }}
                  append={(text) =>
                    change({
                      body: [d.body, text].filter(Boolean).join("\n\n"),
                    })
                  }
                  remaining={80000 - d.body.length - (d.body ? 2 : 0)}
                />
                {data.assets
                  .filter((a) => a.kind === "clause")
                  .map((a) => (
                    <button
                      type="button"
                      key={a.id}
                      className="row"
                      draggable
                      onDragStart={(e) =>
                        e.dataTransfer.setData("text/clause", a.data)
                      }
                      onClick={() => insert("\n" + a.data + "\n")}
                    >
                      {a.name}
                      <Plus />
                    </button>
                  ))}
              </>
            )}
            {tab === "Recipients" && (
              <>
                <Select
                  label="Signing policy"
                  value={d.assurance ?? "handoff"}
                  options={assurances.map((v) => [
                    v,
                    assuranceLabels[v] +
                      (data.signingPolicies.includes(v)
                        ? ""
                        : " · unavailable"),
                  ])}
                  onChange={(value) =>
                    change({ assurance: value as Assurance })
                  }
                />
                {!data.signingPolicies.includes(d.assurance ?? "handoff") && (
                  <p className="error" role="alert">
                    Choose a policy allowed by this installation.
                  </p>
                )}
                <small>
                  {privateDelivery(d)
                    ? d.assurance === "member"
                      ? "Only active workspace members can participate. Each needs an email link and a fresh code from their enrolled authenticator."
                      : "Recipients receive a link and a code in the same mailbox. This checks mailbox access only. Personal links stay hidden from the sender."
                    : d.assurance === "access"
                      ? "Provide each recipient’s code through a separate channel. The owner and document creator can retrieve the links."
                      : "The owner and document creator can retrieve personal links. Without a separate code, anyone holding a link can act."}
                </small>
                <h2>Signing order</h2>
                <Distribution
                  enabled={
                    d.assurance !== "access" &&
                    d.assurance !== "member" &&
                    parties.length === 1 &&
                    parties[0].role === "signer" &&
                    !codes[0]
                  }
                  id={doc.id}
                  existing={doc.formUrl}
                  save={async () => {
                    await save();
                    return revision.current;
                  }}
                />
                <p>
                  Approvers review first. Recipients at the same step can sign
                  together. Every mark appears on the signature page.
                </p>
                {parties.map((p, i) => (
                  <article className="recipient" key={String(i + 1)}>
                    <header>
                      <b>Recipient {i + 1}</b>
                      <button
                        type="button"
                        title="Remove recipient"
                        onClick={() => {
                          if (d.fields.length) {
                            announce("Remove assigned fields first");
                            return;
                          }
                          change({
                            parties: parties.filter((_, j) => i !== j),
                          });
                          code(codes.filter((_, j) => i !== j));
                        }}
                      >
                        <Trash2 />
                      </button>
                    </header>
                    <section className="formgrid">
                      <Input
                        label="Recipient name"
                        value={p.name}
                        onChange={(e) =>
                          updateParty(i, { name: e.target.value })
                        }
                      />
                      <Input
                        label="Recipient email"
                        type="email"
                        list="contacts"
                        value={p.email}
                        onChange={(e) => {
                          const email = e.target.value;
                          updateParty(i, {
                            email,
                            name:
                              data.assets.find(
                                (a) => a.kind === "contact" && a.data === email,
                              )?.name || p.name,
                          });
                        }}
                      />
                      <Select
                        label="Role"
                        options={[
                          "signer",
                          "approver",
                          "witness",
                          ...(data.smtp ? ["copy"] : []),
                        ]}
                        value={p.role}
                        onChange={(v) =>
                          updateParty(i, { role: v as Party["role"] })
                        }
                      />
                      <Input
                        label="Step"
                        type="number"
                        min={1}
                        max={30}
                        value={p.order}
                        onChange={(e) =>
                          updateParty(i, { order: +e.target.value })
                        }
                      />
                    </section>
                    {p.role !== "copy" && (
                      <details>
                        <summary>Recipient security</summary>
                        <Input
                          label="Access code · 6+ characters"
                          autoComplete="new-password"
                          maxLength={64}
                          value={codes[i] || ""}
                          type="password"
                          onChange={(e) => {
                            const arr = [...codes];
                            arr[i] = e.target.value;
                            code(arr);
                          }}
                        />
                        <small>
                          Share separately. Codes are set at send time and won’t
                          be saved with the draft.
                        </small>
                        {data.smtp && d.assurance !== "email" && (
                          <label className="check">
                            <input
                              type="checkbox"
                              checked={p.otp}
                              onChange={(e) =>
                                updateParty(i, { otp: e.target.checked })
                              }
                            />
                            Require email code
                          </label>
                        )}
                      </details>
                    )}
                  </article>
                ))}
                <datalist id="contacts">
                  {data.assets
                    .filter((a) => a.kind === "contact")
                    .map((a) => (
                      <option key={a.id} value={a.data}>
                        {a.name}
                      </option>
                    ))}
                </datalist>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => change({ parties: [...parties, first] })}
                >
                  <Plus /> Add recipient
                </button>
                <Input
                  label="Message to recipients"
                  value={d.note}
                  onChange={(e) => change({ note: e.target.value })}
                />
                {(d.deliverAt || (privateDelivery(d) && data.smtp)) && (
                  <>
                    <Input
                      label="Schedule first delivery · local time"
                      type="datetime-local"
                      value={localTime(d.deliverAt)}
                      onChange={(e) => {
                        const value = e.target.value;
                        if (!value) {
                          change({ deliverAt: undefined });
                          return;
                        }
                        const date = new Date(value);
                        if (
                          Number.isNaN(date.getTime()) ||
                          localTime(date.toISOString()) !== value
                        ) {
                          announce("Choose a valid local time.");
                          return;
                        }
                        change({ deliverAt: date.toISOString() });
                      }}
                    />
                    <small>
                      Leave blank to send immediately. Scheduled requests start
                      with the next worker run after this time. Expiry counts
                      from the planned start.
                    </small>
                    {d.deliverAt && (
                      <button
                        className="text"
                        type="button"
                        onClick={() => change({ deliverAt: undefined })}
                      >
                        Clear schedule
                      </button>
                    )}
                  </>
                )}
                <Input
                  label="Expires after (days)"
                  value={d.days}
                  type="number"
                  onChange={(e) => change({ days: +e.target.value })}
                />
                {data.smtp ? (
                  <Input
                    label="Reminder interval (days, 0 for none)"
                    value={d.remind}
                    type="number"
                    onChange={(e) => change({ remind: +e.target.value })}
                  />
                ) : (
                  <p>
                    Manual delivery is on. You’ll get a private link for each
                    active recipient.
                  </p>
                )}
              </>
            )}
            {tab === "Fields" && (
              <>
                <h2>Place fields</h2>
                <p>
                  Drag a field on the page or use the arrow keys. A signature
                  page is included automatically.
                </p>
                <section className="flex">
                  {types.map((t) => (
                    <button
                      type="button"
                      className="secondary"
                      key={t}
                      onClick={() => addField(t)}
                    >
                      {t}
                    </button>
                  ))}
                </section>
                {f && (
                  <>
                    <Select
                      label="Selected field"
                      value={String(selected)}
                      options={d.fields.map((a, i) => [
                        String(i),
                        i + 1 + " · " + a.type,
                      ])}
                      onChange={(s) => select(+s)}
                    />
                    <Select
                      label="Assign to"
                      options={parties
                        .map(
                          (p, i) =>
                            [String(i), p.name || "Recipient " + (i + 1)] as [
                              string,
                              string,
                            ],
                        )
                        .filter(([i]) =>
                          ["signer", "witness"].includes(parties[+i].role),
                        )}
                      value={String(f.party)}
                      onChange={(s) => updateField(selected, { party: +s })}
                    />
                    <section className="formgrid">
                      <Input
                        label="Label"
                        value={f.label}
                        onChange={(e) =>
                          updateField(selected, { label: e.target.value })
                        }
                      />
                      <Input
                        label="Page"
                        value={f.page}
                        min={1}
                        max={count}
                        type="number"
                        onChange={(e) =>
                          updateField(selected, { page: +e.target.value })
                        }
                      />
                      {(["x", "y", "w", "h"] as const).map((k) => (
                        <Input
                          key={k}
                          type="number"
                          step=".5"
                          min={0}
                          max={100}
                          label={
                            { x: "Left", y: "Top", w: "Width", h: "Height" }[
                              k
                            ] + " (%)"
                          }
                          value={Number((f[k] * 100).toFixed(2))}
                          onChange={(e) =>
                            updateField(selected, {
                              [k]: +e.target.value / 100,
                            })
                          }
                        />
                      ))}
                    </section>
                    {["dropdown", "radio"].includes(f.type) && (
                      <Input
                        label="Options, separated by commas"
                        value={f.options}
                        onChange={(e) =>
                          updateField(selected, { options: e.target.value })
                        }
                      />
                    )}
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={f.required}
                        onChange={(e) =>
                          updateField(selected, { required: e.target.checked })
                        }
                      />
                      Required
                    </label>
                    <Select
                      label="Show when"
                      value={String(f.when)}
                      options={[
                        ["-1", "Always"],
                        ...d.fields.flatMap((a, i) =>
                          a.type === "checkbox" &&
                          i < selected &&
                          a.party === f.party
                            ? [
                                [
                                  String(i),
                                  "Checkbox " + (i + 1) + " is ticked",
                                ] as [string, string],
                              ]
                            : [],
                        ),
                      ]}
                      onChange={(s) => updateField(selected, { when: +s })}
                    />
                    <section className="flex">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => addField(f.type, f)}
                      >
                        <Copy />
                        Duplicate
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          change({
                            fields: d.fields
                              .filter((_, i) => i !== selected)
                              .map((a) => ({
                                ...a,
                                when:
                                  a.when === selected
                                    ? -1
                                    : a.when > selected
                                      ? a.when - 1
                                      : a.when,
                              })),
                          });
                          select(0);
                        }}
                      >
                        Remove
                      </button>
                    </section>
                  </>
                )}
              </>
            )}
            {tab === "Pricing" && (
              <>
                <h2>Pricing schedule</h2>
                <p>
                  Included items appear below the document. Change currency in
                  Terms.
                </p>
                {d.lines.map((l, i) => (
                  <article className="recipient" key={String(i + 1)}>
                    <header>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={l.included}
                          onChange={(e) =>
                            updateLine(i, { included: e.target.checked })
                          }
                        />{" "}
                        Include
                      </label>
                      <button
                        type="button"
                        title="Remove item"
                        onClick={() =>
                          change({ lines: d.lines.filter((_, j) => i !== j) })
                        }
                      >
                        <Trash2 />
                      </button>
                    </header>
                    <Input
                      label="Item"
                      value={l.name}
                      onChange={(e) => updateLine(i, { name: e.target.value })}
                    />
                    <section className="formgrid">
                      {(["quantity", "price", "tax", "discount"] as const).map(
                        (k) => (
                          <Input
                            key={k}
                            label={
                              k + (["tax", "discount"].includes(k) ? " %" : "")
                            }
                            type="number"
                            min={k === "quantity" ? 1 : 0}
                            step={
                              k === "price"
                                ? 10 ** -precision(d.terms.currency)
                                : 1
                            }
                            value={l[k]}
                            onChange={(e) =>
                              updateLine(i, {
                                [k]:
                                  k === "price"
                                    ? e.target.value
                                    : +e.target.value,
                              })
                            }
                          />
                        ),
                      )}
                    </section>
                    <Select
                      label="Frequency"
                      value={l.period}
                      options={["Once", "Monthly", "Annually"]}
                      onChange={(v) =>
                        updateLine(i, { period: v as Line["period"] })
                      }
                    />
                    <b>
                      {d.terms.currency}{" "}
                      {validAmount(l.price, d.terms.currency) &&
                      [l.quantity, l.tax, l.discount].every(Number.isInteger)
                        ? amount(price(l, d.terms.currency), d.terms.currency)
                        : "Check figures"}
                    </b>
                  </article>
                ))}
                <button
                  type="button"
                  className="secondary"
                  onClick={() => change({ lines: [...d.lines, line] })}
                >
                  <Plus /> Add line item
                </button>
                {!!d.lines.length &&
                  d.lines.every(
                    (l) =>
                      lineSchema.safeParse(l).success &&
                      validAmount(l.price, d.terms.currency),
                  ) && (
                    <section>
                      <h3>Contract value</h3>
                      {(
                        [
                          ["Once", "once"],
                          ["Monthly", "monthly"],
                          ["Annually", "annually"],
                          ["Annual recurring", "annualRecurring"],
                          ["First year", "firstYear"],
                        ] as const
                      ).map(([label, key]) => (
                        <p className="line" key={key}>
                          {label}
                          <b>
                            {d.terms.currency}{" "}
                            {amount(totals(d)[key], d.terms.currency)}
                          </b>
                        </p>
                      ))}
                      <small>
                        First year includes setup, 12 monthly payments and one
                        annual payment. Excluded items are omitted.
                      </small>
                    </section>
                  )}
              </>
            )}
            {tab === "Terms" && (
              <>
                <h2>Agreement details</h2>
                <TermsForm
                  terms={d.terms}
                  update={(terms) => change({ terms })}
                />
              </>
            )}
          </VStack>
        </aside>
        <article className="sheets">
          <section className="zoom">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={zoom <= 60}
              onClick={() => scale(zoom - 20)}
            >
              −
            </button>
            {zoom}%
            <button
              type="button"
              aria-label="Zoom in"
              disabled={zoom >= 180}
              onClick={() => scale(zoom + 20)}
            >
              +
            </button>
          </section>
          {visual && tab === "Write" ? (
            <Visual draft={d} update={(body) => change({ body })} zoom={zoom} />
          ) : problem ? (
            <p className="error">{problem}</p>
          ) : (
            <section style={{ width: zoom + "%" }}>
              <Pages
                file={preview}
                ready={pages}
                overlay={(n) =>
                  d.fields.map(
                    (field, i) =>
                      n === field.page && (
                        <button
                          type="button"
                          key={String(i + 1)}
                          className="field"
                          aria-pressed={selected === i}
                          style={{
                            top: field.y * 100 + "%",
                            left: field.x * 100 + "%",
                            width: field.w * 100 + "%",
                            height: field.h * 100 + "%",
                          }}
                          onPointerDown={(e) => drag(e, i)}
                          onClick={() => {
                            choose("Fields");
                            select(i);
                          }}
                          onKeyDown={(e) => {
                            if (e.key.startsWith("Arrow")) {
                              e.preventDefault();
                              move(
                                i,
                                field.x +
                                  (e.key === "ArrowLeft"
                                    ? -0.005
                                    : e.key === "ArrowRight"
                                      ? 0.005
                                      : 0),
                                field.y +
                                  (e.key === "ArrowUp"
                                    ? -0.005
                                    : e.key === "ArrowDown"
                                      ? 0.005
                                      : 0),
                              );
                            }
                          }}
                        >
                          {field.label || field.type}
                        </button>
                      ),
                  )
                }
              />
            </section>
          )}
        </article>
      </section>
      {version && (
        <Dialog title="Version history" close={() => compare(undefined)}>
          <VStack gap={3}>
            <Select
              label="Version"
              value={String(
                version.versions.find((v) => v.revision === version.revision)
                  ?.revision,
              )}
              options={version.versions.map((v) => [
                String(v.revision),
                "v" +
                  v.revision +
                  " · " +
                  (v.label ? v.label + " · " : "") +
                  new Date(v.at).toLocaleString(),
              ])}
              onChange={(v) =>
                void run(async () => {
                  const doc = await api<RecordView>(path + "?revision=" + v);
                  compare((active) =>
                    active ? { ...doc, revision: +v } : active,
                  );
                })
              }
            />
            {!version.versions.find((v) => v.revision === version.revision)
              ?.label && (
              <form
                key={version.revision}
                className="inline"
                onSubmit={(event) => {
                  event.preventDefault();
                  const label = new FormData(event.currentTarget).get("name");
                  const selected = version.revision;
                  void run(async () => {
                    const named = await api<{ label: string }>(
                      path + "/name-version",
                      { label, revision: selected },
                    );
                    compare((active) =>
                      active
                        ? {
                            ...active,
                            versions: active.versions.map((v) =>
                              v.revision === selected
                                ? { ...v, label: named.label }
                                : v,
                            ),
                          }
                        : active,
                    );
                  });
                }}
              >
                <Input
                  label="Version name"
                  name="name"
                  maxLength={80}
                  required
                />
                <Primary submit busy={busy} label="Name version" />
              </form>
            )}
            {error}
            <Redline
              key={version.revision}
              before={version.draft.body}
              body={d.body}
              disabled={busy}
              apply={(diff, index) =>
                change({
                  body: revertChange(current.current.body, diff, index),
                })
              }
            />
            <h3>Selected text · {version.draft.title}</h3>
            <pre>{version.draft.body}</pre>
            <h3>Current text</h3>
            <pre>{d.body}</pre>
            <Primary
              label="Restore as draft"
              disabled={busy}
              action={() => {
                change(version.draft);
                compare(undefined);
              }}
            />
          </VStack>
        </Dialog>
      )}
    </section>
  );
}
