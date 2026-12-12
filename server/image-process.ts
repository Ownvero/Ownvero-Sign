import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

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

export function decodeImage(
  input: Buffer,
  signature: boolean,
): Promise<Buffer> {
  const file =
    process.env.VERCEL === "1"
      ? resolve("dist/server/image-worker.js")
      : fileURLToPath(
          new URL(
            import.meta.url.endsWith(".ts")
              ? "./image-worker.ts"
              : "./image-worker.js",
            import.meta.url,
          ),
        );
  const deps = resolve(
    createRequire(import.meta.url).resolve("sharp"),
    "../../..",
  );
  const args = [
    "--max-old-space-size=64",
    "--permission",
    "--allow-addons",
    `--allow-fs-read=${deps}`,
    `--allow-fs-read=${file}`,
    `--allow-fs-read=${resolve("package.json")}`,
    file,
    signature ? "signature" : "document",
  ];
  return new Promise((accept, reject) => {
    const child = execFile(
      process.execPath,
      args,
      { ...workerOptions(), cwd: dirname(file) },
      (error, stdout) => {
        if (error || !stdout.length)
          reject(new RangeError("Unable to decode this image."));
        else accept(stdout);
      },
    );
    child.stdin?.on("error", () => child.kill("SIGKILL"));
    child.stdin?.end(input);
  });
}

export class ImageQueue {
  private running = 0;
  private waiting = new Set<() => void>();
  async run<T>(job: () => Promise<T>): Promise<T> {
    const busy = () =>
      new RangeError("Image processing is busy. Please try again shortly.");
    if (this.running >= 2) {
      if (this.waiting.size >= 8) throw busy();
      await new Promise<void>((accept, reject) => {
        const resume = () => {
          clearTimeout(timer);
          accept();
        };
        const timer = setTimeout(() => {
          this.waiting.delete(resume);
          reject(busy());
        }, 5000);
        this.waiting.add(resume);
      });
    } else this.running++;
    try {
      return await job();
    } finally {
      const next = this.waiting.values().next().value;
      if (next) {
        this.waiting.delete(next);
        next();
      } else this.running--;
    }
  }
}
