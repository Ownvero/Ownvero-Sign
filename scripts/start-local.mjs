#!/usr/bin/env node
// Bootstrap uses only Node's standard library until the locked install completes.
import { createHash, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { once } from "node:events";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  lstatSync,
  writeFileSync,
  readdirSync,
  unlinkSync,
  renameSync,
  mkdtempSync,
} from "node:fs";
import { join, dirname, delimiter, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const home = join(root, ".ownvero-sign-local");
const loopback = "127.0.0.1";
const secret = () => randomBytes(32).toString("hex");
class Problem extends Error {}
const unsafe =
  "The local installation is missing private files or has unsafe permissions. Restore a protected backup. See docs/LOCAL.md.";

function privatePath(path, directory) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (
    !stat ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o077) !== 0 ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
  )
    throw new Problem(unsafe);
}
export function installation(dir) {
  const file = join(dir, "installation.json");
  if (!lstatSync(dir, { throwIfNoEntry: false })) {
    mkdirSync(dir, { mode: 0o700 });
    const config = {
      version: 2,
      encryption: secret(),
      evidence: secret(),
      secret: secret(),
      admin: secret(),
      password: secret(),
    };
    writeFileSync(file, JSON.stringify(config), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
  }
  privatePath(dir, true);
  privatePath(file, false);
  let config;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Problem(unsafe);
  }
  if (
    ![1, 2].includes(config?.version) ||
    (config.version === 2 &&
      (![config.encryption, config.evidence].every(
        (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v),
      ) ||
        new Set([
          config.encryption,
          config.evidence,
          config.secret,
          config.admin,
          config.password,
        ]).size !== 5)) ||
    ![config.secret, config.admin, config.password].every(
      (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v),
    )
  )
    throw new Problem(unsafe);
  return config;
}
export function options(args) {
  const usage =
    "Use node scripts/start-local.mjs [--port 4317] [--database-port 56484]. Choose different ports between 1024 and 65535.";
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        port: { type: "string", default: "4317" },
        "database-port": { type: "string", default: "56484" },
      },
    }));
  } catch {
    throw new Problem(usage);
  }
  const ports = Object.values(values);
  if (
    ports.some(
      (p) => !/^\d+$/.test(p) || Number(p) < 1024 || Number(p) > 65535,
    ) ||
    Number(values.port) === Number(values["database-port"])
  )
    throw new Problem(usage);
  return {
    port: Number(values.port),
    databasePort: Number(values["database-port"]),
  };
}
export function onboarding(setup, interactive, key) {
  if (!setup) return "Sign in with your existing account.";
  if (!interactive)
    return "First run. Restart in an interactive terminal to see the private setup code.";
  return `Create your owner account in the browser and paste the private setup code below.\n\n  ${key}\n\nKeep this code private. Restarting changes the code.`;
}
const processEnv = Object.fromEntries(
  ["HOME", "LANG", "TMPDIR", "USER", "LOGNAME", "PATH"]
    .filter((key) => process.env[key])
    .map((key) => [key, process.env[key]]),
);
processEnv.PATH = [
  dirname(process.execPath),
  ...(processEnv.PATH ?? "")
    .split(delimiter)
    .filter((d) => d.startsWith("/") && !d.includes("/node_modules/")),
].join(delimiter);
let interrupted = false;

function active() {
  if (interrupted) throw new Problem("Stopped.");
}
async function run(binary, args, cwd, show = false) {
  active();
  const command = spawn(binary, args, {
    cwd,
    env: processEnv,
    stdio: "ignore",
  });
  const [code] = await once(command, "exit");

  active();
  if (code !== 0)
    throw new Problem(
      show
        ? "Build did not finish. Check npm, network access and free disk space, then retry."
        : "PostgreSQL initialization failed. Check permissions and free disk space.",
    );
}
const digest = (data) => createHash("sha256").update(data).digest("hex");
function packageFiles() {
  const result = new Map();
  function include(path) {
    const full = join(root, path);
    const info = lstatSync(full);
    if (info.isDirectory()) {
      for (const name of readdirSync(full).sort())
        if (!name.startsWith(".")) include(join(path, name));
    } else if (info.isFile()) result.set(path, readFileSync(full));
    else throw new Problem("Use a clean checkout with regular source files.");
  }
  for (const path of [
    "client",
    "server",
    "shared",
    "scripts/verify.ts",
    "assets",
    "public",
    "api",
    "index.html",
    "astryx-themes.ts",
    "vite.config.ts",
    "tsconfig.json",
    "tsconfig.server.json",
    "package.json",
    "package-lock.json",
  ])
    include(path);
  return result;
}

