import { expect, test } from "@playwright/test";
import { randomUUID, verify } from "node:crypto";
import { readFile } from "node:fs/promises";

test("personalised batch previews, public form review, interrupted signature and cross-device receipt", async ({
  page,
  browser,
}) => {
  const headers = { origin: process.env.APP_URL || "" };
  const setup = await page.request.post("/api/setup", {
    headers,
    data: {
      name: "Nora",
      email: randomUUID() + "@example.org",
      workspace: "Brook Studio",
      password: randomUUID(),
      key: process.env.SETUP_KEY,
    },
  });
  expect(setup.status()).toBe(200);
  const draft = {
    title: "Studio terms",
    body: "Welcome {{client}}",
    parties: [
      {
        name: "Sample",
        email: "sample@example.org",
        role: "signer",
        order: 1,
        otp: false,
      },
    ],
  };
  const { id } = await (
    await page.request.post("/api/documents", { headers, data: { draft } })
  ).json();
  await page.goto("/#/document/" + id);
  await page.getByRole("button", { name: "Recipients", exact: true }).click();
  await page.getByText("Bulk sending and reusable forms").click();
  await page
    .getByLabel("One name and email per line", { exact: false })
    .fill("Rae Mason, rae@example.org\nTim Murray, tim@example.org");
  await page
    .getByRole("button", { name: "Review individual requests" })
    .click();
  await expect(page.locator("dialog .paper")).toContainText(
    "Welcome Rae Mason",
  );
  await page.getByRole("button", { name: "Accept and review next" }).click();
  await expect(page.locator("dialog .paper")).toContainText(
    "Welcome Tim Murray",
  );
  await page
    .getByRole("button", { name: "Send all reviewed requests" })
    .click();
  await expect(page).toHaveURL(/#\/Documents$/);
  await page.goto("/#/document/" + id);
  await page.getByRole("button", { name: "Recipients", exact: true }).click();
  await page.getByText("Bulk sending and reusable forms").click();
  await page.getByRole("button", { name: "Review reusable form" }).click();
  await expect(page.locator("dialog .paper")).toContainText(
    "Welcome Recipient",
  );
  await page.getByRole("button", { name: "Publish form" }).click();
  const form = await page.getByLabel("Reusable form link").inputValue();
  const visitor = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  await visitor.goto(form);
  await visitor.getByLabel("Full name").fill("Alice Lane");
  await visitor.getByLabel("Email").fill("alice@example.org");
  await visitor.getByRole("button", { name: "Continue to review" }).click();
  await expect(visitor.locator("dialog .paper")).toContainText(
    "Welcome Alice Lane",
  );
  await visitor.getByRole("button", { name: "Start signing request" }).click();
  await visitor.getByLabel("Your full name").fill("Alice Lane");
  await visitor.getByRole("checkbox").check();
  await visitor.getByText("Protect against an interrupted connection").click();
  const download = visitor.waitForEvent("download");
  await visitor
    .getByRole("button", { name: "Save private retrieval key" })
    .click();
  const key = await readFile(await (await download).path());
  await visitor.route("**/api/recipient/act", async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.abort();
  });
  await visitor.getByRole("button", { name: "Sign document" }).click();
  await visitor
    .getByRole("button", { name: "Check an interrupted submission" })
    .click();
  await expect(
    visitor.getByRole("heading", { name: "Signature recorded" }),
  ).toBeVisible();
  await visitor.close();

  const recipient = await browser.newPage();
  await recipient.goto("/#/receipt");
  await recipient
    .getByLabel("Private key file")
    .setInputFiles({
      name: "ownvero-sign-private-key.txt",
      mimeType: "text/plain",
      buffer: key,
    });
  const receipt = recipient.waitForEvent("download");
  await recipient.getByRole("button", { name: "Save signed receipt" }).click();
  const signed = JSON.parse(
    await readFile(await (await receipt).path(), "utf8"),
  );
  const { publicKey } = await (
    await page.request.get("/api/public-key")
  ).json();
  expect(
    verify(
      null,
      Buffer.from(signed.payload),
      publicKey,
      Buffer.from(signed.signature, "base64"),
    ),
  ).toBe(true);
  const pdf = recipient.waitForEvent("download");
  await recipient.getByRole("button", { name: "Save signed PDF" }).click();
  expect((await pdf).suggestedFilename()).toBe("signed-agreement.pdf");
  await expect(recipient.getByText("Signed copy saved")).toBeVisible();
  await recipient.close();
});
