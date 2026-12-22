# Ownvero Sign V2 licence register

**14 December 2026 · 2.0.0-rc.1 · Redistribution review remains open.**

Ownvero Sign carries the [MIT licence](LICENSE) and retains the copyright notices of Nyllon Software and Ownvero Sign contributors. Keep the complete licence, [third-party notices](THIRD_PARTY_NOTICES.md), [browser notices](public/licenses.txt) and adjacent font notices with applicable distributions. The engineering inventory does not grant legal, commercial or compliance approval.

## What was counted

The [machine-readable inventory](docs/evidence/rc1/licences.json) records one entry per dependency path in npm lockfile v3, including nested versions and other platforms. Its lockfile SHA-256 is `3dba79b961481cf6c27aca8bed86c0671341b6ce140ac5ba78a6778d3e3f2cfe`. The root project has a separate record.

| Observation | Count |
|---|---:|
| Locked dependency paths | 435 |
| Direct runtime and development dependencies | 27 + 16 |
| Development-only paths | 239 |
| Remaining paths, including optional runtime targets | 196 |
| Optional paths across both groups | 104 |
| Installed Linux x64 manifests matching name, version and licence | 344 |
| Paths without a licence declaration | 0 |
| Installed packages without a recognised top-level notice filename | 19 |
| Expected texts found in the browser notice bundle after whitespace normalisation | 16 of 16 |
| Individually hashed TrueType assets in the repository | 7 |

Use a matching checkout and full npm installation to reproduce the inventory. The [generator](scripts/licences.mjs) reads local files only, checks installed declarations and hashes notices without executing package code. Two runs on the same installation produced identical bytes. All 435 paths and expressions matched the lockfile.

```sh
node scripts/licences.mjs > licences.local.json
cmp licences.local.json docs/evidence/rc1/licences.json
```

Platform, optional dependency selection, package contents and notice changes can alter the result. A lockfile integrity string identifies the expected archive. The script does not verify every installed byte. A missing top-level notice can mean attribution lives inside source files, another package or upstream. The bundle comparison covers a specific list of texts. It cannot establish that every distributed file is covered.

## Materials requiring attention

| Material | Evidence and required follow-up |
|---|---|
| Browser and theme | React, React DOM, Scheduler, Zod and fflate carry MIT notices. Preserve the complete Lucide ISC notice including its Feather attribution. Astryx core and Stone declare MIT. Keep the [Meta notice](assets/LICENSE-Astryx.txt), review core’s nested syntax palette credits and map the final browser chunks to actual dependencies. Inspect StyleX notice coverage separately. |
| Fonts | Figtree, JetBrains Mono and Montserrat in Stone, plus Fontsource DM Sans and Newsreader, carry SIL OFL 1.1 notices in the browser bundle. The seven checked-in assets use the [Great Vibes](assets/LICENSE-GreatVibes-OFL.txt), [Noto Sans](assets/LICENSE-NotoSans-OFL.txt) and [Arabic and Hebrew](assets/LICENSE-NotoSansRTL-OFL.txt) OFL notices. Preserve notices and check reserved names and modification conditions before changing fonts. The RTL notice travels in assets. |
| PDF.js 6.5.438 | Apache-2.0 at the package root. The separate `pdfNotices` list hashes 11 nested files for Adobe CMaps, Foxit, Liberation and WebAssembly components. Review the Liberation GPLv2 terms, font embedding exception and physical product conditions before distributing the full package. The parser references standard fonts. A document embedding exception alone does not clear redistribution of standalone font binaries. |
| Sharp and native codecs | Sharp 0.35.6 declares Apache-2.0. Fourteen optional lockfile paths include LGPL-3.0-or-later, alone or combined. Each inspected Linux x64 libvips package reports 29 library licensing entries and a separate 28-entry versions file. The inventory preserves both lists independently. Review corresponding source availability, library replacement and relinking, notices, applicable patent conditions and the exact native files shipped per architecture. Include the bundled Cairo MPL terms and AOM patent notice in that review. |
| Signing and compression | node-forge declares BSD-3-Clause OR GPL-2.0. Its licence allows either route. Document the distribution choice and retain notices. Pako declares MIT AND Zlib. Preserve both sets of conditions. Check embedded and transitive code in the PDF and signing packages, including fontkit. |
| Other packages | Keep the Stripe SDK MIT notice. Provider accounts, payment terms and trademarks have separate conditions. Review missing top-level notices for saxes, canvas binaries, pg-types, pgpass, build tools and the other rows with an empty `topLevelNotices` list. Retain applicable data licences, including caniuse-lite CC-BY-4.0, if redistributed. |
| Reference material | [Engineering credits](AGENTS.md) identify Unslop by Damir Sokolovsky under CC BY 4.0. The [source ledger](docs/RESEARCH.md) distinguishes inspected applications from shipped dependencies. Do not infer permission to reuse their source, enterprise editions or branding. |

## Remaining distribution gates

Before wider distribution, reconcile the source inventory against each actual archive, web bundle and image. Include Node, PostgreSQL, operating system libraries, architecture-specific binaries and any separately supplied viewers, fonts or tools. This npm report cannot attest to container contents. Collect missing notices and any required source or source offers, then obtain independent licence and branding review of the exact deliverables.

## Runtime inventory for this candidate

The generated [npm CycloneDX document](sbom.cdx.json) lists 331 installed components on the build platform. The [AMD64 app and parser](docs/evidence/rc1/application.cdx.json) and [database](docs/evidence/rc1/postgres.cdx.json) inventories contain 450 and 46 component records respectively, including operating-system packages. These counts have different scopes and can overlap. The application runs on distroless Node 24, and the database derives from the official PostgreSQL 17 Alpine image. Preserve applicable image and package notices and review the layers, source offers, native libraries, fonts and licence obligations before any redistribution. The image archive is restricted to this engineering evaluation pending that review.
