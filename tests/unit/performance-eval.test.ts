import {
  aggregatePerformanceResults,
  runPerformanceEval,
  scorePerformanceScenario
} from "../../evals/performance-eval";

describe("performance eval gate", () => {
  it("passes deterministic 1, 7, and 13 document project run fixtures", () => {
    const report = runPerformanceEval();

    expect(report.status).toBe("passed");
    expect(report.summary).toMatchObject({
      scenarioCount: 3,
      passedScenarioCount: 3,
      documentCounts: [1, 7, 13]
    });
    expect(report.failures).toEqual([]);
  });

  it("captures before and after timing metrics for the 13 document run", () => {
    const scenario = scorePerformanceScenario(13);
    const totalRuntime = scenario.metrics.find((metric) => metric.metric === "totalRuntimeMs");
    const queueWait = scenario.metrics.find((metric) => metric.metric === "queueWaitMs");
    const retrieval = scenario.metrics.find((metric) => metric.metric === "retrievalMs");
    const model = scenario.metrics.find((metric) => metric.metric === "modelMs");
    const persistence = scenario.metrics.find((metric) => metric.metric === "persistenceMs");

    expect(scenario.passed).toBe(true);
    expect(scenario.beforeRunElapsedMs).toBeGreaterThan(scenario.afterRunElapsedMs);
    expect(scenario.totalRuntimeImprovementRate).toBeGreaterThan(0.5);
    expect(totalRuntime?.passed).toBe(true);
    expect(queueWait?.after.totalMs).toBeLessThan(queueWait?.before.totalMs ?? 0);
    expect(retrieval?.after.p95Ms).toBeLessThanOrEqual(retrieval?.p95ThresholdMs ?? 0);
    expect(model?.after.p95Ms).toBeLessThanOrEqual(model?.p95ThresholdMs ?? 0);
    expect(persistence?.after.totalMs).toBeLessThanOrEqual(persistence?.totalThresholdMs ?? 0);
  });

  it("aggregates worst-case performance metrics across scenarios", () => {
    const scenarios = [scorePerformanceScenario(1), scorePerformanceScenario(7), scorePerformanceScenario(13)];
    const summary = aggregatePerformanceResults(scenarios);

    expect(summary).toEqual({
      scenarioCount: 3,
      passedScenarioCount: 3,
      documentCounts: [1, 7, 13],
      worstAfterTotalRuntimeMs: scenarios[2].afterRunElapsedMs,
      worstAfterModelP95Ms: 722,
      worstTotalRuntimeImprovementRate: scenarios[0].totalRuntimeImprovementRate
    });
  });
});
