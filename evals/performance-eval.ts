const PERFORMANCE_DOCUMENT_COUNTS = [1, 7, 13] as const;

type PerformanceProfile = "before" | "after";

type PerformanceMetricKey = "queueWaitMs" | "retrievalMs" | "modelMs" | "persistenceMs" | "totalRuntimeMs";

type PerformancePhaseCategory = Exclude<PerformanceMetricKey, "totalRuntimeMs">;

type PerformancePhaseTiming = {
  id: string;
  phaseType:
    | "CHECKLIST_RUN"
    | "CHECKLIST_QUESTION"
    | "PROJECT_CHECKLIST_RUN"
    | "PROJECT_CHECKLIST_RUN_DOCUMENT"
    | "PROJECT_MATRIX_CELL";
  phaseName: string;
  status: "COMPLETED";
  durationMs: number;
  documentCount: number | null;
  questionCount: number | null;
};

type PerformanceRunSnapshot = {
  profile: PerformanceProfile;
  documentCount: number;
  runElapsedMs: number;
  waterfall: PerformancePhaseTiming[];
};

export type PerformanceMetricStats = {
  totalMs: number;
  p50Ms: number;
  p95Ms: number;
};

export type PerformanceMetricComparison = {
  metric: PerformanceMetricKey;
  before: PerformanceMetricStats;
  after: PerformanceMetricStats;
  totalImprovementRate: number;
  totalThresholdMs: number;
  p95ThresholdMs: number;
  passed: boolean;
};

export type PerformanceScenarioResult = {
  fixtureId: string;
  documentCount: number;
  passed: boolean;
  beforeRunElapsedMs: number;
  afterRunElapsedMs: number;
  totalRuntimeImprovementRate: number;
  metrics: PerformanceMetricComparison[];
  failures: string[];
};

export type PerformanceEvalSummary = {
  scenarioCount: number;
  passedScenarioCount: number;
  documentCounts: number[];
  worstAfterTotalRuntimeMs: number;
  worstAfterModelP95Ms: number;
  worstTotalRuntimeImprovementRate: number;
};

export type PerformanceEvalReport = {
  status: "passed" | "failed";
  fixtureSource: "deterministic-workflow-phase-timings-v1";
  baselineProfile: "before";
  candidateProfile: "after";
  thresholds: Record<PerformanceMetricKey, {
    fixedMs: number;
    perDocumentMs: number;
    p95Ms: number;
  }>;
  summary: PerformanceEvalSummary;
  scenarios: PerformanceScenarioResult[];
  failures: string[];
};

export const PERFORMANCE_THRESHOLDS: PerformanceEvalReport["thresholds"] = {
  queueWaitMs: {
    fixedMs: 250,
    perDocumentMs: 75,
    p95Ms: 220
  },
  retrievalMs: {
    fixedMs: 120,
    perDocumentMs: 150,
    p95Ms: 160
  },
  modelMs: {
    fixedMs: 300,
    perDocumentMs: 740,
    p95Ms: 760
  },
  persistenceMs: {
    fixedMs: 140,
    perDocumentMs: 150,
    p95Ms: 160
  },
  totalRuntimeMs: {
    fixedMs: 850,
    perDocumentMs: 620,
    p95Ms: 8900
  }
} as const;

const PHASE_CATEGORIES: Record<PerformancePhaseCategory, readonly string[]> = {
  queueWaitMs: ["queue_wait", "document_scheduling_delay", "worker_claim_start_delay"],
  retrievalMs: ["retrieval_embeddings", "vector_search"],
  modelMs: ["model_evaluation", "citation_support_batch_call", "citation_support_item"],
  persistenceMs: [
    "finding_persistence",
    "matrix_cell_creation",
    "matrix_cell_evidence_persistence",
    "matrix_cell_trace_persistence",
    "run_finalization"
  ]
} as const;

