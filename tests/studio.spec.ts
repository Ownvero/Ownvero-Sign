import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
test("edit blocks directly, name a revision, change the document theme and use keyboard navigation", async ({
  page,
  baseURL,
}) => {
  const headers = { origin: String(baseURL) };
  const setup = await page.request.post("/api/setup", {
    headers,
    data: {
      key: process.env.SETUP_KEY,
      workspace: "Atelier North",
      name: "Alex Roe",
      email: randomUUID() + "@example.org",
      password: randomUUID(),
    },
  });
  expect(setup.ok()).toBeTruthy();
  const create = await page.request.post("/api/documents", {
    headers,
    data: {
      draft: {
        title: "Annual support",
        body: "## Service schedule\nOn site every Monday.\n\n| Item | Days |\n| Site visit | 3 |",
      },
    },
  });
  const { id } = await create.json();
  await page.goto("/#/document/" + id);
  await page.getByRole("button", { name: "Visual editor" }).click();
  await page
    .getByLabel("Block 2", { exact: true })
    .fill("On site every Thursday.");
  await page.getByLabel("Row 5, cell 2").fill("4");
  await page.getByLabel("Document theme").selectOption("Maritime");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.screenshot({
    path: "output/playwright/visual-editor.png",
    animations: "disabled",
  });
  await page.getByTitle("Version history").click();
  await page.getByLabel("Version name").fill("Reviewed by operations");
  await page.getByRole("button", { name: "Name version" }).click();
  await expect(page.locator("dialog select option:checked")).toContainText(
    "Reviewed by operations",
  );
  await page.reload();
  await expect(page.getByLabel("Document content")).toHaveValue(
    /Thursday.*\n\n.*\n.*4/,
  );
  await expect(page.getByLabel("Document theme")).toHaveValue("Maritime");
  await page.keyboard.press("Control+k");
  await page
    .getByLabel("Search by title, text, counterparty or workspace area")
    .fill("Reports");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Reports", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "output/playwright/reports.png",
    animations: "disabled",
  });
  for (const area of ["Calendar", "Integrations", "Intelligence"]) {
    await page.getByRole("link", { name: area, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: area, exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: "output/playwright/" + area.toLowerCase() + ".png",
      animations: "disabled",
    });
  }
});
