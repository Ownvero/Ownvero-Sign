import { useEffectEvent, useState, useRef, useEffect } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { CheckCircle2, Download, LockKeyhole } from "lucide-react";
import { consent, type Field } from "../shared/model";
import { Brand, Primary, Input, api, request, Select, useAction } from "./ui";
import { imageFile, Pages } from "./pages";
import { saveFile, sha256 } from "./download";
import { requiredAnswers } from "../shared/readiness";
interface Receipt {
  download?: string;
  fingerprint?: string;
}
function jump(id: string) {
  const area = document.getElementById(id);
  if (!area) return;
  area.scrollIntoView({ block: "center" });
  const target = area.querySelector<HTMLElement>("input,select,canvas") || area;
  target.focus({ preventScroll: true });
}
interface Challenge {
  otp: boolean;
  code: boolean;
  authenticator: boolean;
}
interface Review {
  factor?: string;
  name: string;
  role: string;
  title: string;
  digest: string;
  fields: (Field & { index: number })[];
  note: string;
}
function Draw({ save }: { save: (image: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    writing = useRef(false);
  return (
    <>
      <canvas
        className="pad"
        ref={canvas}
        width="640"
        height="200"
        aria-label="Draw signature"
        onPointerDown={(e) => {
          const c = e.currentTarget;
          c.setPointerCapture(e.pointerId);
          writing.current = true;
          const ctx = c.getContext("2d");
          if (!ctx) return;
          ctx.lineWidth = 3;
          ctx.lineCap = "round";
          ctx.strokeStyle = "#102c32";
          ctx.beginPath();
          ctx.moveTo(
            (e.nativeEvent.offsetX * 640) / c.clientWidth,
            (e.nativeEvent.offsetY * 200) / c.clientHeight,
          );
        }}
        onPointerMove={(e) => {
          if (!writing.current) return;
          const c = e.currentTarget,
            ctx = c.getContext("2d");
          if (!ctx) return;
          ctx.lineTo(
            (e.nativeEvent.offsetX * 640) / c.clientWidth,
            (e.nativeEvent.offsetY * 200) / c.clientHeight,
          );
          ctx.stroke();
        }}
        onPointerUp={(e) => {
          writing.current = false;
          save(e.currentTarget.toDataURL());
        }}
      />
      <button
        type="button"
        className="text"
        onClick={() => {
          canvas.current?.getContext("2d")?.clearRect(0, 0, 640, 200);
          save("");
        }}
      >
        Clear drawing
      </button>
    </>
  );
}
export function Signing({ token }: { token: string }) {
  const { error, run, busy } = useAction();
  const [challenge, set] = useState<Challenge>(),
    [authenticator, auth] = useState(""),
    [code, c] = useState(""),
    [otp, o] = useState(""),
    [sent, notify] = useState(false);
  const [file, pdf] = useState<Blob | null>(null),
    [info, show] = useState<Review>(),
    [done, finish] = useState(""),
    [copy, receipt] = useState<Receipt>(),
    [saved, savedCopy] = useState(false),
    [ready, pages] = useState(0);
  const [mark, sign] = useState(""),
    [mode, select] = useState("Type"),
    [ok, consented] = useState(false),
    [answers, fill] = useState<Record<number, string>>({});
  const credentials = { token, code, otp, factor: info?.factor };
  async function open() {
    const data = await api<Review>("recipient/open", {
      ...credentials,
      authenticator,
    });
    const blob = await (
      await request("recipient/file", { ...credentials, factor: data.factor })
    ).blob();
    const digest = await sha256(await blob.arrayBuffer());
    if (digest !== data.digest) throw Error("File integrity check failed");
    pdf(blob);
    show(data);
  }
  const firstOpen = useEffectEvent(open);
  useEffect(() => {
    void run(async () => {
      const check = await api<Challenge>("recipient/challenge", { token });
      if (check.otp || check.code || check.authenticator) set(check);
      else await firstOpen();
    });
  }, [token, run]);
  useEffect(() => {
    if (done) {
      history.replaceState(null, "", location.pathname + "#/completed");
      window.scrollTo(0, 0);
    }
  }, [done]);
  const review = info?.role === "approver";
  const fields =
    info?.fields.filter((f) => f.when === -1 || answers[f.when] === "true") ||
    [];
  const missing = requiredAnswers(fields, answers);
  const remaining = missing.length + Number(!mark.trim()) + Number(!ok);
  return (
    <article className="ceremony">
      <header className="top">
        <Brand />
        {info && !done && remaining > 0 ? (
          <button
            type="button"
            className="secondary"
            onClick={() =>
              jump(
                missing.length
                  ? "answer-" + missing[0]
                  : !mark.trim()
                    ? "sign-mark"
                    : "consent",
              )
            }
          >
            Next · {remaining} remaining
          </button>
        ) : (
          <small>
            <LockKeyhole /> Personal link
          </small>
        )}
      </header>
      {done ? (
        <section className="success">
          <CheckCircle2 />
          <h1>{done}</h1>
          {copy?.download && !saved ? (
            <VStack gap={4}>
              <p>
                Everyone has signed. Your one-time download is available for ten
                minutes. Save it before you leave this page.
              </p>
              {error}
              <Primary
                label="Save signed PDF"
                busy={busy}
                action={() =>
                  void run(async () => {
                    const blob = await (
                      await request("recipient/copy", { ticket: copy.download })
                    ).blob();
                    if (
                      (await sha256(await blob.arrayBuffer())) !==
                      copy.fingerprint
                    )
                      throw Error(
                        "This copy failed its integrity check. Ask the sender for a new one.",
                      );
                    saveFile(blob, "signed-agreement.pdf");
                    savedCopy(true);
                    receipt(undefined);
                  })
                }
              />
              <small>If the download fails, ask the sender for a copy.</small>
            </VStack>
          ) : (
            <>
              {saved && <output>Signed copy saved</output>}
              <p>You can close this window.</p>
            </>
          )}
        </section>
      ) : !info ? (
        <section className="gate">
          <VStack gap={4}>
            <h1>{challenge ? "Confirm access" : "Review document"}</h1>
            {error}
            {challenge?.code && (
              <Input
                label="Access code"
                type="password"
                value={code}
                onChange={(e) => c(e.target.value)}
              />
            )}
            {challenge?.otp && (
              <>
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    void run(async () => {
                      await api("recipient/otp", { token });
                      notify(true);
                    })
                  }
                >
                  {sent ? "Request a new code" : "Email me a code"}
                </button>
                <Input
                  label="Email code"
                  value={otp}
                  onChange={(e) => o(e.target.value)}
                />
              </>
            )}
            {challenge?.authenticator && (
              <>
                <Input
                  label="Authenticator code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={6}
                  value={authenticator}
                  onChange={(e) => auth(e.target.value)}
                />
                <small>
                  Use a fresh code from your workspace authenticator. Complete
                  your review within ten minutes.
                </small>
              </>
            )}
            {challenge && (
              <Primary
                label="View document"
                busy={busy}
                action={() => void run(open)}
              />
            )}
          </VStack>
        </section>
      ) : (
        <section className="review">
          <article className="sheets">
            <Pages
              file={file}
              ready={pages}
              overlay={(page) =>
                fields
                  .filter((f) => f.page === page)
                  .map((f) => (
                    <button
                      type="button"
                      className="field recipient-spot"
                      aria-label={"Go to " + (f.label || f.type)}
                      onClick={() =>
                        jump(
                          f.type === "signature"
                            ? "sign-mark"
                            : "answer-" + f.index,
                        )
                      }
                      key={f.index}
                      style={{
                        top: f.y * 100 + "%",
                        left: f.x * 100 + "%",
                        width: f.w * 100 + "%",
                        height: f.h * 100 + "%",
                      }}
                    >
                      {f.label || f.type}
                    </button>
                  ))
              }
            />
          </article>
          <aside>
            <VStack gap={4}>
              <h2>{info.title}</h2>
              <p>
                For {info.name} · {info.role}
              </p>
              {info.note && <p>{info.note}</p>}
              <button
                type="button"
                className="text"
                onClick={() => {
                  const a = document.createElement("a");
                  if (!file) return;
                  a.href = URL.createObjectURL(file);
                  a.download = "review.pdf";
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                }}
              >
                <Download />
                Download for review
              </button>
              <details>
                <summary>SHA-256 fingerprint</summary>
                <code>{info.digest}</code>
              </details>
              {fields
                .filter((f) => f.type !== "signature")
                .map((f) => {
                  const key = f.index,
                    value = answers[key] || "",
                    label =
                      (f.label || f.type) +
                      " · p. " +
                      f.page +
                      (f.required ? " *" : ""),
                    change = (v: string) =>
                      fill((old) => ({ ...old, [key]: v })),
                    options = f.options.split(",").map((s) => s.trim());
                  return (
                    <section key={key} id={"answer-" + key}>
                      {f.type === "checkbox" ? (
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={value === "true"}
                            onChange={(e) => change(String(e.target.checked))}
                          />
                          {label}
                        </label>
                      ) : f.type === "dropdown" ? (
                        <Select
                          label={label}
                          value={value}
                          onChange={change}
                          options={["", ...options]}
                        />
                      ) : f.type === "radio" ? (
                        <fieldset>
                          <legend>{label}</legend>
                          {options.map((o) => (
                            <label className="check" key={o}>
                              <input
                                type="radio"
                                checked={o === value}
                                onChange={() => change(o)}
                              />
                              {o}
                            </label>
                          ))}
                        </fieldset>
                      ) : f.type === "attachment" ? (
                        <Input
                          label={label + " · PNG or JPEG"}
                          type="file"
                          accept="image/png,image/jpeg"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file)
                              void run(async () =>
                                change(await imageFile(file)),
                              );
                          }}
                        />
                      ) : (
                        <Input
                          label={label}
                          maxLength={160}
                          type={
                            ["number", "date"].includes(f.type)
                              ? f.type
                              : "text"
                          }
                          value={value}
                          onChange={(e) => change(e.target.value)}
                        />
                      )}
                    </section>
                  );
                })}
              <section id="sign-mark">
                <VStack gap={3}>
                  <h2>{review ? "Your approval" : "Your signature"}</h2>
                  {!review && (
                    <nav className="tabs">
                      {["Type", "Draw", "Upload"].map((m) => (
                        <button
                          type="button"
                          key={m}
                          aria-pressed={m === mode}
                          onClick={() => {
                            select(m);
                            sign("");
                          }}
                        >
                          {m}
                        </button>
                      ))}
                    </nav>
                  )}
                  {mode === "Type" ? (
                    <>
                      <Input
                        label="Your full name"
                        maxLength={90}
                        value={mark}
                        onChange={(e) => sign(e.target.value)}
                      />
                      {mark && <em className="signature">{mark}</em>}
                    </>
                  ) : mode === "Draw" ? (
                    <Draw save={sign} />
                  ) : (
                    <>
                      <Input
                        label="Signature image"
                        type="file"
                        accept="image/png,image/jpeg"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file)
                            void run(async () => sign(await imageFile(file)));
                        }}
                      />
                      {mark && (
                        <img className="pad" src={mark} alt="Signature" />
                      )}
                    </>
                  )}
                </VStack>
              </section>
              <label className="check">
                <input
                  id="consent"
                  type="checkbox"
                  checked={ok}
                  onChange={(e) => consented(e.target.checked)}
                />
                {consent}
              </label>
              {error}
              <Primary
                label={review ? "Approve document" : "Sign document"}
                disabled={!ready || remaining > 0}
                busy={busy}
                action={() =>
                  void run(async () => {
                    const result = await api<Receipt>("recipient/act", {
                      ...credentials,
                      digest: info.digest,
                      mark,
                      consent,
                      answers: Object.fromEntries(
                        fields
                          .filter((f) => answers[f.index] !== undefined)
                          .map((f) => [f.index, answers[f.index]]),
                      ),
                    });
                    receipt(result);
                    finish(review ? "Approval recorded" : "Signature recorded");
                  })
                }
              />
              <button
                type="button"
                className="text"
                onClick={() => {
                  const reason = prompt("Reason for declining");
                  if (reason)
                    void run(async () => {
                      await api("recipient/decline", {
                        ...credentials,
                        reason,
                      });
                      finish("Document declined");
                    });
                }}
              >
                Decline
              </button>
              {info.role === "signer" && (
                <details>
                  <summary>Propose another signer</summary>
                  <p>
                    This voids the current request. The sender must review your
                    proposal and collect all signatures again.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const proposal = Object.fromEntries(
                        new FormData(e.currentTarget),
                      );
                      if (
                        confirm(
                          "I consent to naming this replacement and voiding the current request.",
                        )
                      )
                        void run(async () => {
                          await api("recipient/delegate", {
                            ...credentials,
                            ...proposal,
                            digest: info.digest,
                            consent: true,
                          });
                          finish("Proposal sent to the sender");
                        });
                    }}
                  >
                    <Input name="name" label="Replacement name" required />
                    <Input
                      name="email"
                      label="Replacement email"
                      type="email"
                      required
                    />
                    <button type="submit" className="secondary">
                      Request delegation
                    </button>
                  </form>
                </details>
              )}
            </VStack>
          </aside>
        </section>
      )}
    </article>
  );
}