function percentile(values: readonly number[], percentileRank: number): number {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.ceil((percentileRank / 100) * sorted.length) - 1;
  return sorted[Math.min(Math.max(index, 0), sorted.length - 1)];
}

function roundMetric(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function phaseTiming(
  profile: PerformanceProfile,
  documentCount: number,
  phaseName: PerformancePhaseTiming["phaseName"],
  durationMs: number,
  index: number,
  phaseType: PerformancePhaseTiming["phaseType"],
  questionCount: number | null = null
): PerformancePhaseTiming {
  return {
    id: `${profile}-${documentCount}-${phaseName}-${index}`,
    phaseType,
    phaseName,
    status: "COMPLETED",
    durationMs,
    documentCount,
    questionCount
  };
}

function buildBeforeSnapshot(documentCount: number): PerformanceRunSnapshot {
  const waterfall: PerformancePhaseTiming[] = [
    phaseTiming("before", documentCount, "queue_wait", 350 + documentCount * 55, 0, "PROJECT_CHECKLIST_RUN"),
    phaseTiming("before", documentCount, "worker_claim_start_delay", 170 + documentCount * 12, 0, "PROJECT_CHECKLIST_RUN")
  ];

  for (let index = 0; index < documentCount; index += 1) {
    const oneBasedIndex = index + 1;
    waterfall.push(
      phaseTiming("before", documentCount, "document_scheduling_delay", 80 + oneBasedIndex * 9, oneBasedIndex, "PROJECT_CHECKLIST_RUN_DOCUMENT"),
      phaseTiming("before", documentCount, "retrieval_embeddings", 74 + (oneBasedIndex % 3) * 8, oneBasedIndex, "CHECKLIST_RUN", 6),
      phaseTiming("before", documentCount, "vector_search", 140 + (oneBasedIndex % 4) * 14, oneBasedIndex, "CHECKLIST_RUN", 6),
      phaseTiming("before", documentCount, "model_evaluation", 1220 + (oneBasedIndex % 5) * 42, oneBasedIndex, "CHECKLIST_QUESTION", 6),
      phaseTiming("before", documentCount, "citation_support_item", 260 + (oneBasedIndex % 3) * 18, oneBasedIndex, "CHECKLIST_QUESTION", 6),
      phaseTiming("before", documentCount, "finding_persistence", 175 + (oneBasedIndex % 4) * 16, oneBasedIndex, "CHECKLIST_QUESTION", 6),
      phaseTiming("before", documentCount, "matrix_cell_evidence_persistence", 105 + (oneBasedIndex % 4) * 12, oneBasedIndex, "PROJECT_MATRIX_CELL", 6)
    );
  }

  waterfall.push(
    phaseTiming("before", documentCount, "run_finalization", 260 + documentCount * 18, 0, "PROJECT_CHECKLIST_RUN")
  );

  return {
    profile: "before",
    documentCount,
    runElapsedMs: sum(waterfall.map((timing) => timing.durationMs)),
    waterfall
  };
}

function buildAfterSnapshot(documentCount: number): PerformanceRunSnapshot {
  const waterfall: PerformancePhaseTiming[] = [
    phaseTiming("after", documentCount, "queue_wait", 88 + documentCount * 6, 0, "PROJECT_CHECKLIST_RUN"),
    phaseTiming("after", documentCount, "worker_claim_start_delay", 38 + Math.ceil(documentCount / 2) * 4, 0, "PROJECT_CHECKLIST_RUN")
  ];

  const perDocumentElapsedMs: number[] = [];

  for (let index = 0; index < documentCount; index += 1) {
    const oneBasedIndex = index + 1;
    const retrievalEmbeddingMs = 36 + (oneBasedIndex % 3) * 5;
    const vectorSearchMs = 67 + (oneBasedIndex % 4) * 7;
    const modelEvaluationMs = 610 + (oneBasedIndex % 5) * 28;
    const citationSupportMs = 44 + (oneBasedIndex % 3) * 8;
    const findingPersistenceMs = 54 + (oneBasedIndex % 4) * 7;
    const matrixPersistenceMs = 25 + (oneBasedIndex % 4) * 4;

    waterfall.push(
      phaseTiming("after", documentCount, "document_scheduling_delay", 14 + Math.ceil(oneBasedIndex / 2) * 3, oneBasedIndex, "PROJECT_CHECKLIST_RUN_DOCUMENT"),
      phaseTiming("after", documentCount, "retrieval_embeddings", retrievalEmbeddingMs, oneBasedIndex, "CHECKLIST_RUN", 6),
      phaseTiming("after", documentCount, "vector_search", vectorSearchMs, oneBasedIndex, "CHECKLIST_RUN", 6),
      phaseTiming("after", documentCount, "model_evaluation", modelEvaluationMs, oneBasedIndex, "CHECKLIST_QUESTION", 6),
      phaseTiming("after", documentCount, "citation_support_item", citationSupportMs, oneBasedIndex, "CHECKLIST_QUESTION", 6),
      phaseTiming("after", documentCount, "finding_persistence", findingPersistenceMs, oneBasedIndex, "CHECKLIST_QUESTION", 6),
      phaseTiming("after", documentCount, "matrix_cell_evidence_persistence", matrixPersistenceMs, oneBasedIndex, "PROJECT_MATRIX_CELL", 6)
    );

    perDocumentElapsedMs.push(
      retrievalEmbeddingMs +
      vectorSearchMs +
      modelEvaluationMs +
      citationSupportMs +
      findingPersistenceMs +
      matrixPersistenceMs
    );
  }

  const queueElapsedMs = waterfall
    .filter((timing) => PHASE_CATEGORIES.queueWaitMs.includes(timing.phaseName))
    .reduce((total, timing) => total + timing.durationMs, 0);
  const waves = Math.ceil(documentCount / 2);
  const slowestDocumentMs = Math.max(...perDocumentElapsedMs);
  const finalizationMs = 105 + documentCount * 6;

  waterfall.push(
    phaseTiming("after", documentCount, "run_finalization", finalizationMs, 0, "PROJECT_CHECKLIST_RUN")
  );

  return {
    profile: "after",
    documentCount,
    runElapsedMs: queueElapsedMs + waves * slowestDocumentMs + finalizationMs,
    waterfall
  };
}

function metricStats(values: readonly number[]): PerformanceMetricStats {
  return {
    totalMs: sum(values),
    p50Ms: percentile(values, 50),
    p95Ms: percentile(values, 95)
  };
}

function totalRuntimeStats(snapshot: PerformanceRunSnapshot): PerformanceMetricStats {
  return {
    totalMs: snapshot.runElapsedMs,
    p50Ms: snapshot.runElapsedMs,
    p95Ms: snapshot.runElapsedMs
  };
}

function phaseDurations(snapshot: PerformanceRunSnapshot, metric: PerformancePhaseCategory): number[] {
  const phaseNames = PHASE_CATEGORIES[metric];

  return snapshot.waterfall
    .filter((timing) => phaseNames.includes(timing.phaseName))
    .map((timing) => timing.durationMs);
}

function statsForMetric(snapshot: PerformanceRunSnapshot, metric: PerformanceMetricKey): PerformanceMetricStats {
  if (metric === "totalRuntimeMs") {
    return totalRuntimeStats(snapshot);
  }

  return metricStats(phaseDurations(snapshot, metric));
}

function thresholdTotal(metric: PerformanceMetricKey, documentCount: number): number {
  const threshold = PERFORMANCE_THRESHOLDS[metric];

  return threshold.fixedMs + threshold.perDocumentMs * documentCount;
}

function compareMetric(
  metric: PerformanceMetricKey,
  documentCount: number,
  before: PerformanceRunSnapshot,
  after: PerformanceRunSnapshot
): PerformanceMetricComparison {
  const beforeStats = statsForMetric(before, metric);
  const afterStats = statsForMetric(after, metric);
  const totalImprovementRate = beforeStats.totalMs > 0
    ? (beforeStats.totalMs - afterStats.totalMs) / beforeStats.totalMs
    : 0;
  const totalThresholdMs = thresholdTotal(metric, documentCount);
  const p95ThresholdMs = PERFORMANCE_THRESHOLDS[metric].p95Ms;

  return {
    metric,
    before: beforeStats,
    after: afterStats,
    totalImprovementRate: roundMetric(totalImprovementRate),
    totalThresholdMs,
    p95ThresholdMs,
    passed: afterStats.totalMs <= totalThresholdMs &&
      afterStats.p95Ms <= p95ThresholdMs &&
      totalImprovementRate > 0
  };
}

function failureForMetric(comparison: PerformanceMetricComparison): string | null {
  if (comparison.passed) {
    return null;
  }

  const reasons: string[] = [];
  if (comparison.after.totalMs > comparison.totalThresholdMs) {
    reasons.push(`after total ${comparison.after.totalMs}ms exceeded ${comparison.totalThresholdMs}ms`);
  }
  if (comparison.after.p95Ms > comparison.p95ThresholdMs) {
    reasons.push(`after p95 ${comparison.after.p95Ms}ms exceeded ${comparison.p95ThresholdMs}ms`);
  }
  if (comparison.totalImprovementRate <= 0) {
    reasons.push("after timing did not improve over before timing");
  }

  return `${comparison.metric} failed: ${reasons.join("; ")}.`;
}

export function scorePerformanceScenario(documentCount: number): PerformanceScenarioResult {
  const before = buildBeforeSnapshot(documentCount);
  const after = buildAfterSnapshot(documentCount);
  const metricKeys: readonly PerformanceMetricKey[] = [
    "queueWaitMs",
    "retrievalMs",
    "modelMs",
    "persistenceMs",
    "totalRuntimeMs"
  ];
  const metrics = metricKeys.map((metric) => compareMetric(metric, documentCount, before, after));
  const failures = metrics
    .map(failureForMetric)
    .filter((failure): failure is string => failure !== null);

  return {
    fixtureId: `project-performance-${documentCount}-document-run`,
    documentCount,
    passed: failures.length === 0,
    beforeRunElapsedMs: before.runElapsedMs,
    afterRunElapsedMs: after.runElapsedMs,
    totalRuntimeImprovementRate: roundMetric((before.runElapsedMs - after.runElapsedMs) / before.runElapsedMs),
    metrics,
    failures
  };
}

export function aggregatePerformanceResults(results: readonly PerformanceScenarioResult[]): PerformanceEvalSummary {
  return {
    scenarioCount: results.length,
    passedScenarioCount: results.filter((result) => result.passed).length,
    documentCounts: results.map((result) => result.documentCount),
    worstAfterTotalRuntimeMs: Math.max(...results.map((result) => result.afterRunElapsedMs)),
    worstAfterModelP95Ms: Math.max(
      ...results.map((result) =>
        result.metrics.find((metric) => metric.metric === "modelMs")?.after.p95Ms ?? 0
      )
    ),
    worstTotalRuntimeImprovementRate: roundMetric(Math.min(
      ...results.map((result) => result.totalRuntimeImprovementRate)
    ))
  };
}

export function runPerformanceEval(): PerformanceEvalReport {
  const scenarios = PERFORMANCE_DOCUMENT_COUNTS.map((documentCount) => scorePerformanceScenario(documentCount));
  const failures = scenarios.flatMap((scenario) =>
    scenario.failures.map((failure) => `${scenario.fixtureId}: ${failure}`)
  );

  return {
    status: failures.length === 0 ? "passed" : "failed",
    fixtureSource: "deterministic-workflow-phase-timings-v1",
    baselineProfile: "before",
    candidateProfile: "after",
    thresholds: PERFORMANCE_THRESHOLDS,
    summary: aggregatePerformanceResults(scenarios),
    scenarios,
    failures
  };
}
