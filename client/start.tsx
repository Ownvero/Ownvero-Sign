import { currencies, precision } from "../shared/model";
import { useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  FilePenLine,
  FileSignature,
  ShieldCheck,
  PenLine,
} from "lucide-react";
import { templates, pricing } from "./templates";
import {
  api,
  date,
  Dialog,
  Input,
  Primary,
  Select,
  useAction,
  type ViewProps,
} from "./ui";
import { draftSchema, compile } from "../shared/model";
import { priorities } from "../shared/readiness";

const labels: Record<string, string> = {
  provider: "Your business",
  client: "Client or counterparty",
  days: "Days",
  start: "Start date",
  delivery: "Delivery date",
  position: "Job title",
  date: "Date",
  site: "Project site",
  variation: "Change to the work",
  address: "Property address",
  condition: "Condition",
  action: "Action needed",
  criteria: "Review criteria",
  reviewDays: "Review period in days",
  reference: "Reference number and title",
  agreement: "Governing agreement",
  contact: "Responsible contact and address",
  campaign: "Campaign name",
  rights: "Permitted use, territory and duration",
  section: "Clause number and title",
  replacement: "Replacement wording",
  end: "New end date",
  charges: "Renewal charges and payment schedule",
  notice: "Advance review period in days",
  validUntil: "Quotation valid through",
  goods: "Goods to supply",
  specification: "Specification and quality standard",
};
const durations = ["days", "reviewDays", "notice"];
const dates = ["date", "start", "delivery", "end", "validUntil"];
export function Starter({
  data,
  open,
  initial,
  close,
}: Pick<ViewProps, "data" | "open"> & { initial: number; close: () => void }) {
  const [index, pick] = useState(initial),
    template = templates[index];
  const [name, signer] = useState(""),
    [email, address] = useState(""),
    [values, enter] = useState<Record<string, string>>({
      provider: data.user.workspace,
    }),
    [scope, detail] = useState(""),
    [fee, quote] = useState(""),
    [currency, pay] = useState("GBP"),
    [reviewer, approve] = useState("");
  const { run, busy, error } = useAction();
  const variables = Array.from(
    new Set(Array.from(template.body.matchAll(/{{(\w+)}}/g), (m) => m[1])),
  );
  const client = values.client?.trim() || name.trim();
  const params = Object.fromEntries(
    variables.map((k) => [
      k,
      k === "client" ? client : values[k]?.trim() || "",
    ]),
  );
  const sales = pricing[template.title];
  const owner = data.members.find((m) => m.id === reviewer);
  const body = sales?.scope
    ? template.body.replace(
        "\n\n## ",
        () => (scope.trim() ? "\n\n" + scope.trim() : "") + "\n\n## ",
      )
    : template.body;
  const proposal = {
    ...template,
    body,
    variables: params,
    title: template.title + (client ? " · " + client : ""),
  };
  const text = compile(proposal);
  function create() {
    void run(async () => {
      if (owner?.email.toLowerCase() === email.toLowerCase())
        throw Error(
          "Choose a reviewer with a different email from the signer.",
        );
      if (variables.some((k) => !params[k]) || (sales?.scope && !scope.trim()))
        throw Error("Complete all required fields.");
      const finish = params.end || params.delivery;
      if (params.start && finish && finish < params.start)
        throw Error("The end or delivery date must follow the start date.");
      if (params.validUntil && params.delivery < params.validUntil)
        throw Error(
          "Choose a delivery date on or after the quotation deadline.",
        );
      const options = { order: 1, otp: data.smtp };
      const result = draftSchema.safeParse({
        ...proposal,
        assurance:
          data.smtp && data.signingPolicies.includes("email")
            ? "email"
            : data.signingPolicies[0],
        terms: {
          ...template.terms,
          effective: params.start || "",
          end: params.end || "",
          notice: params.notice ? Number(params.notice) : template.terms.notice,
          counterparty: client,
          value: sales ? fee : "",
          currency,
        },
        lines:
          sales && fee
            ? [
                {
                  name: sales.label,
                  price: fee,
                  quantity: 1,
                  tax: 0,
                  discount: 0,
                  included: true,
                  period: "Once",
                },
              ]
            : [],
        parties: [
          ...(owner
            ? [
                {
                  ...options,
                  name: owner.name,
                  email: owner.email,
                  role: "approver",
                },
              ]
            : []),
          { ...options, name, email, role: "signer" },
        ],
      });
      if (!result.success)
        throw Error(
          "Check the names, email and fee. Use the correct decimal places for this currency.",
        );
      const record = await api<{ id: string }>("documents", {
        draft: result.data,
      });
      open(record.id);
    });
  }
  return (
    <Dialog
      title="Prepare an agreement"
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        className="prepare"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <VStack gap={3}>
          <Select
            label="Starting point"
            options={templates.map((t, i) => [String(i), t.title])}
            value={String(index)}
            onChange={(i) => {
              if (+i !== index) {
                pick(+i);
                detail("");
                quote("");
                enter({
                  provider: values.provider,
                  client: values.client || "",
                });
              }
            }}
          />
          <section className="formgrid">
            <Input
              label="Signer’s name"
              name="signer"
              required
              maxLength={90}
              value={name}
              onChange={(e) => signer(e.target.value)}
            />
            <Input
              label="Signer’s email"
              type="email"
              name="email"
              required
              maxLength={200}
              value={email}
              list="people"
              onChange={(e) => {
                address(e.target.value);
                const c = data.assets.find(
                  (a) => a.kind === "contact" && a.data === e.target.value,
                );
                if (c) signer(c.name);
              }}
            />
            <datalist id="people">
              {data.assets
                .filter((a) => a.kind === "contact")
                .map((c) => (
                  <option key={c.id} value={c.data}>
                    {c.name}
                  </option>
                ))}
            </datalist>
            {variables.map((k) => (
              <Input
                key={k}
                label={
                  k === "days"
                    ? index === 4
                      ? "Inspection period in days"
                      : "Payment terms in days"
                    : labels[k] || k
                }
                type={
                  durations.includes(k)
                    ? "number"
                    : dates.includes(k)
                      ? "date"
                      : "text"
                }
                min={durations.includes(k) ? 1 : undefined}
                max={durations.includes(k) ? 3650 : undefined}
                maxLength={k === "client" ? 80 : 160}
                required={k !== "client"}
                placeholder={
                  k === "client" ? name || "Defaults to the signer" : undefined
                }
                value={values[k] || ""}
                onChange={(e) => enter({ ...values, [k]: e.target.value })}
              />
            ))}
          </section>
          {sales && (
            <>
              {sales.scope && (
                <label className="input">
                  {sales.scope}
                  <textarea
                    rows={3}
                    required
                    maxLength={1800}
                    value={scope}
                    placeholder="What will be delivered, and by when?"
                    onChange={(e) => detail(e.target.value)}
                  />
                </label>
              )}
              <section className="formgrid">
                <Input
                  label={sales.label + (sales.required ? "" : " (optional)")}
                  required={sales.required}
                  placeholder="0.00"
                  inputMode="decimal"
                  pattern={
                    precision(currency)
                      ? "[0-9]{1,10}([.][0-9]{1," + precision(currency) + "})?"
                      : "[0-9]{1,10}"
                  }
                  value={fee}
                  onChange={(e) => quote(e.target.value)}
                />
                <Select
                  label="Currency"
                  options={[...currencies]}
                  value={currency}
                  onChange={pay}
                />
              </section>
            </>
          )}
          <Select
            label="Who approves before signing?"
            options={[
              ["", "No internal approval"],
              ...data.members
                .filter((m) => !m.suspended)
                .map(
                  (m) => [m.id, m.name + " · " + m.email] as [string, string],
                ),
            ]}
            value={reviewer}
            onChange={approve}
          />
          {error}
          <section className="flex">
            <Primary
              label="Open editable draft"
              icon={<ArrowRight />}
              submit
              busy={busy}
            />
            <small>Nothing will be sent.</small>
          </section>
        </VStack>
        <section className="draft-glimpse">
          <section>
            <b>{template.header}</b>
            <h2>{text.title}</h2>
            {text.body
              .split("\n")
              .filter(Boolean)
              .map((s, i) =>
                s.startsWith("## ") ? (
                  <h3 key={String(i + 1)}>{s.slice(3)}</h3>
                ) : (
                  <p key={String(i + 1)}>
                    {s
                      .split(/({{\w+}})/)
                      .map((v, j) =>
                        v.startsWith("{{") ? (
                          <mark key={String(j + 1)}>
                            {labels[v.slice(2, -2)]}
                          </mark>
                        ) : (
                          v
                        ),
                      )}
                  </p>
                ),
              )}
            {sales && fee && (
              <h3>
                {sales.label} · {currency} {fee}
              </h3>
            )}
            <footer>
              <PenLine /> {name || "Signature"} · Closing page
            </footer>
          </section>
          <small>
            Unreviewed starting point. Check the wording, parties and full PDF
            before sharing. Seek legal review where needed.
          </small>
        </section>
      </form>
    </Dialog>
  );
}
export function Welcome({
  data,
  guide,
  blank,
}: {
  data: ViewProps["data"];
  guide: () => void;
  blank: () => void;
}) {
  return (
    <section className="welcome">
      <section>
        <small>
          <FileSignature /> Getting started
        </small>
        <h2>Prepare your first agreement</h2>
        <p>
          Tell Ownvero Sign who’s signing and what you’ve agreed. You’ll get an
          editable draft with the details filled in.
        </p>
        <section className="flex">
          <Primary
            label="Guide me through it"
            icon={<ArrowRight />}
            action={guide}
          />
          <button type="button" className="text" onClick={blank}>
            Start blank or import
          </button>
        </section>
      </section>
      <aside aria-label="First agreement checklist">
        <p>
          <CheckCircle2 />
          <strong>{data.user.workspace} is ready</strong>
        </p>
        <p>
          <FilePenLine /> Review the terms and recipients
        </p>
        <p>
          <ShieldCheck /> Lock the PDF and share privately
        </p>
      </aside>
    </section>
  );
}
export function NextActions({
  data,
  open,
  guide,
}: Pick<ViewProps, "data" | "open"> & { guide: () => void }) {
  const local = new Date(),
    today = new Date(local.getTime() - local.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10);
  const [expanded, more] = useState(false);
  const list = priorities(data.documents, data.tasks, today).filter(
    (a) =>
      data.user.role !== "viewer" ||
      !["Ready to send", "Draft"].includes(a.kind),
  );
  return (
    <section className="now">
      <header className="line">
        <h2>Next actions</h2>
        {data.user.role !== "viewer" && (
          <button type="button" className="text" onClick={guide}>
            Guided draft <ArrowUpRight />
          </button>
        )}
      </header>
      {!list.length ? (
        <p className="flex">
          <Check /> No unfinished drafts, pending releases or deadlines in the
          next 14 days.
        </p>
      ) : (
        list.slice(0, expanded ? undefined : 3).map((v) => (
          <button
            type="button"
            className="action-row"
            data-urgent={v.priority === 0}
            onClick={() => open(v.doc)}
            key={v.key}
          >
            {v.kind === "Draft" ? (
              <FilePenLine />
            ) : v.kind === "Ready to send" ? (
              <FileSignature />
            ) : (
              <CalendarClock />
            )}
            <b>{v.kind}</b>
            <section>
              <strong>{v.title}</strong>
              <small>{v.hint}</small>
            </section>
            {v.due ? <time>{date(v.due)}</time> : <span />}
            <ChevronRight />
          </button>
        ))
      )}
      {list.length > 3 && (
        <button className="text" type="button" onClick={() => more(!expanded)}>
          {expanded ? "Show less" : "Show all " + list.length + " actions"}
        </button>
      )}
    </section>
  );
}
