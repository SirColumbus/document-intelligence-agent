import { readFileSync } from "fs";
import { join } from "path";

const nextConfig = readFileSync(join(process.cwd(), "next.config.mjs"), "utf8");
const qualityGates = readFileSync(join(process.cwd(), "QUALITY_GATES.md"), "utf8");
const workspaceLayout = readFileSync(join(process.cwd(), "src", "app", "(workspace)", "layout.tsx"), "utf8");

describe("production cache policy", () => {
  it("does not enable experimental Next.js router cache overrides", () => {
    expect(nextConfig).not.toContain("staleTimes");
    expect(nextConfig).not.toMatch(/\bexperimental\s*:/);
  });

  it("keeps authenticated workspace rendering dynamic", () => {
    expect(workspaceLayout).toContain('export const dynamic = "force-dynamic";');
    expect(workspaceLayout).toContain("getCurrentUser");
  });

  it("documents that production config must avoid experimental runtime flags", () => {
    expect(qualityGates).toContain("No experimental framework or runtime flags in production config.");
  });
});
