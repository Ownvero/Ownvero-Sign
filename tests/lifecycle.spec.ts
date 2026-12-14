import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("request, guest redline, policy review, signature and linked renewal", async ({
  page,
  browser,
}) => {
  test.setTimeout(180000);
  const origin = process.env.APP_URL || "http://127.0.0.1:4317";
  const setup = async (
    p: Page,
    key: string | undefined,
    name: string,
    email: string,
  ) => {
    const r = await p.request.post(origin + "/api/setup", {
      headers: { origin },
      data: {
        key,
        name,
        email,
        workspace: "Avon Workshop",
        password: randomUUID(),
      },
    });
    expect(r.ok()).toBeTruthy();
  };
  await setup(
    page,
    process.env.SETUP_KEY,
    "Mia",
    randomUUID() + "@example.org",
  );
  const editor = await browser.newPage({
    viewport: { width: 1280, height: 850 },
  });
  const email = randomUUID() + "@example.org";
  const invited = await page.request.post(origin + "/api/settings/invite", {
    headers: { origin },
    data: { role: "editor", email },
  });
  await setup(editor, (await invited.json()).key, "Luca", email);
  await page.goto("/#/Approvals");
  await page.getByText(/Workspace approval rules/).click();
  await page.getByLabel("Rule name").fill("Annual maintenance");
  await page
    .getByRole("combobox", { name: "Reviewer", exact: true })
    .selectOption({ label: email });
  await page.getByLabel("Department").fill("Facilities");
  await page.getByRole("button", { name: "Add approval rule" }).click();
  await expect(page.getByText(/Workspace approval rules · 1/)).toBeVisible();
  await page.getByRole("link", { name: "Documents", exact: true }).click();
  await page.getByText("Contract requests", { exact: true }).click();
  await page.getByLabel("Requested title").fill("Equipment support");
  await page
    .getByLabel("Brief for the editor")
    .fill("Review the service warranty.");
  await page.getByLabel("Department").fill("Facilities");
  await page.getByLabel("Counterparty").fill("Avon Foundry");
  await page.getByLabel("Contract type").fill("Services");
  await page.getByRole("button", { name: "Submit request" }).click();
  await page.getByText("Equipment support · Open").click();
  await page.getByRole("button", { name: "Accept and draft" }).click();
  const text = page.getByLabel("Document content");
  await expect(text).toHaveValue("");
  await text.fill("Warranty lasts twelve months.");
  await page.getByText("Negotiate a passage").click();
  await text.selectText();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Create guest link" }).click();
  const link = await page.getByLabel("Private discussion link").inputValue();
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  await guest.goto(link);
  await guest
    .getByLabel("Proposed wording")
    .fill("Warranty lasts eighteen months.");
  await guest.getByLabel("Comment").fill("Align with the service period.");
  await guest.getByRole("button", { name: "Propose change" }).click();
  await expect(guest.getByText("Align with the service period.")).toBeVisible();
  await guest.screenshot({
    path: "output/playwright/discussion.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Refresh discussion" }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Accept latest proposal" }).click();
  await expect(text).toHaveValue("Warranty lasts eighteen months.");
  await guest.getByRole("button", { name: "Refresh discussion" }).click();
  await expect(guest.getByRole("alert")).toContainText("discussion is closed");
  await page.getByRole("button", { name: "Recipients", exact: true }).click();
  await page.getByLabel("Recipient name").fill("Chris Lang");
  await page.getByLabel("Recipient email").fill("chris@example.org");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await editor.goto(origin + "/#/Approvals");
  await editor.getByRole("button", { name: "Review version" }).click();
  await expect(
    editor.getByText("Content and routing checks passed"),
  ).toBeVisible();
  await editor.getByRole("button", { name: "Approve version" }).click();
  await expect(editor.getByText("Approved", { exact: true })).toBeVisible();
  await editor.close();
  await page.getByRole("button", { name: "Send for signature" }).click();
  await page.getByRole("button", { name: "Lock and create links" }).click();
  const personal = await page
    .getByRole("link", { name: "Open personal link" })
    .getAttribute("href");
  expect(personal).toBeTruthy();
  await guest.goto(personal || "");
  await guest.getByLabel("Your full name").fill("Chris Lang");
  await guest.getByRole("checkbox").check();
  await guest.getByRole("button", { name: "Sign document" }).click();
  await expect(
    guest.getByRole("heading", { name: "Signature recorded" }),
  ).toBeVisible();
  await guest.close();
  await page.reload();
  await page.getByRole("button", { name: "Start renewal" }).click();
  await expect(page.getByLabel("Document title")).toHaveValue(/Renewal/);
});
