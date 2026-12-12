import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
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
  await page.getByRole("button", { name: "Set up workspace" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await shot("login");
  await page.getByRole("button", { name: "Set up workspace" }).click();
  await page.getByLabel("Full name").fill("Rowan Ellis");
  await page.getByLabel("Workspace name").fill("Haven Studio");
  await page.getByLabel("Setup key").fill(process.env.SETUP_KEY!);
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
  for (const reviewer of [true, false]) {
    if (!reviewer)
      await page.getByRole("button", { name: "Send for signature" }).click();
    const url = await page
      .getByRole("link", { name: "Open personal link" })
      .getAttribute("href");
    const person = await browser.newPage({
      viewport: { width: reviewer ? 1024 : 390, height: reviewer ? 800 : 844 },
    });
    await person.goto(url!);
    await person
      .getByLabel("Your full name")
      .fill(reviewer ? "Alex Cole" : "Jamie Reed");
    await person.getByRole("checkbox").check();
    await expect(person.locator(".paper img").first()).toBeVisible();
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
    await person.close();
    await page.reload();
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
    await shot(name.toLowerCase());
  }
});
