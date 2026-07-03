import { readFileSync } from "fs";
import { join } from "path";

const packageJson = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};
const operatorScript = readFileSync(join(process.cwd(), "scripts", "list-failed-storage-cleanups.ts"), "utf8");
const runbook = readFileSync(join(process.cwd(), "docs", "storage-cleanup-operator-runbook.md"), "utf8");

describe("storage cleanup operator workflow", () => {
  it("provides a documented read-only command for failed cleanup inspection", () => {
    expect(packageJson.scripts["storage-cleanup:failed"]).toBe("tsx scripts/list-failed-storage-cleanups.ts");
    expect(runbook).toContain("npm run storage-cleanup:failed");
    expect(runbook).toContain("The command is read-only.");
    expect(runbook).toContain("status = 'FAILED'");
  });

  it("keeps the failed-cleanup script scoped to inspection", () => {
    expect(operatorScript).toContain('status: "FAILED"');
    expect(operatorScript).toContain("findMany");
    expect(operatorScript).not.toContain("process.env");
    expect(operatorScript).not.toContain("update(");
    expect(operatorScript).not.toContain("updateMany(");
    expect(operatorScript).not.toContain("delete(");
    expect(operatorScript).not.toContain("deleteMany(");
    expect(operatorScript).not.toContain("deletePrivateFile");
  });
});
