type EvalSummary = {
  jsonValidityRate: number;
  documentTypeAccuracy: number;
  fieldExtractionAccuracy: number;
  hallucinationRate: number;
  citationSupportRate: number | null;
};

const summary: EvalSummary = {
  jsonValidityRate: 0,
  documentTypeAccuracy: 0,
  fieldExtractionAccuracy: 0,
  hallucinationRate: 0,
  citationSupportRate: null
};

console.log(JSON.stringify({ status: "pending-fixtures", summary }, null, 2));
