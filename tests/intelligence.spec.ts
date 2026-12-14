import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("question a prepared document, compare wording and publish a review rule", async ({
  page,
  baseURL,
}) => {
  const headers = { origin: String(baseURL) };
  const created = await page.request.post("/api/setup", {
    headers,
    data: {
      name: "Avery Miles",
      workspace: "Orchard Services",
      email: randomUUID() + "@example.org",
      password: randomUUID(),
      key: process.env.SETUP_KEY,
    },
  });
  expect(created.ok()).toBe(true);
  const clause = "Either party may terminate on 30 days’ written notice.";
  const title = "Garden maintenance agreement";
  const add = async (name: string, text: string) => {
    const created = await page.request.post("/api/documents", {
      headers,
      data: { draft: { title: name, body: text } },
    });
    expect(created.ok()).toBe(true);
    return (await created.json()).id as string;
  };
  const previous = await add(
    "Spring service agreement",
    "Maintenance starts on 2 March 2028.\nEither party may terminate on 60 days’ written notice.",
  );
  const current = await add(
    title,
    [
      "## Maintenance",
      "The supplier shall inspect all irrigation systems on 2028-05-01.",
      "The monthly fee is GBP 1,200.",
      "The agreement renews automatically each spring.",
      clause,
    ].join("\n"),
  );
  await page.goto("/#/Intelligence");
  await page.getByLabel("Document to review").selectOption(current);
  await page
    .getByLabel("Ask about this document")
    .fill("What notice is required to terminate?");
  const find = page.getByRole("button", { name: "Find passages" });
  await find.click();
  const results = page.locator('section[aria-live="polite"]');
  await expect(results).toContainText(clause);
  await expect(results).toContainText("Line 5");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: "output/playwright/intelligence.png",
    animations: "disabled",
  });
  await page
    .getByLabel("Ask about this document")
    .fill("What is the air freight surcharge?");
  await find.click();
  await expect(results).toContainText("No close match");
  await page
    .getByText("Compare with another document", { exact: true })
    .click();
  await page.getByLabel("Compare against").selectOption(previous);
  await page.getByRole("button", { name: "Compare text" }).click();
  await expect(
    page.getByText(/Line 2 · Either party may terminate on 60 days/),
  ).toBeVisible();
  await page
    .getByText("Manage the workspace playbook", { exact: true })
    .click();
  await page.getByLabel("Rule name").fill("Notice period");
  await page.getByLabel("Approved line").fill(clause);
  await page
    .getByLabel("Approved alternative (optional)")
    .fill("The cancellation notice period is 30 days.");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Publish rule" }).click();
  await expect(page.getByText("Notice period · Exact match")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.getByLabel("Document to review").selectOption(previous);
  await expect(page.getByText("Notice period · Check wording")).toBeVisible();
  await page
    .getByRole("button", { name: "Open document", exact: true })
    .click();
  await page.getByText("Approved wording · Playbook v1").click();
  await page.getByRole("button", { name: "Append alternative" }).click();
  await expect
    .poll(
      async () => {
        const response = await page.request.get("/api/documents/" + previous);
        return (await response.json()).draft.body;
      },
      { timeout: 20000 },
    )
    .toContain("The cancellation notice period is 30 days.");
});
