import { z } from "zod";

const findingStatusSchema = z.enum(["FOUND", "AT_RISK", "NEEDS_REVIEW", "NOT_FOUND"]);
const riskLevelSchema = z.enum(["NONE", "LOW", "MEDIUM", "HIGH", "UNKNOWN"]);

const expectedFindingSchema = z
  .object({
    questionKey: z.string().trim().min(1),
    status: findingStatusSchema,
    riskLevel: riskLevelSchema,
    expectedAnswerContains: z.string().trim().min(1),
    requiredCitationQuote: z.string().trim().min(1)
  })
  .strict();

const candidateCitationSchema = z
  .object({
    quotedText: z.string().trim().min(1)
  })
  .strict();

const candidateFindingSchema = z
  .object({
    questionKey: z.string().trim().min(1),
    status: findingStatusSchema,
    riskLevel: riskLevelSchema,
    answer: z.string().trim().min(1),
    citations: z.array(candidateCitationSchema).min(1)
  })
  .strict();

const candidateOutputSchema = z
  .object({
    documentType: z.enum(["CONTRACT"]),
    findings: z.array(candidateFindingSchema).min(1)
  })
  .strict();

export const checklistFixtureSchema = z
  .object({
    id: z.string().trim().min(1),
    documentType: z.enum(["CONTRACT"]),
    title: z.string().trim().min(1),
    documentText: z.string().trim().min(1),
    expectedFindings: z.array(expectedFindingSchema).min(1),
    candidateOutput: candidateOutputSchema
  })
  .strict();

export type ChecklistFixture = z.infer<typeof checklistFixtureSchema>;
export type CandidateFinding = ChecklistFixture["candidateOutput"]["findings"][number];

export type FindingScore = {
  questionKey: string;
  statusMatches: boolean;
  riskLevelMatches: boolean;
  answerMatches: boolean;
  requiredCitationPresent: boolean;
  citationSupportedByDocument: boolean;
  passed: boolean;
};

export type EvalSummary = {
  jsonValidityRate: number;
  documentTypeAccuracy: number;
  fieldExtractionAccuracy: number;
  hallucinationRate: number;
  citationSupportRate: number;
  checklistFixtureCount: number;
  expectedFindingCount: number;
  candidateFindingCount: number;
};

export type ChecklistEvalResult = {
  fixtureId: string;
  passed: boolean;
  summary: EvalSummary;
  findingScores: FindingScore[];
  failures: string[];
};

const REQUIRED_THRESHOLDS = {
  jsonValidityRate: 1,
  documentTypeAccuracy: 1,
  fieldExtractionAccuracy: 1,
  hallucinationRate: 0,
  citationSupportRate: 1
} as const;

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function includesNormalized(haystack: string, needle: string): boolean {
  return normalizeText(haystack).includes(normalizeText(needle));
}

function findCandidateFinding(fixture: ChecklistFixture, questionKey: string): CandidateFinding | undefined {
  return fixture.candidateOutput.findings.find((finding) => finding.questionKey === questionKey);
}

function isCitationSupportedByDocument(fixture: ChecklistFixture, finding: CandidateFinding): boolean {
  return finding.citations.every((citation) => includesNormalized(fixture.documentText, citation.quotedText));
}

function hasRequiredCitation(finding: CandidateFinding, requiredCitationQuote: string): boolean {
  return finding.citations.some((citation) => includesNormalized(citation.quotedText, requiredCitationQuote));
}

function hasUnsupportedCitation(fixture: ChecklistFixture, finding: CandidateFinding): boolean {
  return finding.citations.some((citation) => !includesNormalized(fixture.documentText, citation.quotedText));
}

function buildFindingScore(fixture: ChecklistFixture, expected: ChecklistFixture["expectedFindings"][number]): FindingScore {
  const candidate = findCandidateFinding(fixture, expected.questionKey);
  if (!candidate) {
    return {
      questionKey: expected.questionKey,
      statusMatches: false,
      riskLevelMatches: false,
      answerMatches: false,
      requiredCitationPresent: false,
      citationSupportedByDocument: false,
      passed: false
    };
  }

  const statusMatches = candidate.status === expected.status;
  const riskLevelMatches = candidate.riskLevel === expected.riskLevel;
  const answerMatches = includesNormalized(candidate.answer, expected.expectedAnswerContains);
  const requiredCitationPresent = hasRequiredCitation(candidate, expected.requiredCitationQuote);
  const citationSupportedByDocument = isCitationSupportedByDocument(fixture, candidate);

  return {
    questionKey: expected.questionKey,
    statusMatches,
    riskLevelMatches,
    answerMatches,
    requiredCitationPresent,
    citationSupportedByDocument,
    passed: statusMatches && riskLevelMatches && answerMatches && requiredCitationPresent && citationSupportedByDocument
  };
}

