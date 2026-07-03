import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";

const sourceRoot = join(process.cwd(), "src");
const allowedEnvFile = join(sourceRoot, "lib", "env.ts");

function collectSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = join(directory, entry.name);

    if (entry.isDirectory()) {
      return collectSourceFiles(entryPath);
    }

    if (!entry.isFile() || (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx"))) {
      return [];
    }

    return [entryPath];
  });
}

test("keeps direct environment reads inside src/lib/env.ts", () => {
  const offenders = collectSourceFiles(sourceRoot)
    .filter((filePath) => filePath !== allowedEnvFile)
    .filter((filePath) => readFileSync(filePath, "utf8").includes("process.env"))
    .map((filePath) => relative(process.cwd(), filePath));

  expect(offenders).toEqual([]);
});
