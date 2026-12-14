import { useEffect, useState, type ReactNode } from "react";
import { fail } from "./ui";
export const imageFile = (file: File) =>
  new Promise<string>((resolve, reject) => {
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 1048576)
      return reject(Error("Choose a PNG or JPEG under 1 MB."));
    const r = new FileReader();
    r.onerror = () => reject(Error("Unable to read image"));
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(file);
  });
async function raster(blob: Blob, text?: string[]) {
  if (blob.size > 24000000) throw Error("Choose a PDF under 24 MB");
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = (
    await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
  ).default;
  const job = pdf.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    maxImageSize: 16000000,
    stopAtErrors: true,
    useWasm: false,
  });
  try {
    const file = await job.promise;
    if (file.numPages > 110) throw Error("Too many pages");
    const pages: string[] = [];
    for (let i = 1; i <= file.numPages; i++) {
      const page = await file.getPage(i);
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: Math.min(1550 / Math.max(width, height), 2.5),
      });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, viewport }).promise;
      pages.push(canvas.toDataURL("image/jpeg", 0.93));
      if (text) {
        const content = await page.getTextContent();
        text.push(
          content.items
            .flatMap((item) => ("str" in item ? [item.str] : []))
            .join(" ")
            .replace(/\s+/g, " ")
            .trim(),
        );
      }
      page.cleanup();
      canvas.width = 0;
    }
    return pages;
  } finally {
    await job.destroy();
  }
}
export function Pages({
  file,
  overlay,
  ready,
}: {
  file: Blob | null;
  overlay?: (page: number) => ReactNode;
  ready?: (n: number) => void;
}) {
  const [pages, set] = useState<string[]>([]),
    [labels, setLabels] = useState<string[]>([]),
    [error, warn] = useState("");
  useEffect(() => {
    let active = true;
    const text: string[] = [];
    if (file)
      void raster(file, text)
        .then((arr) => {
          if (active) {
            set(arr);
            setLabels(text);
            ready?.(arr.length);
            warn("");
          }
        })
        .catch((e) => {
          if (active) warn(fail(e));
        });
    return () => {
      active = false;
    };
  }, [file, ready]);
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    );
  return (
    <>
      {!pages.length ? (
        <p className="empty">Preparing pages…</p>
      ) : (
        pages.map((src, i) => (
          <figure key={String(i + 1)} className="paper">
            <img src={src} alt={"Page " + (i + 1) + " of " + pages.length} />
            <p className="page-text" dir="auto">
              {labels[i] || "Image page. Text is unavailable."}
            </p>
            {overlay?.(i + 1)}
            <figcaption>
              {i + 1} / {pages.length}
            </figcaption>
          </figure>
        ))
      )}
    </>
  );
}