// Separate caches leave any existing node_modules, dist and .env untouched.
// Publish a cache entry only after its command succeeded.
async function build(dir) {
  const files = packageFiles();
  const pkg = files.get("package.json");
  const lock = files.get("package-lock.json");
  const hash = digest(
    [
      process.version,
      process.arch,
      process.platform,
      digest(pkg),
      digest(lock),
    ].join("-"),
  );
  const deps = join(dir, `dependencies-${hash.slice(0, 24)}`);
  if (!existsSync(deps)) {
    console.log(
      "Installing locked packages in the local application directory…",
    );
    const temp = mkdtempSync(join(dir, "install-"));
    writeFileSync(join(temp, "package.json"), pkg);
    writeFileSync(join(temp, "package-lock.json"), lock);
    await run(
      "npm",
      [
        "ci",
        "--include=dev",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--prefer-offline",
      ],
      temp,
      true,
    );
    renameSync(temp, deps);
  }
  privatePath(deps, true);
  const id = digest(
    JSON.stringify([...files].map(([name, file]) => [name, digest(file)])),
  );
  const output = join(deps, `app-${id.slice(0, 24)}`);
  if (!existsSync(output)) {
    console.log("Building Ownvero Sign…");
    const temp = mkdtempSync(join(deps, "build-"));
    for (const [path, bytes] of files) {
      const target = join(temp, path);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, bytes, { flag: "wx" });
    }
    await run("npm", ["run", "build"], temp, true);
    renameSync(temp, output);
  }
  privatePath(output, true);
  return output;
}

