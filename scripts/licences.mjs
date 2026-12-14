// Offline evidence from a lockfile, the current installation and shipped assets.
// No package code is executed. Redirect stdout to the desired report file.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.argv[2] || ".");
const read = (file) => readFileSync(resolve(root, file));
const json = (file) => JSON.parse(read(file).toString("utf8"));
const sha256 = (file) => createHash("sha256").update(read(file)).digest("hex");
const artifact = (path) => ({ path, sha256: sha256(path) });
const files = (folder, pattern) =>
  readdirSync(resolve(root, folder), { withFileTypes: true })
    .filter((item) => item.isFile() && pattern.test(item.name))
    .map((item) => folder + "/" + item.name)
    .sort();
const lock = json("package-lock.json"),
  app = json("package.json");
if (
  lock.lockfileVersion !== 3 ||
  !lock.packages[""] ||
  app.version !== lock.version ||
  app.name !== lock.name
)
  throw Error("Expected a matching npm v3 lockfile and manifest");
const notices = /^(?:licen[cs]e|copying|notice|copyright|unlicense)/i;
const packages = [],
  native = [];
for (const path of Object.keys(lock.packages).sort()) {
  if (!path) continue;
  if (
    !/^node_modules\/(?:@[\w.-]+\/)?[\w.-]+(?:\/node_modules\/(?:@[\w.-]+\/)?[\w.-]+)*$/.test(
      path,
    ) ||
    path.split("/").some((s) => s === "." || s === "..")
  )
    throw Error("Unsupported lockfile path");
  const entry = lock.packages[path];
  const name = entry.name || path.split("node_modules/").at(-1);
  const manifest = path + "/package.json";
  const row = {
    path,
    name,
    version: entry.version,
    licence: entry.license || "NOASSERTION",
    direct:
      path === "node_modules/" + name &&
      (Object.hasOwn(app.dependencies, name) ||
        Object.hasOwn(app.devDependencies, name)),
    devOnly: !!entry.dev,
    optional: !!entry.optional,
    integrity: entry.integrity || null,
    installed: existsSync(resolve(root, manifest)),
  };
  if (row.installed) {
    const observed = json(manifest);
    if (
      observed.name !== name ||
      observed.version !== row.version ||
      observed.license !== entry.license
    )
      throw Error("Installed declaration differs from lockfile at " + path);
    row.topLevelNotices = files(path, notices).map(artifact);
    if (name.startsWith("@img/sharp-libvips-")) {
      const source = path + "/README.md";
      const libraries = Object.fromEntries(
        Array.from(
          read(source)
            .toString("utf8")
            .matchAll(/^\|\s*([a-z][\w-]*)\s*\|\s*([^|]+?)\s*\|$/gm),
          (m) => [m[1], m[2]],
        ),
      );
      native.push({
        name,
        version: entry.version,
        notice: artifact(source),
        libraries,
        versions: json(path + "/versions.json"),
      });
    }
  }
  packages.push(row);
}
const fonts = files("assets", /\.(otf|ttf|woff2?)$/i).map((path) => {
  const match = path.match(/^assets\/(GreatVibes|NotoSans(?:Arabic|Hebrew)?)-/);
  if (!match) throw Error("Unknown font requires a notice review at " + path);
  const family = /Arabic|Hebrew/.test(match[1]) ? "NotoSansRTL" : match[1];
  return {
    ...artifact(path),
    licence: "OFL-1.1",
    notice: artifact("assets/LICENSE-" + family + "-OFL.txt"),
  };
});
const normalise = (file) =>
  read(file)
    .toString("utf8")
    .replace(/[ \t]+$/gm, "")
    .replaceAll("\r\n", "\n")
    .trim();
const bundled = normalise("public/licenses.txt");
const clientNotices = [
  "LICENSE",
  "assets/LICENSE-Astryx.txt",
  "assets/LICENSE-GreatVibes-OFL.txt",
  "assets/LICENSE-NotoSans-OFL.txt",
  ...files("node_modules/@astryxdesign/theme-stone/fonts", /\.LICENSE\.txt$/),
  ...[
    "react",
    "react-dom",
    "scheduler",
    "@fontsource/newsreader",
    "@fontsource-variable/dm-sans",
    "lucide-react",
    "zod",
    "fflate",
    "pdfjs-dist",
  ].map((name) => "node_modules/" + name + "/LICENSE"),
].map((file) => ({
  ...artifact(file),
  included: bundled.includes(normalise(file)),
}));
const pdfNotices = ["cmaps", "standard_fonts", "wasm"].flatMap((folder) =>
  files("node_modules/pdfjs-dist/" + folder, notices).map(artifact),
);
const count = (predicate) => packages.filter(predicate).length;
const summary = {
  total: packages.length,
  installed: count((p) => p.installed),
  direct: count((p) => p.direct),
  devOnly: count((p) => p.devOnly),
  optional: count((p) => p.optional),
  missingDeclaration: count((p) => p.licence === "NOASSERTION"),
  installedWithoutTopLevelNotice: count(
    (p) => p.installed && !p.topLevelNotices.length,
  ),
  licenceExpressions: Object.fromEntries(
    Object.entries(Object.groupBy(packages, (p) => p.licence)).map(
      ([key, rows]) => [key, rows.length],
    ),
  ),
};
console.log(
  JSON.stringify(
    {
      project: { name: app.name, version: app.version, licence: app.license },
      inputs: [
        "package.json",
        "package-lock.json",
        "LICENSE",
        "THIRD_PARTY_NOTICES.md",
        "public/licenses.txt",
        "node_modules/@astryxdesign/core/src/theme/syntax/THIRD_PARTY_LICENSES.md",
      ].map(artifact),
      platform: process.platform + "-" + process.arch,
      summary,
      fonts,
      clientNotices,
      pdfNotices,
      native,
      packages,
    },
    null,
    2,
  ),
);
