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
export async function raster(blob: Blob, importing = false, text?: string[]) {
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
    if (file.numPages > (importing ? 45 : 110)) throw Error("Too many pages");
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
export async function docx(file: File) {
  if (file.size > 10000000) throw Error("DOCX exceeds 10 MB");
  const { unzipSync, strFromU8 } = await import("fflate");
  const raw = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => f.name === "word/document.xml" && f.originalSize < 3000000,
  })["word/document.xml"];
  if (!raw) throw Error("Missing or oversized Word document");
  const xml = new DOMParser().parseFromString(
    strFromU8(raw),
    "application/xml",
  );
  if (
    xml.getElementsByTagName("parsererror").length ||
    xml.documentElement.localName !== "document"
  )
    throw Error("This Word document could not be read.");
  return Array.from(xml.getElementsByTagNameNS("*", "p"))
    .map((p) =>
      Array.from(p.getElementsByTagNameNS("*", "t"))
        .map((t) => t.textContent)
        .join(""),
    )
    .join("\n");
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
      void raster(file, false, text)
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
            <p className="page-text">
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