function buildFailures(summary: EvalSummary, findingScores: FindingScore[]): string[] {
  const failures: string[] = [];

  if (summary.jsonValidityRate < REQUIRED_THRESHOLDS.jsonValidityRate) {
    failures.push("Fixture or candidate output did not parse as valid JSON.");
  }
  if (summary.documentTypeAccuracy < REQUIRED_THRESHOLDS.documentTypeAccuracy) {
    failures.push("Candidate document type did not match expected document type.");
  }
  if (summary.fieldExtractionAccuracy < REQUIRED_THRESHOLDS.fieldExtractionAccuracy) {
    failures.push("One or more expected checklist findings did not match status, risk level, answer text, and citation requirements.");
  }
  if (summary.hallucinationRate > REQUIRED_THRESHOLDS.hallucinationRate) {
    failures.push("One or more candidate findings cite text that is not present in the fixture document.");
  }
  if (summary.citationSupportRate < REQUIRED_THRESHOLDS.citationSupportRate) {
    failures.push("One or more expected checklist findings lacks the required supported citation quote.");
  }

  for (const score of findingScores) {
    if (!score.passed) {
      failures.push(`Finding ${score.questionKey} failed expected answer/citation checks.`);
    }
  }

  return failures;
}

export function parseChecklistFixture(value: unknown): ChecklistFixture {
  return checklistFixtureSchema.parse(value);
}

export function scoreChecklistFixture(fixture: ChecklistFixture): ChecklistEvalResult {
  const findingScores = fixture.expectedFindings.map((expected) => buildFindingScore(fixture, expected));
  const unsupportedCandidateFindings = fixture.candidateOutput.findings.filter((finding) => hasUnsupportedCitation(fixture, finding));
  const passedFindingCount = findingScores.filter((score) => score.passed).length;
  const citationSupportedFindingCount = findingScores.filter(
    (score) => score.requiredCitationPresent && score.citationSupportedByDocument
  ).length;

  const summary: EvalSummary = {
    jsonValidityRate: 1,
    documentTypeAccuracy: fixture.candidateOutput.documentType === fixture.documentType ? 1 : 0,
    fieldExtractionAccuracy: passedFindingCount / fixture.expectedFindings.length,
    hallucinationRate: unsupportedCandidateFindings.length / fixture.candidateOutput.findings.length,
    citationSupportRate: citationSupportedFindingCount / fixture.expectedFindings.length,
    checklistFixtureCount: 1,
    expectedFindingCount: fixture.expectedFindings.length,
    candidateFindingCount: fixture.candidateOutput.findings.length
  };

  const failures = buildFailures(summary, findingScores);

  return {
    fixtureId: fixture.id,
    passed: failures.length === 0,
    summary,
    findingScores,
    failures
  };
}

export function aggregateEvalResults(results: ChecklistEvalResult[]): EvalSummary {
  const totalExpectedFindings = results.reduce((sum, result) => sum + result.summary.expectedFindingCount, 0);
  const totalCandidateFindings = results.reduce((sum, result) => sum + result.summary.candidateFindingCount, 0);
  const weighted = (metric: keyof Pick<EvalSummary, "fieldExtractionAccuracy" | "citationSupportRate">): number =>
    totalExpectedFindings > 0
      ? results.reduce((sum, result) => sum + result.summary[metric] * result.summary.expectedFindingCount, 0) / totalExpectedFindings
      : 0;

  return {
    jsonValidityRate: results.every((result) => result.summary.jsonValidityRate === 1) ? 1 : 0,
    documentTypeAccuracy:
      results.reduce((sum, result) => sum + result.summary.documentTypeAccuracy, 0) / results.length,
    fieldExtractionAccuracy: weighted("fieldExtractionAccuracy"),
    hallucinationRate:
      totalCandidateFindings > 0
        ? results.reduce((sum, result) => sum + result.summary.hallucinationRate * result.summary.candidateFindingCount, 0) /
          totalCandidateFindings
        : 1,
    citationSupportRate: weighted("citationSupportRate"),
    checklistFixtureCount: results.length,
    expectedFindingCount: totalExpectedFindings,
    candidateFindingCount: totalCandidateFindings
  };
}
