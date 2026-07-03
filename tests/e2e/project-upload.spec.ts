import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { APP_AUTH_SESSION_COOKIE } from "@/lib/auth/session-cookies";
import { signAppAuthSession } from "@/lib/auth/app-session";
import { getOptionalTrustedAuthHeaderSecret, isDatabaseConfigured, isSupabaseAuthConfigured } from "@/lib/env";
import { getPrisma } from "@/lib/server/prisma";

type E2eReadiness =
  | {
      ready: true;
      signingSecret: string;
    }
  | {
      ready: false;
      reason: string;
    };

async function getE2eReadiness(): Promise<E2eReadiness> {
  if (!isSupabaseAuthConfigured()) {
    return {
      ready: false,
      reason: "Supabase auth is not configured for protected-route E2E coverage."
    };
  }

  if (!isDatabaseConfigured()) {
    return {
      ready: false,
      reason: "DATABASE_URL is not configured for protected-route E2E coverage."
    };
  }

  const signingSecret = getOptionalTrustedAuthHeaderSecret();
  if (!signingSecret) {
    return {
      ready: false,
      reason: "Trusted auth signing is not configured for protected-route E2E coverage."
    };
  }

  try {
    await getPrisma().$queryRaw`select 1`;
  } catch {
    return {
      ready: false,
      reason: "The E2E database is not reachable."
    };
  }

  return {
    ready: true,
    signingSecret
  };
}

test("project multi-upload posts each selected file and refreshes the project workspace", async ({ context, page }) => {
  const readiness = await getE2eReadiness();
  if (!readiness.ready) {
    test.skip(true, readiness.reason);
    return;
  }

  const prisma = getPrisma();
  const userId = `e2e_user_${randomUUID()}`;
  const projectId = `e2e_project_${randomUUID().replaceAll("-", "")}`;
  const projectName = "E2E diligence workspace";
  const session = await signAppAuthSession({
    id: userId,
    email: "e2e-upload@example.com",
    name: "E2E Upload"
  }, readiness.signingSecret, 60 * 60);
  const uploadBodies: string[] = [];
  const uploadGate: { release: () => void } = {
    release: () => undefined
  };
  const uploadsCanComplete = new Promise<void>((resolve) => {
    uploadGate.release = resolve;
  });

  await context.addCookies([
    {
      name: APP_AUTH_SESSION_COOKIE,
      value: session,
      url: "http://127.0.0.1:3000",
      httpOnly: true,
      sameSite: "Lax"
    }
  ]);
  await page.route("**/api/documents/upload", async (route) => {
    const uploadIndex = uploadBodies.length + 1;
    uploadBodies.push(route.request().postData() ?? "");
    await uploadsCanComplete;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          documentId: `e2e_doc_${uploadIndex}`,
          status: "PROCESSING",
          queued: true,
          queueMode: "inngest"
        }
      })
    });
  });

  await prisma.project.create({
    data: {
      id: projectId,
      userId,
      name: projectName,
      description: "Project upload E2E fixture."
    }
  });

  try {
    await page.goto(`/dashboard/projects/${projectId}`);
    await expect(page.getByRole("heading", { name: projectName })).toBeVisible();

    await page.getByRole("button", { name: "Add documents" }).click();
    await expect(page.getByRole("heading", { name: "Upload files" })).toBeVisible();
    await expect(page.getByLabel(`Project: ${projectName}`)).toBeVisible();

    await page.getByLabel("Documents *", { exact: true }).setInputFiles([
      {
        name: "supplier-contract.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("supplier contract")
      },
      {
        name: "vendor-invoice.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("vendor invoice")
      }
    ]);
    await expect(page.getByText("2 files selected")).toBeVisible();
    await page.getByLabel(/Document type/i).selectOption("CONTRACT");
    await page.getByLabel(/Description/i).fill("Project renewal review");
    await page.getByRole("button", { name: "Upload", exact: true }).click();

    await expect(page.getByRole("status", { name: /Uploading documents, 0 of 2 complete/i })).toBeVisible();
    await expect.poll(() => uploadBodies.length).toBe(2);

    uploadGate.release();
    await expect(page.getByRole("heading", { name: "Upload files" })).toBeHidden();

    const uploadPayload = uploadBodies.join("\n");
    expect(uploadPayload).toContain(projectId);
    expect(uploadPayload).toContain("supplier-contract.pdf");
    expect(uploadPayload).toContain("vendor-invoice.pdf");
    expect(uploadPayload).toContain("supplier-contract");
    expect(uploadPayload).toContain("vendor-invoice");
    expect(uploadPayload).toContain("Project renewal review");
    expect(uploadPayload).toContain("CONTRACT");
  } finally {
    uploadGate.release();
    await prisma.project.deleteMany({
      where: {
        id: projectId,
        userId
      }
    });
  }
});
