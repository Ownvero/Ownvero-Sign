import { request } from "node:http";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { resolve, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const kinds = ["signature", "document", "pdf", "docx"] as const;
export type Kind = (typeof kinds)[number];
export function workerOptions() {
  return {
    env: {
      UV_THREADPOOL_SIZE: "1",
      VIPS_CONCURRENCY: "1",
      MALLOC_ARENA_MAX: "2",
    },
    timeout: 8000,
    killSignal: "SIGKILL" as const,
    maxBuffer: 28 * 1024 * 1024,
    encoding: "buffer" as const,
    shell: false,
  };
}

function resourceLimits(wasm: boolean) {
  // Node 22 loads WebAssembly for undici and native TS. Allow the additional
  // virtual code range only where needed and disable large trap reservations.
  const space = wasm ? 1610612736 : 805306368;
  return [
    "--as=" + space + ":" + space,
    "--core=0:0",
    "--cpu=6:6",
    "--fsize=0:0",
    "--nofile=128:128",
    "--",
  ];
}

// Only application-selected entry points are mounted. No upload paths or names
// ever participate in the command. No host root, home, tmp, proc or credentials.
export function linuxParser(file: string, kind: Kind) {
  const deps = resolve(
    createRequire(import.meta.url).resolve("sharp"),
    "../../..",
  );
  const libs =
    process.arch === "x64"
      ? "x86_64-linux-gnu"
      : process.arch === "arm64"
        ? "aarch64-linux-gnu"
        : "";
  if (!libs) throw new RangeError("Unsupported parser architecture");
  const packages =
    kind === "docx"
      ? ["fflate", "saxes", "xmlchars"]
      : kind === "pdf"
        ? ["pdfjs-dist", "@napi-rs"]
        : ["sharp", "@img", "detect-libc", "semver"];
  const entry = "/app/" + basename(file);
  const wasm = file.endsWith(".ts") || kind === "pdf";
  return {
    command: "/usr/bin/prlimit",
    args: [
      ...resourceLimits(wasm),
      "/usr/bin/bwrap",
      "--unshare-all",
      "--unshare-user",
      "--disable-userns",
      "--die-with-parent",
      "--new-session",
      "--cap-drop",
      "ALL",
      "--ro-bind",
      "/usr/lib/" + libs,
      "/lib/" + libs,
      ...(process.arch === "x64"
        ? [
            "--ro-bind",
            "/lib64/ld-linux-x86-64.so.2",
            "/lib64/ld-linux-x86-64.so.2",
          ]
        : [
            "--ro-bind",
            "/lib/ld-linux-aarch64.so.1",
            "/lib/ld-linux-aarch64.so.1",
          ]),
      "--ro-bind",
      process.execPath,
      "/node",
      "--ro-bind",
      resolve("package.json"),
      "/app/package.json",
      "--ro-bind",
      file,
      entry,
      ...packages.flatMap((name) => [
        "--ro-bind",
        resolve(deps, name),
        "/app/node_modules/" + name,
      ]),
      "--chdir",
      "/app",
      "--remount-ro",
      "/",
      "--",
      "/node",
      wasm ? "--disable-wasm-trap-handler" : "--jitless",
      "--permission",
      ...(kind === "docx" ? [] : ["--allow-addons"]),
      "--allow-fs-read=/app",
      "--max-old-space-size=" + (kind === "pdf" ? 128 : 64),
      entry,
      kind,
    ],
  };
}

export function localParser(input: Buffer, kind: Kind, sidecar = false) {
  const worker =
    kind === "pdf" || kind === "docx" ? "import-worker" : "image-worker";
  const file =
    process.env.VERCEL === "1"
      ? resolve("dist/server/" + worker + ".js")
      : fileURLToPath(
          new URL(
            "./" + worker + (import.meta.url.endsWith(".ts") ? ".ts" : ".js"),
            import.meta.url,
          ),
        );
  const linux = process.platform === "linux";
  if (
    !linux &&
    (!["127.0.0.1", "localhost"].includes(
      new URL(process.env.APP_URL || "http://127.0.0.1").hostname,
    ) ||
      !["127.0.0.1", "localhost"].includes(process.env.HOST || "127.0.0.1"))
  ) {
    throw new RangeError(
      "Use the isolated Linux parser for network deployments.",
    );
  }
  const { command, args } =
    linux && !sidecar
      ? linuxParser(file, kind)
      : {
          command: sidecar ? "/usr/bin/prlimit" : process.execPath,
          args: [
            ...(sidecar
              ? [
                  ...resourceLimits(kind === "pdf"),
                  process.execPath,
                  kind === "pdf" ? "--disable-wasm-trap-handler" : "--jitless",
                ]
              : []),
            "--max-old-space-size=" + (kind === "pdf" ? 128 : 64),
            "--permission",
            ...(kind === "docx" ? [] : ["--allow-addons"]),
            "--allow-fs-read=" + resolve("node_modules"),
            "--allow-fs-read=" + file,
            "--allow-fs-read=" + resolve("package.json"),
            file,
            kind,
          ],
        };
  return new Promise<Buffer>((accept, reject) => {
    const child = execFile(
      command,
      args,
      { ...workerOptions(), cwd: dirname(file) },
      (error, stdout) => {
        if (error || !stdout.length) {
          reject(
            new RangeError(
              "Unable to process this file. Check the file and parser installation.",
            ),
          );
        } else accept(stdout);
      },
    );
    child.stdin?.on("error", () => child.kill("SIGKILL"));
    child.stdin?.end(input);
  });
}

export const socketPath = "/app/run/parser.sock";
export function parse(input: Buffer, kind: Kind): Promise<Buffer> {
  if (process.env.PARSER_SIDECAR !== "true") return localParser(input, kind);
  return new Promise((accept, reject) => {
    const fail = () =>
      reject(
        new RangeError(
          "File unavailable. Check the upload and isolated parser.",
        ),
      );
    const job = request(
      {
        socketPath,
        method: "POST",
        path: "/" + kind,
        agent: false,
        signal: AbortSignal.timeout(10_000),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let length = 0;
        response.on("error", fail);
        response.on("data", (chunk) => {
          length += chunk.length;
          if (length > workerOptions().maxBuffer) response.destroy(new Error());
          else chunks.push(chunk);
        });
        response.on("end", () => {
          if (response.statusCode !== 200 || !length) fail();
          else accept(Buffer.concat(chunks, length));
        });
      },
    );
    job.on("error", fail);
    job.end(input);
  });
}
