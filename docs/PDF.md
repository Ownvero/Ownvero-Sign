# Document rendering and evidence

Review uses the PDF persisted at freeze. Completion checks its SHA-256 before parsing that internally generated file and writing marks to a derived copy. Archive imports bypass this path. The separate certificate includes both fingerprints, the audit-chain head supplied at completion, consent and participant decisions. Subsequent events may advance the chain.

Use one line per block. Prefix headings with one to three hashes and a space. Surround a phrase with double asterisks for bold. Use a hyphen and space for list items and a standalone `---` for a page break. Separate columns with ` || `. For a table, start and end each row with a pipe and put pipes between cells. The first row is the header. Rows stay together. Text pages use A4.

`[image:0]` places the first image inline. `[page:0]` places it edge-to-edge on a separate page at its own aspect ratio. New visual imports retain the visible PDF viewport in points. Rotation swaps those dimensions. Visual pages are images. The optional editable text path drops layout and requires a source text layer. PDF and DOCX originals are separate, access-controlled files. Detected forms, signatures and annotations stay in original-only files. Older visual imports without source bytes cannot be reconstructed automatically. See [upload processing, isolation and fidelity limits](UPLOADS.md).

Limits include 100 pages, eight columns and 100,000 compiled characters. Noto Sans supports Latin, Greek and Cyrillic. Unsupported glyphs are rejected. The script face is used only for supported signatures. Embedding Noto Sans in full prevents missing glyphs seen with subsetting and increases file size. Field positions are fractions from the upper-left corner. A text value too long for a box receives a numbered reference to its full value in the completion record. Review placement for overlap before sending.

## Operator signing

Mount a password-protected RSA PKCS#12 file read-only, set `SEAL_PATH` to its path and provide `SEAL_PASSWORD` using a secret manager. Keep keys outside the repository and web root. Test rotation and retain verification certificates. Setting a bad path or password fails completion. Leaving the path unset produces PDFs without embedded operator signatures.

With a key configured, both completed PDF and certificate receive detached SHA-256 CMS signatures over PDF byte ranges. Signing time is a local assertion. No trusted timestamp, embedded revocation store, archival timestamp renewal, external identity validation, PAdES LT/LTA, advanced or qualified status is claimed. The operator key identifies the installation. Each participant’s signature is an electronic act recorded separately.

## Verify files in a browser

Open a completed V2 agreement and select **Verify files**. The browser requests the installation public key, proof and all three PDFs. It verifies the Ed25519 signature, record identifier, SHA-256 fingerprints and ordered history through the completion event. A selected comparison PDF is hashed locally. The evidence ZIP includes a public key, proof, three PDFs, instructions and checksums. Preserve any supporting attachments separately.

A compromised installation could replace its public key and evidence together. Verify the pack offline using an independently authenticated copy of the original public key. An unsupported browser or a changed key can prevent verification. Review embedded operator signatures independently. The browser check makes no determination about signer identity or certificate trust.

## Verification

Run `node --import tsx --test tests/pdf.test.ts` after installing dependencies. The seal test requires OpenSSL or LibreSSL. It generates and removes an ephemeral keypair, verifies the covered bytes of both outputs, rejects altered bytes and tests incorrect credentials. Compare `shasum -a 256 source.pdf final.pdf` against the certificate. Review pages via `pdftoppm -r 120 -png final.pdf page`.

For a local test certificate, run the following with pyHanko. This example pins an independently provisioned test certificate as its own trust anchor.

```python
from pyhanko.keys import load_cert_from_pemder
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko_certvalidator import ValidationContext

for path in ['final.pdf', 'certificate.pdf']:
    with open(path, 'rb') as stream:
        signatures = PdfFileReader(stream).embedded_signatures
        assert len(signatures) == 1
        context = ValidationContext(
            trust_roots=[load_cert_from_pemder('cert.pem')], allow_fetching=False
        )
        status = validate_pdf_signature(signatures[0], signer_validation_context=context)
        assert status.intact and status.valid and status.trusted
        assert status.coverage.name == 'ENTIRE_FILE'
        print(path, status.summary())
```

12 December 2026 local check used pyHanko 0.38.2 and a disposable self-signed root. Both files passed full-file coverage and cryptographic validation under that test root. A two-page consulting agreement produced a three-page signed PDF and one-page certificate. pypdf 7.3.1 extracted Greek, Cyrillic and accented Latin text and matched both SHA-256 fingerprints. Poppler rendering was visually inspected after correcting missing glyphs. This evidence applies to test files only.

## Right-to-left text

Single-script Arabic and Hebrew paragraphs, headings, document titles, headers, footers and table cells use full Noto Sans faces on demand. Fontkit shapes complete words and the renderer positions each word from the right edge. Western numeric tokens such as 12 or 125.50 retain their internal order. Use separate paragraphs or table cells when changing scripts. Recipient names, typed marks and field values retain the existing Latin, Greek and Cyrillic validation.

Use plain unpointed Hebrew or standard Arabic letters. Combining marks, unsupported letters, mixed-script runs, inline emphasis and oversized words are rejected in this mode. It does not implement the complete Unicode Bidirectional Algorithm. Check each language in an independent PDF viewer. When comparing extracted Arabic, apply Unicode NFKC normalisation and account for viewer-inserted directional markers. Preserve original bytes for any signature verification.

The [right-to-left regression](../tests/rtl.test.ts) renders and extracts text from a frozen copy, completed PDF and certificate. A separate synthetic review PDF was independently rendered with Poppler and checked with pdftotext. This is a display check, with no claim of accessibility certification or language review.

## Image descriptions

After adding an image or importing a visual PDF page, expand **Write → Image descriptions** and describe each image in up to 1,200 characters. For example, describe a diagram's conclusions and include the labels that change its meaning. Supply a reviewed transcription for text-only scans or use an accessible source when the description would be too long.

Every description appears in the PDF as selectable text in an appendix that references the displayed page. The image also has a PDF marked-content figure with an Alt property. Reordering pages changes the references. Repeated placements repeat the description. Check the appendix and placement before sharing. Descriptions form part of the reviewed PDF bytes. The appendix is available to every recipient.

The appendix keeps existing content pages in place. It adds pages to the signed document. This is partial accessibility support. The PDF lacks a full tagged reading order and PDF/UA certification. Screen reader behaviour requires separate validation.
