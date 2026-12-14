import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";

test("a studio reviews a quotation and opens a priced draft without sending", async ({
  page,
}) => {
  const created = await page.request.post("/api/setup", {
    headers: { origin: process.env.APP_URL || "" },
    data: {
      workspace: "Larch Print Co",
      name: "Mia Grey",
      email: randomUUID() + "@example.org",
      password: randomUUID(),
      key: process.env.SETUP_KEY,
    },
  });
  expect(created.ok()).toBeTruthy();
  await page.goto("/");
  await page.getByRole("button", { name: "Guide me through it" }).click();
  const form = page.locator("dialog");
  await form.getByLabel("Starting point").selectOption({ label: "Quotation" });
  await form.getByLabel("Signer’s name").fill("Jamie Reed");
  await form.getByLabel("Signer’s email").fill("jamie@example.org");
  await form.getByLabel("Client or counterparty").fill("Elm Gallery");
  await form.getByLabel("Reference number and title").fill("EG-047");
  await form.getByLabel("Quotation valid through").fill("2030-02-08");
  await form.getByLabel("Delivery date").fill("2030-02-01");
  await form.getByLabel("Payment terms in days").fill("14");
  await form
    .getByLabel("Description of work")
    .fill("Print and deliver 400 exhibition catalogues on recycled stock.");
  await form.getByLabel("Quoted price").fill("1475.50");
  const open = form.getByRole("button", { name: "Open editable draft" });
  await open.click();
  await expect(form.getByRole("alert")).toContainText("quotation deadline");
  await form.getByLabel("Delivery date").fill("2030-03-15");
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" && r.url().endsWith("/api/documents"),
  );
  await open.click();
  const { id } = await (await saved).json();
  await expect(page.getByLabel("Document title")).toHaveValue(
    "Quotation · Elm Gallery",
  );
  const record = await (await page.request.get("/api/documents/" + id)).json();
  expect(record.status).toBe("Draft");
  expect(record.draft.lines).toMatchObject([
    { price: "1475.50", name: "Quoted price" },
  ]);
  expect(record.terms.value).toBe("1475.50");
  await expect(page.locator(".paper").first()).toContainText("1475.50", {
    timeout: 20_000,
  });
  await mkdir("output/playwright", { recursive: true });
  await page.screenshot({
    path: "output/playwright/quotation.png",
    animations: "disabled",
  });
});
