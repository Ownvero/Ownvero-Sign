import { GuestDiscussion } from "./negotiation";
import { SSOLogin } from "./oidc";
import { StartForm } from "./distribution";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import { Theme } from "@astryxdesign/core/theme";
import { themes } from "../astryx-themes";
import "@fontsource-variable/dm-sans";
import "@fontsource/newsreader/500.css";
import "./theme.css";
import "./experience.css";
import { lazy, Suspense, useCallback, useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { VStack, HStack } from "@astryxdesign/core/Stack";
import {
  House,
  Files,
  Library,
  Signature,
  BookUser,
  Activity,
  Settings,
  Sun,
  Moon,
  Search,
  Menu,
  X,
  LogOut,
  CheckCheck,
  ArrowRight,
  CalendarDays,
  BookOpenCheck,
  ChartNoAxesCombined,
  Plug,
  Plus,
  Building2,
} from "lucide-react";
import { api, Brand, go, Failure, fail, Input, Primary, useAction } from "./ui";
import { Workspace, SettingsPanel } from "./workspace";
import { Finder } from "./finder";
const Studio = lazy(async () => ({
  default: (await import("./studio")).Studio,
}));
import { Detail } from "./detail";
const Signing = lazy(async () => ({
  default: (await import("./sign")).Signing,
}));
const RecoverCopy = lazy(async () => ({
  default: (await import("./receipt")).RecoverCopy,
}));
import { draftSchema, type Dashboard, type RecordView } from "../shared/model";
const nav = [
  ["Home", House],
  ["Documents", Files],
  ["Templates", Library],
  ["Agreements", Signature],
  ["Approvals", CheckCheck],
  ["Calendar", CalendarDays],
  ["Contacts", BookUser],
  ["Intelligence", BookOpenCheck],
  ["Reports", ChartNoAxesCombined],
  ["Activity", Activity],
  ["Integrations", Plug],
  ["Settings", Settings],
] as const;
function Login({ refresh }: { refresh: () => Promise<void> }) {
  const [mode, change] = useState("Sign in"),
    [reset, resetDone] = useState(false),
    [state, loaded] = useState<{ setup: boolean }>(),
    [failed, offline] = useState(false),
    [visible, reveal] = useState(false),
    { run, busy, error } = useAction();
  useEffect(() => {
    let current = true;
    void api<{ setup: boolean }>("bootstrap")
      .then((v) => {
        if (current) {
          loaded(v);
          if (v.setup) change("Set up workspace");
        }
      })
      .catch(() => {
        if (current) offline(true);
      });
    return () => {
      current = false;
    };
  }, []);
  if (!state && !failed) return <p className="empty">Opening Pactora…</p>;
  return (
    <article className="login">
      <section className="auth">
        <Brand />
        <form
          key={mode}
          onSubmit={(e) => {
            e.preventDefault();
            const fields = Object.fromEntries(new FormData(e.currentTarget));
            void run(async () => {
              if (mode === "Recover password") {
                await api("recover", fields);
                resetDone(true);
                change("Sign in");
                reveal(false);
                return;
              }
              await api(mode === "Sign in" ? "login" : "setup", fields);
              await refresh();
            });
          }}
        >
          <VStack gap={4}>
            <h1>
              {mode === "Set up workspace" ? "Create your workspace" : mode}
            </h1>
            {failed && (
              <p role="alert">
                Workspace setup is unavailable. Check your connection and
                reload.
              </p>
            )}
            <p>
              {mode === "Sign in"
                ? reset
                  ? "Password changed. Sign in with your new password and the next authenticator code."
                  : "Access your agreement workspace."
                : mode === "Recover password"
                  ? "Use an unused recovery code and a current authenticator code. This signs out all sessions and revokes your service keys."
                  : mode === "Join workspace"
                    ? "Use the invitation from your workspace owner."
                    : "You’ll be the owner. Use the setup key shown in your terminal or provided by your administrator."}
            </p>
            {(mode === "Set up workspace" || mode === "Join workspace") && (
              <Input label="Full name" name="name" required />
            )}
            {mode === "Set up workspace" && (
              <Input label="Workspace name" name="workspace" required />
            )}
            <Input
              label="Email address"
              name="email"
              type="email"
              required
              autoComplete="email"
            />
            <Input
              label={mode === "Recover password" ? "New password" : "Password"}
              name="password"
              type={visible ? "text" : "password"}
              minLength={12}
              required
              placeholder={mode === "Sign in" ? "" : "At least 12 characters"}
              autoComplete={
                mode === "Sign in" ? "current-password" : "new-password"
              }
            />
            <label className="check">
              <input
                type="checkbox"
                checked={visible}
                onChange={(e) => reveal(e.target.checked)}
              />
              Show password
            </label>
            {mode === "Sign in" ? (
              <details>
                <summary>Use an authenticator or recovery code</summary>
                <Input
                  label="Authenticator or recovery code"
                  name="code"
                  autoComplete="one-time-code"
                />
              </details>
            ) : mode === "Recover password" ? (
              <>
                <Input
                  label="Recovery code"
                  name="recovery"
                  type="password"
                  autoComplete="off"
                  required
                />
                <Input
                  label="Authenticator code"
                  name="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  required
                />
              </>
            ) : (
              <Input
                label={
                  mode === "Set up workspace" ? "Setup key" : "Invitation code"
                }
                autoComplete="off"
                name="key"
                type="password"
                required
              />
            )}
            {error}
            <Primary
              submit
              busy={busy}
              label={mode === "Set up workspace" ? "Create workspace" : mode}
              icon={<ArrowRight />}
            />
            {mode === "Sign in" && <SSOLogin />}
            {mode === "Sign in" && (
              <button
                type="button"
                className="text"
                onClick={() => {
                  change("Recover password");
                  reveal(false);
                }}
              >
                Recover password
              </button>
            )}
            <HStack gap={4}>
              {["Sign in", "Set up workspace", "Join workspace"]
                .filter(
                  (m) =>
                    m !== mode && (m !== "Set up workspace" || state?.setup),
                )
                .map((m) => (
                  <button
                    type="button"
                    key={m}
                    className="text"
                    onClick={() => {
                      reveal(false);
                      change(m);
                    }}
                  >
                    {m}
                  </button>
                ))}
            </HStack>
          </VStack>
        </form>
        <small>Self-hosted · Your organisation controls its records</small>
      </section>
      <aside className="art" aria-hidden="true">
        <section className="print">
          <header>
            <strong>PACTORA</strong>
            <Signature />
          </header>
          <h2>
            Services
            <br />
            agreement
          </h2>
          <hr />
          <i />
          <i />
          <i />
          <i />
          <hr />
          <i />
          <i />
          <i />
          <footer>
            <b>Signed by</b>
            <em>Alex Martin</em>
          </footer>
        </section>
        <strong className="seal">
          <CheckCheck />
        </strong>
      </aside>
    </article>
  );
}
function App() {
  const [route, routeTo] = useState(location.hash.slice(2) || "Home"),
    [data, set] = useState<Dashboard | null>(),
    [doc, setDoc] = useState<RecordView>(),
    [menu, show] = useState(false),
    [dark, theme] = useState(localStorage.pactoraTheme === "dark");
  const [query, search] = useState<string | null>(null),
    [message, warn] = useState("");
  const { busy, run, error } = useAction();
  const [section, id] = route.split("/");
  const refresh = useCallback(async () => {
    try {
      const state = await api<Dashboard>("workspace");
      set(state);
      warn("");
      if (id && section === "document") {
        const record = await api<RecordView>("documents/" + id);
        if (location.hash === "#/document/" + id) setDoc(record);
      }
    } catch (e) {
      if (e instanceof Failure && e.status === 401) set(null);
      else warn(fail(e));
    }
  }, [section, id]);
  useEffect(() => {
    const listener = () => {
      routeTo(location.hash.slice(2) || "Home");
      show(false);
      search(null);
      setDoc(undefined);
      window.scrollTo(0, 0);
    };
    const keys = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        search("");
      }
      if (e.key === "Escape") show(false);
    };
    window.addEventListener("hashchange", listener);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("hashchange", listener);
      window.removeEventListener("keydown", keys);
    };
  }, []);
  useEffect(() => {
    if (
      location.pathname !== "/embed" &&
      section !== "sign" &&
      section !== "negotiate" &&
      section !== "receipt" &&
      section !== "form"
    )
      void refresh();
  }, [refresh, section]);
  if (location.pathname === "/embed" && section !== "sign")
    return <p>Open a valid signing link.</p>;
  const open = (key: string) => go("document/" + key);
  const start = (draft: unknown, parent?: string) =>
    void run(async () => {
      const result = await api<{ id: string }>("documents", { draft, parent });
      open(result.id);
    });
  const props = data && { data, refresh, open, start };
  const toggle = () => {
    localStorage.pactoraTheme = dark ? "light" : "dark";
    theme(!dark);
  };
  const editable = data?.user.role !== "viewer";
  const studio = doc?.status === "Draft" && editable;
  return (
    <Theme theme={themes.stone} mode={dark ? "dark" : "light"}>
      <article className="pact" data-mode={dark ? "dark" : "light"}>
        {section === "negotiate" ? (
          <GuestDiscussion key={id} token={id} />
        ) : section === "receipt" ? (
          <RecoverCopy />
        ) : section === "form" ? (
          <StartForm key={id} token={id} />
        ) : section === "sign" ? (
          <Signing key={id} token={id} />
        ) : data === null ? (
          <Login refresh={refresh} />
        ) : !data || !props ? (
          <p className="empty">{message || "Opening workspace…"}</p>
        ) : (
          <>
            {message && (
              <button
                type="button"
                className="error"
                onClick={() => go("Home")}
              >
                {message} · Home
              </button>
            )}
            {error}
            {query !== null && (
              <Finder
                areas={nav.map(([name]) => name)}
                data={data}
                close={() => search(null)}
              />
            )}
            {studio && doc ? (
              <Studio key={doc.id} {...props} doc={doc} />
            ) : (
              <section className={"shell " + (menu ? "open" : "")}>
                <aside className="rail">
                  <header>
                    <Brand />
                    <button
                      type="button"
                      className="mobile icon"
                      aria-label="Close navigation"
                      onClick={() => show(false)}
                    >
                      <X />
                    </button>
                  </header>
                  <nav>
                    {nav.map(([name, Icon]) => (
                      <a
                        key={name}
                        href={"#/" + name}
                        aria-current={
                          (section === "document" ? "Documents" : section) ===
                          name
                            ? "page"
                            : undefined
                        }
                        onClick={() => show(false)}
                      >
                        <Icon />
                        {name}
                        {name === "Approvals" &&
                          data.documents.some(
                            (d) => d.status === "In review",
                          ) && (
                            <small>
                              {
                                data.documents.filter(
                                  (d) => d.status === "In review",
                                ).length
                              }
                            </small>
                          )}
                      </a>
                    ))}
                  </nav>
                  <footer>
                    <strong className="avatar">
                      {data.user.name.slice(0, 1)}
                    </strong>
                    <section>
                      <b>{data.user.name}</b>
                      <small>{data.user.role}</small>
                    </section>
                    <button
                      type="button"
                      className="icon"
                      title="Sign out"
                      onClick={() =>
                        void run(async () => {
                          await api("logout", {});
                          go("Home");
                          set(null);
                        })
                      }
                    >
                      <LogOut />
                    </button>
                  </footer>
                </aside>
                {menu && (
                  <button
                    type="button"
                    className="scrim"
                    aria-label="Dismiss"
                    onClick={() => show(false)}
                  />
                )}
                <section className="body">
                  <header className="top">
                    <button
                      type="button"
                      className="icon mobile"
                      aria-label="Open navigation"
                      onClick={() => show(true)}
                    >
                      <Menu />
                    </button>
                    <Building2 />
                    <b>{data.user.workspace}</b>
                    <button
                      type="button"
                      className="search"
                      onClick={() => search("")}
                      aria-label={
                        /Mac|iPhone|iPad/.test(navigator.platform)
                          ? "Search documents ⌘ K"
                          : "Search documents Ctrl K"
                      }
                      aria-keyshortcuts="Control+K Meta+K"
                    >
                      <Search />
                      <span>Search documents</span>
                      <kbd>
                        {/Mac|iPhone|iPad/.test(navigator.platform)
                          ? "⌘"
                          : "Ctrl"}{" "}
                        K
                      </kbd>
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label="Switch theme"
                      onClick={toggle}
                    >
                      {dark ? <Sun /> : <Moon />}
                    </button>
                  </header>
                  <section className="content">
                    {section === "document" ? (
                      doc ? (
                        <Detail key={doc.id} {...props} doc={doc} />
                      ) : (
                        <p>Opening document…</p>
                      )
                    ) : (
                      <>
                        <header className="pageTitle">
                          <h1>{section}</h1>
                          {editable &&
                            ![
                              "Settings",
                              "Activity",
                              "Contacts",
                              "Reports",
                              "Intelligence",
                              "Integrations",
                              "Calendar",
                            ].includes(section) && (
                              <Primary
                                busy={busy}
                                label="New document"
                                action={() =>
                                  start(
                                    draftSchema.parse({
                                      title: "Untitled document",
                                    }),
                                  )
                                }
                                icon={<Plus />}
                              />
                            )}
                        </header>
                        {section === "Settings" ? (
                          <SettingsPanel {...props} />
                        ) : (
                          <Workspace key={route} {...props} section={section} />
                        )}
                      </>
                    )}
                  </section>
                </section>
              </section>
            )}
          </>
        )}
      </article>
    </Theme>
  );
}
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <Suspense
      fallback={
        <p role="status" className="empty">
          Opening Pactora…
        </p>
      }
    >
      <App />
    </Suspense>,
  );
