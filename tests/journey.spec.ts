import { test, expect } from "@playwright/test";
import { randomUUID, createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
test("owner creates, requests approval and sends, separate browsers review and sign, owner renews", async ({
  page,
  browser,
}) => {
  const out = "output/playwright/";
  await mkdir(out, { recursive: true });
  const shot = async (name: string) =>
    page.screenshot({ animations: "disabled", path: out + name + ".png" });
  await page.goto("/");
  await page.getByRole("button", { name: "Create workspace" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await shot("login");
  await page.getByLabel("Full name").fill("Rowan Ellis");
  await page.getByLabel("Workspace name").fill("Haven Studio");
  await page.getByLabel("Setup key").fill(process.env.SETUP_KEY || "");
  await page.getByLabel("Email address").fill(randomUUID() + "@example.org");
  await page.getByLabel("Password", { exact: true }).fill(randomUUID());
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await shot("home-empty");
  await page.getByRole("button", { name: "New document" }).click();
  await page.getByLabel("Document title").fill("Design services agreement");
  await page
    .getByLabel("Document content")
    .fill(
      "## Project scope\n\nDesign and deliver the visual identity for a new gallery.\n\n## Fee\n\nGBP 4,200 on delivery.\n---\n## Additional terms\n\nConfirmation écrite · Υπογραφή",
    );
  await page.getByRole("button", { name: "Recipients", exact: true }).click();
  for (const [i, name] of ["Alex Cole", "Jamie Reed"].entries()) {
    if (i) await page.getByRole("button", { name: "Add recipient" }).click();
    await page.getByLabel("Recipient name").nth(i).fill(name);
    await page
      .getByLabel("Recipient email")
      .nth(i)
      .fill("recipient" + i + "@example.org");
    if (!i)
      await page
        .getByLabel("Role", { exact: true })
        .nth(i)
        .selectOption("approver");
  }
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.locator(".paper img").first()).toBeVisible();
  await shot("studio");
  await page.getByRole("button", { name: "Fields", exact: true }).click();
  await page.getByRole("button", { name: "signature", exact: true }).click();
  await page
    .getByRole("button", { name: "signature", exact: true })
    .last()
    .press("ArrowRight");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await shot("fields");
  await page.getByRole("button", { name: "Request approval" }).click();
  await expect(
    page.getByText("Content and routing checks passed"),
  ).toBeVisible();
  await expect(page.locator("dialog .paper img")).toHaveCount(2);
  await shot("review");
  await page.getByRole("button", { name: "Lock and request approval" }).click();
  for (const reviewer of [true, false]) {
    if (!reviewer)
      await page.getByRole("button", { name: "Send for signature" }).click();
    const url = await page
      .getByRole("link", { name: "Open personal link" })
      .getAttribute("href");
    const person = await browser.newPage({
      viewport: { width: reviewer ? 1024 : 390, height: reviewer ? 800 : 844 },
    });
    if (!url) throw Error("Missing personal link");
    await person.goto(url);
    if (!reviewer) {
      await expect(person.locator(".paper img").first()).toBeVisible();
      await person.screenshot({
        path: out + "next-mobile.png",
        animations: "disabled",
      });
      expect(
        await person.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(390);
    }
    await person.getByRole("button", { name: "Next · 2 remaining" }).click();
    await expect(person.getByLabel("Your full name")).toBeFocused();
    await person
      .getByLabel("Your full name")
      .fill(reviewer ? "Alex Cole" : "Jamie Reed");
    await person.getByRole("checkbox").check();
    await expect(person.locator(".paper img").first()).toBeVisible();
    await expect(person.locator(".paper").first()).toContainText(
      "Project scope",
    );
    await person.screenshot({
      path: out + (reviewer ? "approval" : "signing-mobile") + ".png",
      fullPage: true,
    });
    await person
      .getByRole("button", {
        name: reviewer ? "Approve document" : "Sign document",
      })
      .click();
    await expect(
      person.getByRole("heading", {
        name: reviewer ? "Approval recorded" : "Signature recorded",
      }),
    ).toBeVisible();
    if (!reviewer) {
      await person.screenshot({
        path: out + "recipient-complete.png",
        fullPage: true,
      });
      const take = person.waitForEvent("download");
      await person.getByRole("button", { name: "Save signed PDF" }).click();
      expect((await take).suggestedFilename()).toBe("signed-agreement.pdf");
      await expect(person.getByText("Signed copy saved")).toBeVisible();
      expect(person.url()).not.toContain("/sign/");
    }
    await person.close();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  }
  await expect(page.getByRole("link", { name: "Signed PDF" })).toBeVisible();
  await page.getByLabel("Contract value").fill("4200");
  await page.getByLabel("Counterparty").fill("Elm Gallery");
  await page.getByLabel("End date").fill("2030-12-15");
  await page.getByRole("button", { name: "Save terms" }).click();
  await expect(
    page.getByText("Updated terms", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator(".paper img").first()).toBeVisible();
  await shot("agreement");
  await page.getByRole("button", { name: "Verify files" }).click();
  await expect(
    page.getByText("All three files match", { exact: true }),
  ).toBeVisible();
  await shot("verified");
  const take = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download evidence pack" }).click();
  const bundle = await take;
  await bundle.saveAs(out + "evidence-example.zip");
  const { readFile } = await import("node:fs/promises");
  const { unzipSync } = await import("fflate");
  const parts = unzipSync(await readFile(await bundle.path()));
  expect(Object.keys(parts)).toEqual(
    expect.arrayContaining([
      "source.pdf",
      "final.pdf",
      "certificate.pdf",
      "proof.json",
      "public-key.pem",
      "SHA256SUMS",
    ]),
  );
  await page.getByLabel("Compare a PDF").setInputFiles({
    name: "copy.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(parts["final.pdf"]),
  });
  await expect(page.getByText("Exact match to the signed PDF")).toBeVisible();
  await page.getByLabel("Compare a PDF").setInputFiles({
    name: "changed.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.concat([
      Buffer.from(parts["final.pdf"]),
      Buffer.from("changed"),
    ]),
  });
  await expect(
    page.getByText("No match to any of the three files"),
  ).toBeVisible();
  await page
    .locator("dialog")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await page.getByRole("button", { name: "Start renewal" }).click();
  await expect(page.getByLabel("Document title")).toHaveValue(/Renewal/);
  await page.getByRole("button", { name: "Save and close" }).click();
  await page.getByRole("link", { name: "Home" }).click();
  await page.getByText("Recent documents").waitFor();
  await shot("home");
  for (const [width, height] of [
    [834, 1112],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await shot("home-" + width);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.getByRole("button", { name: "Switch theme" }).click();
  await page.locator("[data-mode=dark]").waitFor();
  await shot("home-dark");
  await page.setViewportSize({ width: 1440, height: 960 });
  for (const name of [
    "Documents",
    "Templates",
    "Approvals",
    "Contacts",
    "Activity",
    "Agreements",
    "Settings",
  ]) {
    await page.getByRole("link", { name, exact: true }).click();
    await page.getByRole("heading", { name, exact: true }).waitFor();
    if (name === "Settings")
      await page.getByText("Two-step sign-in", { exact: true }).waitFor();
    await shot(name.toLowerCase());
    if (name === "Agreements") {
      await page.getByRole("button", { name: "Calendar", exact: true }).click();
      await page
        .getByLabel("Jump to a month with events")
        .selectOption("2030-11");
      await page
        .getByRole("button", { name: /15 Nov 2030, 1 event, Notice deadline/ })
        .click();
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: /Export month/ }).click();
      const file = await download;
      expect(file.suggestedFilename()).toBe("ownvero-sign-2030-11.ics");
      const { readFile } = await import("node:fs/promises");
      expect(await readFile(await file.path(), "utf8")).toContain(
        "DTSTART;VALUE=DATE:20301115",
      );
      await page.screenshot({
        path: out + "calendar.png",
        fullPage: true,
        animations: "disabled",
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: out + "calendar-mobile.png",
        fullPage: true,
        animations: "disabled",
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(390);
      await page.setViewportSize({ width: 1440, height: 960 });
    }
  }
});

test("import PDF pages and DOCX text, rotate, reorder, save and recover a previous revision", async ({
  page,
}) => {
  const { PDFDocument } = await import("pdf-lib");
  const { strToU8, zipSync } = await import("fflate");
  const pdf = await PDFDocument.create();
  pdf.addPage([400, 500]).drawText("First page", { x: 24, y: 325 });
  pdf.addPage([500, 400]).drawText("Second page", { x: 24, y: 245 });
  const docx = zipSync({
    "word/document.xml": strToU8(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Final appendix</w:t></w:r></w:p></w:body></w:document>',
    ),
  });
  const result = await page.request.post("/api/setup", {
    headers: { origin: process.env.APP_URL || "" },
    data: {
      workspace: "Paper Studio",
      key: process.env.SETUP_KEY,
      email: randomUUID() + "@example.org",
      name: "Olivia Rowe",
      password: randomUUID(),
    },
  });
  expect(result.ok()).toBeTruthy();
  await page.goto("/");
  await page.getByRole("button", { name: "New document" }).click();
  const content = page.getByLabel("Document content");
  const pdfBytes = Buffer.from(await pdf.save());
  await page.getByLabel("Import files").setInputFiles([
    {
      name: "Brief.pdf",
      mimeType: "application/pdf",
      buffer: pdfBytes,
    },
    {
      name: "Appendix.docx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from(docx),
    },
  ]);
  await expect(content).toHaveValue(/Final appendix/, { timeout: 20_000 });
  await page.getByTitle("Move down").first().click();
  await expect(content).toHaveValue(/^\[page:1\]/);
  await page.getByTitle("Rotate page").first().click();
  await expect(page.locator(".paper img")).toHaveCount(3);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(content).toHaveValue(/Final appendix/);
  await expect(page.locator(".paper img")).toHaveCount(3, { timeout: 20_000 });
  const originals = page.getByText("Original files (2)");
  await originals.click();
  const { readFile } = await import("node:fs/promises");
  const take = page.waitForEvent("download");
  await page.getByRole("button", { name: "Brief.pdf" }).click();
  expect(await readFile(await (await take).path())).toEqual(pdfBytes);
  await page.screenshot({
    path: "output/playwright/originals.png",
    animations: "disabled",
  });
  await originals.click();
  await content.fill("New revision");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByTitle("Version history").click();
  await page.locator("dialog select").selectOption({ index: 1 });
  await expect(page.locator("dialog pre").first()).toContainText(
    "Final appendix",
  );
  await page.getByRole("button", { name: "Restore as draft" }).click();
  await expect(content).toHaveValue(/Final appendix/);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "output/playwright/studio-mobile.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});

test("title variables and keyboard block arrangement survive refresh", async ({
  page,
}) => {
  const res = await page.request.post("/api/setup", {
    headers: { origin: process.env.APP_URL || "" },
    data: {
      workspace: "Content Studio",
      key: process.env.SETUP_KEY,
      email: randomUUID() + "@example.org",
      name: "Morgan Reid",
      password: randomUUID(),
    },
  });
  expect(res.ok()).toBeTruthy();
  await page.goto("/");
  await page.getByRole("button", { name: "New document" }).click();
  await page.getByLabel("Document title").fill("Services for {{buyer}}");
  await page
    .getByLabel("Document content")
    .fill("## Scope" + "\n\n" + "Delivery" + "\n\n" + "Review");
  await page.getByLabel("buyer", { exact: true }).fill("Haven");
  await page.getByText("Arrange content", { exact: true }).click();
  await page.getByRole("button", { name: "Move block 3 up" }).click();
  await expect(page.getByLabel("Document content")).toHaveValue(
    "## Scope\n\nReview\n\nDelivery",
  );
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("buyer", { exact: true })).toHaveValue("Haven");
  await expect(page.locator(".paper").first()).toContainText(
    "Services for Haven",
  );
  const body = page.getByLabel("Document content");
  await body.fill("Monthly fee GBP 800. Notice period 14 days.");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await body.fill("Monthly fee GBP 950. Notice period 30 days.");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByTitle("Version history").click();
  await page.locator("dialog select").selectOption({ index: 1 });
  await expect(page.getByText("2 body changes")).toBeVisible();
  await page.screenshot({
    path: "output/playwright/redline.png",
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Revert change 1" }).click();
  await expect(page.locator("dialog pre").last()).toContainText(
    "Monthly fee GBP 800. Notice period 30 days.",
  );
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByTitle("Undo", { exact: true }).click();
  await expect(body).toHaveValue("Monthly fee GBP 950. Notice period 30 days.");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});
test("an independent account signs by link without sender access, and suspended staff lose their sessions", async ({
  page,
  browser,
}) => {
  const headers = { origin: process.env.APP_URL || "" };
  const post = async (who: typeof page, path: string, data: unknown) => {
    const r = await who.request.post("/api/" + path, { headers, data });
    expect(r.status(), path).toBe(200);
    return r.json();
  };
  const other = await browser.newPage(),
    staff = await browser.newPage();
  const email = randomUUID() + "@example.org";
  const memberEmail = randomUUID() + "@example.org";
  await post(page, "setup", {
    key: process.env.SETUP_KEY,
    name: "Taylor North",
    email: randomUUID() + "@example.org",
    password: randomUUID(),
    workspace: "Paper Studio",
  });
  await post(other, "setup", {
    key: process.env.SETUP_KEY,
    name: "Mira Lee",
    email,
    password: randomUUID(),
    workspace: "Atelier",
  });
  const { id } = await post(page, "documents", {
    draft: {
      title: "Atelier commission",
      body: "Deliver the completed work by 1 March 2030.",
      parties: [
        { email, name: "Mira Lee", role: "signer", order: 1, otp: false },
      ],
    },
  });
  const path = "documents/" + id;
  const preview = await page.request.post("/api/preview", {
    headers,
    data: (await (await page.request.get("/api/" + path)).json()).draft,
  });
  expect(preview.status()).toBe(200);
  await post(page, path + "/route", {
    revision: 1,
    reviewed: createHash("sha256")
      .update(await preview.body())
      .digest("hex"),
  });
  expect((await other.request.get("/api/" + path)).status()).toBe(404);
  const { links } = await (await page.request.get("/api/" + path)).json();
  await other.goto(links[0].url);
  await other.getByLabel("Your full name").fill("Mira Lee");
  await other.getByRole("checkbox").check();
  await other.getByRole("button", { name: "Sign document" }).click();
  await expect(
    other.getByRole("heading", { name: "Signature recorded" }),
  ).toBeVisible();
  expect(
    (await other.request.get("/api/" + path + "/file/final")).status(),
  ).toBe(404);
  expect(
    (await page.request.get("/api/" + path + "/file/final")).status(),
  ).toBe(200);
  const { key } = await post(page, "settings/invite", {
    role: "editor",
    email: memberEmail,
  });
  await post(staff, "setup", {
    key,
    name: "River Kay",
    email: memberEmail,
    password: randomUUID(),
  });
  await page.goto("/#/Settings");
  page.on("dialog", (d) => d.accept());
  await page.getByLabel("Access for River Kay").selectOption("suspended");
  await expect(page.getByText("Changes saved", { exact: true })).toBeVisible();
  await page.getByText("Recent access changes").click();
  await expect(page.getByText(/changed .* to suspended/)).toBeVisible();
  expect((await staff.request.get("/api/workspace")).status()).toBe(401);
  await other.close();
  await staff.close();
});

test("guided preparation connects the brief, recipient and price to an editable agreement", async ({
  page,
}) => {
  const result = await page.request.post("/api/setup", {
    headers: { origin: process.env.APP_URL || "" },
    data: {
      workspace: "Haven Studio",
      key: process.env.SETUP_KEY,
      email: randomUUID() + "@example.org",
      name: "Rowan Ellis",
      password: randomUUID(),
    },
  });
  expect(result.ok()).toBeTruthy();
  await page.goto("/");
  const started = Date.now();
  await page.getByRole("button", { name: "Guide me through it" }).click();
  await page.getByLabel("Signer’s name").fill("Jamie Reed");
  await page.getByLabel("Signer’s email").fill("jamie@example.org");
  await page.getByLabel("Client or counterparty").fill("Elm Gallery");
  await page.getByLabel("Payment terms in days").fill("30");
  await page
    .getByLabel("Project scope")
    .fill(
      "Create the exhibition identity and a wayfinding system for the gallery’s spring programme.",
    );
  await page.getByLabel("Project fee (optional)").fill("8200");
  await page.screenshot({
    path: "output/playwright/guided.png",
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Open editable draft" }).click();
  await expect(page.getByLabel("Document title")).toHaveValue(/Elm Gallery/);
  await expect(page.getByLabel("Document content")).toHaveValue(/wayfinding/);
  await page
    .getByRole("button", { name: "Send for signature", exact: true })
    .click();
  await expect(
    page.getByText("Content and routing checks passed"),
  ).toBeVisible();
  await expect(page.locator("dialog .paper").first()).toContainText("8200");
  await page.getByRole("button", { name: /Review · Recipients/ }).click();
  await expect(page.getByLabel("Recipient email")).toHaveValue(
    "jamie@example.org",
  );
  await page
    .getByRole("button", { name: "Send for signature", exact: true })
    .click();
  await page.getByRole("button", { name: "Lock and create links" }).click();
  await expect(
    page.getByRole("link", { name: "Open personal link" }),
  ).toBeVisible();
  console.log(
    "Guided draft to manual signing link (automated ms)",
    Date.now() - started,
  );
});

test("owner enables two-step sign-in and consumes a recovery code in a new browser", async ({
  page,
  browser,
}) => {
  const { TOTP, Secret } = await import("otpauth");
  const email = randomUUID() + "@example.org",
    password = randomUUID();
  const result = await page.request.post("/api/setup", {
    headers: { origin: process.env.APP_URL || "" },
    data: {
      workspace: "Haven Studio",
      key: process.env.SETUP_KEY,
      email,
      name: "Rowan Ellis",
      password,
    },
  });
  expect(result.ok()).toBeTruthy();
  await page.goto("/");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Set up authenticator" }).click();
  await page.getByLabel("Current password").fill(password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const key = await page.locator("dialog code").textContent();
  if (!key) throw Error("Missing enrolment code");
  await page
    .getByLabel("Authenticator code", { exact: true })
    .fill(new TOTP({ secret: Secret.fromBase32(key) }).generate());
  await page.getByRole("button", { name: "Enable two-step sign-in" }).click();
  const codes = (await page.locator("dialog pre").innerText())
    .trim()
    .split("\n");
  expect(codes.length).toBe(8);
  await page.getByRole("button", { name: "I’ve saved my codes" }).click();
  await expect(page.getByText(/8 recovery codes left/)).toBeVisible();
  const device = await browser.newPage();
  await device.goto(process.env.APP_URL || "http://127.0.0.1:4317");
  await device.getByRole("button", { name: "Sign in", exact: true }).click();
  await device.getByLabel("Email address").fill(email);
  await device.getByLabel("Password", { exact: true }).fill(password);
  await device.getByText("Use an authenticator or recovery code").click();
  await device
    .getByLabel("Authenticator or recovery code", { exact: true })
    .fill(codes[0]);
  await device.getByRole("button", { name: "Sign in", exact: true }).click();
  await device.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(device.getByText(/7 recovery codes left/)).toBeVisible();
  expect((await page.request.get("/api/workspace")).status()).toBe(401);
  await device.close();
});