function postgresBin() {
  const dirs = [
    "/Library/PostgreSQL/17/bin",
    "/opt/homebrew/opt/postgresql@17/bin",
    "/usr/local/opt/postgresql@17/bin",
    "/usr/lib/postgresql/17/bin",
    ...processEnv.PATH.split(delimiter),
  ];
  const bin = dirs.find(
    (d) =>
      d.startsWith("/") &&
      ["initdb", "postgres"].every((tool) => {
        const exe = join(d, tool);
        if (!existsSync(exe)) return false;
        const version = spawnSync(exe, ["--version"], {
          env: processEnv,
          encoding: "utf8",
          timeout: 5000,
        });
        return (
          version.status === 0 && /PostgreSQL\) 17(?:\.|$)/.test(version.stdout)
        );
      }),
  );
  if (!bin)
    throw new Problem(
      "Install PostgreSQL 17 server tools (initdb and postgres) and add their bin folder to PATH. No existing server or password is needed.",
    );
  return bin;
}
async function reserve(port, option) {
  const server = createServer((socket) => socket.destroy());
  server.listen({ host: loopback, port, exclusive: true });
  try {
    await once(server, "listening");
    return server;
  } catch {
    throw new Problem(
      `Local port ${port} is unavailable. If another copy is running, stop it first. Otherwise choose another port with ${option}.`,
    );
  }
}
async function cluster(dir, bin, config) {
  const data = join(dir, "postgres");
  const initialized = join(dir, "cluster-created");
  if (!lstatSync(data, { throwIfNoEntry: false })) {
    if (existsSync(initialized)) throw new Problem(unsafe);
    console.log("Creating a private PostgreSQL 17 database…");
    const temp = mkdtempSync(join(dir, "cluster-"));
    const pwfile = join(dir, `init-${randomBytes(16).toString("hex")}`);
    writeFileSync(pwfile, `${config.admin}\n`, { flag: "wx", mode: 0o600 });
    try {
      await run(
        join(bin, "initdb"),
        [
          "-D",
          temp,
          "-U",
          "local_admin",
          "--encoding=UTF8",
          "--locale=C",
          "--auth=scram-sha-256",
          "--data-checksums",
          `--pwfile=${pwfile}`,
        ],
        dir,
      );
    } finally {
      unlinkSync(pwfile);
    }
    renameSync(temp, data);
  }
  privatePath(data, true);
  if (readFileSync(join(data, "PG_VERSION"), "utf8").trim() !== "17")
    throw new Problem(
      "The local database requires PostgreSQL 17. See docs/LOCAL.md.",
    );
  if (!existsSync(initialized))
    writeFileSync(initialized, "17", { flag: "wx", mode: 0o600 });
  return data;
}
function service(binary, args, cwd, env) {
  const child = spawn(binary, args, {
    cwd,
    env,
    detached: true,
    stdio: "ignore",
  });
  const done = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", resolve);
  });
  return { child, done };
}
async function ready(service, check, name) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    active();
    if (
      service.child.exitCode !== null ||
      service.child.signalCode ||
      !service.child.pid
    )
      break;
    if (await check()) return;
    await wait(150);
  }
  throw new Problem(
    `${name} could not start. Check the selected ports and see docs/LOCAL.md.`,
  );
}
async function database(output, pg, dir, port, keys) {
  await ready(
    pg,
    () => {
      try {
        const lines = readFileSync(join(dir, "postmaster.pid"), "utf8").split(
          "\n",
        );
        return (
          Number(lines[0]) === pg.child.pid &&
          Number(lines[3]) === port &&
          lines[7]?.trim() === "ready"
        );
      } catch {
        return false;
      }
    },
    "PostgreSQL",
  );
  const { Client } = createRequire(join(output, "package.json"))("pg");
  const db = new Client({
    host: loopback,
    port,
    user: "local_admin",
    password: keys.admin,
    database: "postgres",
    connectionTimeoutMillis: 4000,
  });
  await db.connect();
  try {
    const existing = await db.query(
      "select 1 from pg_roles where rolname='ownvero_sign_app'",
    );
    if (!existing.rowCount) {
      // The value is 64 verified hexadecimal characters. Never put it in argv.
      await db.query(
        `create role ownvero_sign_app login nosuperuser nocreatedb nocreaterole password '${keys.password}'`,
      );
    }
    if (
      !(await db.query("select 1 from pg_database where datname='ownvero_sign'"))
        .rowCount
    )
      await db.query("create database ownvero_sign owner ownvero_sign_app");
  } finally {
    await db.end();
  }
}
async function check(url) {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(2000),
  });
  if (response.ok) return response.json();
  return null;
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(
      "Start Ownvero Sign locally. Use --port 4317 and --database-port 56484 to choose loopback ports. Press Ctrl+C to stop. See docs/LOCAL.md.",
    );
    return;
  }
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 22))
    throw new Problem("Use Node.js 22.22 or newer with npm.");
  if (!process.getuid || process.getuid() === 0)
    throw new Problem(
      "Run as a regular macOS or Linux user. For other platforms see docs/OPERATIONS.md.",
    );
  process.umask(0o077);
  const { port, databasePort } = options(args);
  const bin = postgresBin();
  let app, pg, webPort, pgPort;
  const stop = new Promise((resolve) => {
    const shutdown = () => {
      interrupted = true;
      resolve();
    };
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"])
      process.on(sig, shutdown);
  });
  try {
    webPort = await reserve(port, "--port");
    pgPort = await reserve(databasePort, "--database-port");
    const keys = installation(home);
    const output = await build(home);
    const data = await cluster(home, bin, keys);
    active();
    pgPort.close();
    pg = service(
      join(bin, "postgres"),
      [
        "-D",
        data,
        "-h",
        loopback,
        "-p",
        String(databasePort),
        "-k",
        "",
        "-c",
        "shared_buffers=32MB",
        "-c",
        "max_connections=32",
        "-c",
        "log_min_error_statement=panic",
      ],
      home,
      processEnv,
    );
    await database(output, pg, data, databasePort, keys);
    active();
    const key = randomBytes(18).toString("base64url");
    const url = `http://${loopback}:${port}`;
    webPort.close();
    app = service(process.execPath, ["dist/server/index.js"], output, {
      ...processEnv,
      NODE_ENV: "production",
      APP_URL: url,
      PORT: String(port),
      HOST: loopback,
      SECRET: keys.secret,
      ...(keys.version === 2
        ? {
            ENCRYPTION_KEYS: keys.encryption,
            EVIDENCE_SEED: keys.evidence,
          }
        : {}),
      SETUP_KEY: key,
      DATABASE_URL: `postgresql://ownvero_sign_app:${keys.password}@${loopback}:${databasePort}/ownvero-sign`,
    });
    await ready(
      app,
      async () => {
        try {
          return (await check(`${url}/health`))?.ok === true;
        } catch {
          return false;
        }
      },
      "Ownvero Sign",
    );
    const bootstrap = await check(`${url}/api/bootstrap`);
    if (typeof bootstrap?.setup !== "boolean")
      throw new Problem("Could not verify account setup. Check docs/LOCAL.md.");
    active();
    console.log(`\nOpen ${url} in your browser.\n`);
    console.log(
      onboarding(
        bootstrap.setup,
        Boolean(process.stdout.isTTY && process.stdin.isTTY),
        key,
      ),
    );
    console.log(
      "\nPress Ctrl+C to stop. Run the same command again to reopen this installation.",
    );
    await Promise.race([stop, app.done, pg.done]);
    if (!interrupted)
      throw new Problem(
        "A local service stopped unexpectedly. See docs/LOCAL.md.",
      );
  } finally {
    webPort?.close();
    pgPort?.close();
    if (app) {
      app.child.kill("SIGTERM");
      await Promise.race([app.done, wait(8000, null, { ref: false })]);
      if (app.child.exitCode === null && !app.child.signalCode)
        app.child.kill("SIGKILL");
      await app.done;
    }
    if (pg) {
      pg.child.kill("SIGINT");
      await pg.done;
      console.log("Local services stopped.");
    }
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).catch((error) => {
    if (!interrupted) {
      console.error(
        error instanceof Problem
          ? error.message
          : "Local startup failed. Check PostgreSQL 17, npm and folder permissions. See docs/LOCAL.md.",
      );
      process.exitCode = 1;
    }
  });
}
