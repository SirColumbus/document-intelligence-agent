import { parseChecklistFixture, scoreChecklistFixture } from "../../evals/checklist-eval";

const validFixture = {
  id: "fixture_1",
  documentType: "CONTRACT",
  title: "Services Agreement",
  documentText: "This Agreement shall be governed by New York law.",
  expectedFindings: [
    {
      questionKey: "governing_law",
      status: "FOUND",
      riskLevel: "NONE",
      expectedAnswerContains: "New York law",
      requiredCitationQuote: "governed by New York law"
    }
  ],
  candidateOutput: {
    documentType: "CONTRACT",
    findings: [
      {
        questionKey: "governing_law",
        status: "FOUND",
        riskLevel: "NONE",
        answer: "The contract is governed by New York law.",
        citations: [
          {
            quotedText: "This Agreement shall be governed by New York law."
          }
        ]
      }
    ]
  }
};

describe("checklist eval scorer", () => {
  it("passes when candidate findings match expected answers and supported citations", () => {
    const fixture = parseChecklistFixture(validFixture);
    const result = scoreChecklistFixture(fixture);

    expect(result.passed).toBe(true);
    expect(result.summary).toEqual({
      jsonValidityRate: 1,
      documentTypeAccuracy: 1,
      fieldExtractionAccuracy: 1,
      hallucinationRate: 0,
      citationSupportRate: 1,
      checklistFixtureCount: 1,
      expectedFindingCount: 1,
      candidateFindingCount: 1
    });
  });

  it("fails when an expected answer is present without the required supported citation", () => {
    const fixture = parseChecklistFixture({
      ...validFixture,
      candidateOutput: {
        documentType: "CONTRACT",
        findings: [
          {
            questionKey: "governing_law",
            status: "FOUND",
            riskLevel: "NONE",
            answer: "The contract is governed by New York law.",
            citations: [
              {
                quotedText: "This contract is governed by California law."
              }
            ]
          }
        ]
      }
    });

    const result = scoreChecklistFixture(fixture);

    expect(result.passed).toBe(false);
    expect(result.summary.fieldExtractionAccuracy).toBe(0);
    expect(result.summary.hallucinationRate).toBe(1);
    expect(result.summary.citationSupportRate).toBe(0);
    expect(result.failures).toContain("Finding governing_law failed expected answer/citation checks.");
  });

  it("rejects malformed fixture JSON before scoring", () => {
    expect(() => parseChecklistFixture({
      ...validFixture,
      expectedFindings: [
        {
          questionKey: "governing_law",
          status: "FOUND",
          riskLevel: "NONE",
          expectedAnswerContains: "New York law"
        }
      ]
    })).toThrow();
  });
});
