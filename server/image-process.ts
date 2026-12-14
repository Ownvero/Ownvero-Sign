import { parse } from "./parser.js";
export { workerOptions } from "./parser.js";

export function decodeImage(input: Buffer, signature: boolean) {
  return parse(input, signature ? "signature" : "document");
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
