import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ZodError } from "zod";
import { aggregateEvalResults, parseChecklistFixture, scoreChecklistFixture, type ChecklistEvalResult } from "./checklist-eval";
import { runPerformanceEval } from "./performance-eval";

const fixturesDir = join(process.cwd(), "evals", "fixtures");

function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function formatParseFailure(fileName: string, error: unknown): ChecklistEvalResult {
  const reason = error instanceof ZodError
    ? error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")
    : error instanceof Error
      ? error.message
      : "Unknown parse error";

  return {
    fixtureId: fileName,
    passed: false,
    summary: {
      jsonValidityRate: 0,
      documentTypeAccuracy: 0,
      fieldExtractionAccuracy: 0,
      hallucinationRate: 1,
      citationSupportRate: 0,
      checklistFixtureCount: 1,
      expectedFindingCount: 0,
      candidateFindingCount: 0
    },
    findingScores: [],
    failures: [`Invalid eval fixture: ${reason}`]
  };
}

const fixtureFiles = readdirSync(fixturesDir)
  .filter((fileName) => fileName.endsWith(".json"))
  .sort();

const results: ChecklistEvalResult[] = fixtureFiles.length === 0 ? [
  {
    fixtureId: "evals/fixtures",
    passed: false,
    summary: {
      jsonValidityRate: 0,
      documentTypeAccuracy: 0,
      fieldExtractionAccuracy: 0,
      hallucinationRate: 1,
      citationSupportRate: 0,
      checklistFixtureCount: 0,
      expectedFindingCount: 0,
      candidateFindingCount: 0
    },
    findingScores: [],
    failures: ["No eval fixtures were found."]
  }
] : fixtureFiles.map((fileName) => {
  try {
    const fixture = parseChecklistFixture(readJsonFile(join(fixturesDir, fileName)));
    return scoreChecklistFixture(fixture);
  } catch (error) {
    return formatParseFailure(fileName, error);
  }
});

const checklistPassed = results.every((result) => result.passed);
const summary = aggregateEvalResults(results);
const performance = runPerformanceEval();
const passed = checklistPassed && performance.status === "passed";

console.log(JSON.stringify({
  status: passed ? "passed" : "failed",
  gates: {
    checklistQuality: checklistPassed ? "passed" : "failed",
    performance: performance.status
  },
  summary,
  results,
  performance
}, null, 2));

if (!passed) {
  process.exitCode = 1;
}
