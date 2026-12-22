<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- ASTRYX:START -->
Astryx v0.7.23 · 178 components
CLI: run every command as `npx astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — start every page from a template, never from scratch:
1. `astryx build "<idea>"` — names the template to scaffold from and the parts it lacks.
2. `astryx template <name> <path>` — scaffold it; keep its frame, gap and padding; replace the content.
3. `astryx component <Name>` to read props before using one; `astryx template <Block>` prints a block example to read for a part it lacks. Astryx names differ from other libraries: buttons, badges, tokens and tabs take their text in `label` (Text, Heading and Link take children), booleans start with `is` or `has` (`isOpen`, `isDisabled`), and every input takes `value` and `onChange`.
Changing an existing page? Keep it: skip step 2 and add components inside its sections; read a block example when it helps.
Before you deliver a build, run `astryx doctor --built <dir>`; don't deliver it if it fails.
When asked to share a page as one file, run `astryx experimental export <page.tsx>`: the file opens anywhere and its controls work; `--reverse` gets the source back.

RULES:
- No <div> — components handle all layout and spacing.
- Read `astryx docs layout` before changing a template's frame.
- Dense data = rows (Table, List/Item), not Card-wrapped lists. Badge = counts only.
- Style with component props first, then tokens (var(--color-*|--spacing-*|--radius-*)). No raw hex/px. No StyleX/Tailwind compiler here — don't use xstyle/utility classes directly. Some templates use StyleX and need a compiler plugin; see `astryx docs styling-overview`.
- Palettes and custom colors go through the theme, never :root overrides; so does a denser or roomier app, never gap and padding changes page by page. A change to one kind of part (the sidebar, its selected item, the gaps in a form) is a theme change too, not props on one page. Run `astryx theme add <slug>` to import; in code, extend an imported theme to customize it; `theme eject <slug>` only forks source. See `astryx docs theme`.
- SELF-CHECK: re-read the file; replace any raw <div>/<span>, imported .css/@apply, or hardcoded #hex/px with the component or a token.

`astryx help` lists every command. Key ones beyond the workflow:
  search "<query>"   find any component / hook / doc / template
  discover <words>   integrations you could add
  docs <topic>       getting-started, principles, tokens, theme … (`astryx docs` lists all)
  docs cli           commands and API reference
  docs authoring     build an integration package, and every field it holds
  upgrade --from <old version> --apply   run after a dependency bump
To remove this block, run `astryx init --remove-agents`, which removes it from the agent files at the project root and in the folder you run it in; from any other file it leaves, delete everything from ASTRYX:START to ASTRYX:END.
<!-- ASTRYX:END -->

# Ownvero Sign engineering

Read GLOSSARY.md and docs/adr before changing behaviour. Preserve both managed blocks above. The Next block is retained for the v1 reference only. V2 uses React, Vite, Express and PostgreSQL.

* [Matt Pocock](https://github.com/mattpocock/skills/tree/26fa27ad68141638ee4bc87a99b37dbca79a13da/skills/engineering) domain-modeling, codebase-design and tdd. Define domain terms as they emerge. One failing public behaviour at a time, then green. The rebuild brief authorises testing at domain contracts (routing and amounts), real PostgreSQL HTTP (authorisation and races), browser (journey and layout), downloaded files (independent integrity), import and restore (reconciliation). No mocked evidence of delivery or trust.
* [Meta Astryx](https://github.com/meta/astryx/tree/382b18e1388fa2b232e7eec267f936cf954be511/plugins/astryx/skills/astryx). Use the installed CLI and typed component system. Keep custom document geometry separate from application controls. Test focus and responsive behaviour.
* [Unslop by Damir Sokolovsky](https://github.com/heydamir/unslop/tree/896748a3220f50b16070b065941d9abba9e9b4f3/skills/unslop) (CC BY 4.0). Direction is a quiet signing desk, ink on warm paper with a single green accent. Make the actual document the visual focus. Inspect spacing, palette, icons, language, typography, layout and motion in a browser on desktop, tablet and phone.
* [REA](https://github.com/morluto/rea/tree/33786eb74e425441e5e14628cc9372e8021e1a0f/.agents/skills/reverse-engineer-anything) v63 directs ordinary source analysis to repository tools. Record revision, evidence, limitations and licence. Use independent implementation. Do not introduce native probes or remote document processing.

Keep AI outside signing, money, permissions and evidence. Never commit live files, links, credentials or private keys. Work on the isolated rebuild branch only. No deployment, default branch changes, force pushes or merges. Record gaps in the release report.
