import { test, expect } from "@playwright/test";

test("home page exposes core entry points", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Document Intelligence Agent" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Upload a document/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /Open library/i })).toBeVisible();
});
