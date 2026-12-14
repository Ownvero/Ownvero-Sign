import { useEffect, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { Download } from "lucide-react";
import { api, request, fail, useAction } from "./ui";
import { imageFile } from "./pages";
import { sha256, saveFile } from "./download";
import { draftSchema, type Draft } from "../shared/model";

type Original = {
  id: string;
  revision: number;
  name: string;
  sha: string;
  preserved: boolean;
  kind: "pdf" | "docx";
};
type Imported = {
  original: Original;
  text?: string;
  pages?: { width: number; height: number; image: string; text: string }[];
};
const base = (id: string) => "documents/" + id + "/originals";
function data(file: File) {
  return new Promise<string>((accept, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error("Unable to open the selected file."));
    reader.onload = () => accept(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
}

export async function importFiles(
  id: string,
  revision: number,
  draft: Draft,
  files: File[],
  asText: boolean,
) {
  const images = [...draft.images];
  const pageSizes = { ...draft.pageSizes };
  let body = draft.body;
  let title = draft.title;
  const held: string[] = [];
  if (files.length > 30) throw Error("Choose up to 30 files.");
  for (const file of files) {
    const kind = /\.docx$/i.test(file.name)
      ? "docx"
      : /\.pdf$/i.test(file.name)
        ? "pdf"
        : undefined;
    if (kind) {
      const mb = kind === "pdf" ? 16 : 10;
      if (file.size > mb * 1_000_000)
        throw Error("Choose a " + kind.toUpperCase() + " under " + mb + " MB.");
      const content = await data(file);
      const result = await api<Imported>(base(id), {
        name: file.name,
        kind,
        revision,
        content,
      });
      if ((await sha256(await file.arrayBuffer())) !== result.original.sha)
        throw Error("The saved original does not match your file.");
      if (result.original.preserved) {
        held.push(file.name);
        continue;
      }
      if (result.text) body += "\n" + result.text;
      for (const page of result.pages || []) {
        if (asText) {
          if (!page.text || /\{\{|\}\}|^\[(page|image):\d+\]$/.test(page.text))
            throw Error(
              "Unable to safely extract every page. Import the visual pages instead.",
            );
          body += "\n" + page.text + "\n";
        } else {
          body += "\n[page:" + images.length + "]\n";
          pageSizes[images.length] = { width: page.width, height: page.height };
          images.push(page.image);
        }
      }
    } else {
      body += "\n[image:" + images.length + "]\n";
      images.push(await imageFile(file));
    }
    if (title === "Untitled document")
      title =
        file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[{}]/g, "")
          .slice(0, 140)
          .trim() || title;
    if (images.reduce((sum, image) => sum + image.length, 0) > 19_000_000)
      throw Error("Choose fewer pages to fit the draft.");
  }
  const patch = { title, images, body: body.trim(), pageSizes };
  if (!draftSchema.safeParse({ ...draft, ...patch }).success)
    throw Error("The files and existing content exceed the draft limits.");
  return { patch: held.length === files.length ? undefined : patch, held };
}

export function Originals({
  id,
  updated = 0,
}: {
  id: string;
  updated?: number;
}) {
  const [files, setFiles] = useState<Original[]>([]);
  const [problem, warn] = useState("");
  const { run, busy, error } = useAction();
  useEffect(() => {
    let active = true;
    api<Original[]>(base(id))
      .then((items) => {
        if (active) {
          setFiles(items);
          warn("");
        }
      })
      .catch((e) => {
        if (active) warn(fail(e));
      });
    return () => {
      active = false;
    };
  }, [id, updated]);
  if (problem)
    return (
      <p role="alert" className="error">
        {problem}
      </p>
    );
  if (!files.length) return null;
  return (
    <details>
      <summary>Original files ({files.length})</summary>
      <VStack gap={2}>
        <small>
          Editors can download the uploaded bytes. These files may contain
          active content. Scan before opening.
        </small>
        {error}
        {files.map((file) => (
          <VStack gap={1} key={file.id}>
            <button
              type="button"
              className="text"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const blob = await (
                    await request(base(id) + "/" + file.id)
                  ).blob();
                  if ((await sha256(await blob.arrayBuffer())) !== file.sha)
                    throw Error(
                      "The file does not match its saved fingerprint.",
                    );
                  saveFile(blob, "original-" + file.id + "." + file.kind);
                })
              }
            >
              <Download /> {file.name}
            </button>
            <small>
              {file.preserved ? "Original only · " : ""}Added at revision{" "}
              {file.revision}
            </small>
            <small style={{ overflowWrap: "anywhere" }}>
              SHA-256 {file.sha}
            </small>
          </VStack>
        ))}
      </VStack>
    </details>
  );
}

export function ImageDescriptions({
  draft,
  change,
}: {
  draft: Draft;
  change: (patch: Partial<Draft>) => void;
}) {
  const images = new Map<number, string>();
  for (const line of draft.body.split(/\r?\n/)) {
    const match = /^\[(image|page):(\d+)\]$/.exec(line.trim());
    if (match && draft.images[Number(match[2])])
      images.set(Number(match[2]), match[1]);
  }
  if (!images.size) return null;
  return (
    <details>
      <summary>Image descriptions</summary>
      <VStack gap={2}>
        <small>
          Describe essential text and visual information. These descriptions
          appear on extra pages at the end of the PDF for everyone to review.
        </small>
        {Array.from(images, ([id, type]) => (
          <label className="input" key={id}>
            Description for [{type}:{id}]
            <textarea
              dir="auto"
              rows={3}
              maxLength={1200}
              value={draft.imageDescriptions?.[id] ?? ""}
              onChange={(event) =>
                change({
                  imageDescriptions: {
                    ...draft.imageDescriptions,
                    [id]: event.target.value,
                  },
                })
              }
            />
          </label>
        ))}
      </VStack>
    </details>
  );
}
