import { test, expect } from "@playwright/test";

test("auth route exposes the login workflow entry point", async ({ page }) => {
  await page.goto("/auth?mode=login");
  await expect(page).toHaveURL(/\/auth\?mode=login/);
  await expect(
    page.getByRole("heading", {
      name: /Add Supabase keys to run protected workflows|Log into your account/i
    })
  ).toBeVisible();
});
