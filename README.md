# Document Intelligence Agent

Review contracts side by side, trace findings to source passages and flag conclusions that need a second look.

[Live application](https://document-intelligence-agent-gamma.vercel.app/) · [System architecture](#system-architecture) · [Evaluation results](#evaluation-results) · [Local development](#local-development)

## Product walkthrough

A reviewer can upload a document, ask questions about its contents or run a six-question contract checklist. The checklist covers governing law, change of control, assignment restrictions, indemnification caps, cross-default and prepayment penalties.

### Document review

The dashboard separates completion from risk. In this example, all six checks completed and five provisions were flagged as risks.

![Document review dashboard with one finding marked Found and five marked At risk](docs/screenshots/review.png)

*The application ran against a synthetic credit agreement with mocked model answers and support decisions. This screenshot illustrates the workflow. It does not measure model accuracy.*

### Citation evidence

Open a finding to inspect the quoted passage, source location and review history. The highlighted passage below supports Texas governing law and venue. The finding also mentions Section 11, which the displayed quote does not establish. A reviewer can request further evidence before approving it.

![Governing law finding with a quote from page three and controls to approve, request review or reject](docs/screenshots/reviewer-evidence.png)

### Comparison matrix

Each row represents a document and each checklist column represents a question. Reviewers can filter results and open individual cells to examine the evidence.

![Project matrix comparing governing law, change of control and assignment restrictions across documents](docs/screenshots/project-matrix.png)

*The evidence and matrix screenshots show an earlier version of the interface branded DocMind.*

## System architecture

Next.js serves the React workspace and API routes. TypeScript services handle document processing, retrieval, checklist analysis and review. PostgreSQL stores workflow state, document chunks, vectors, findings and citations.

```mermaid
flowchart TD
    UI["React workspace"] --> API["Next.js routes"]
    API --> Auth["Supabase Auth"]
    API --> Docs["Document service"]
    Docs --> Files["Private Supabase Storage"]
    Docs --> Outbox["PostgreSQL outbox"]
    Outbox --> Jobs["Inngest workers"]
    Recovery["Scheduled recovery in production"] --> Jobs
    Jobs --> Index["Extraction and indexing"]
    Jobs --> Review["Checklist analysis"]
    API --> QA["Document Q&A"]
    QA --> Search["Retrieval"]
    Review --> Search
    Review --> Verify["Citation checks"]
    Index --> Embed["Jina AI or Voyage AI"]
    Search --> Embed
    Index --> DB[("PostgreSQL + pgvector")]
    Search --> DB
    Verify --> DB
    QA --> DB
    Index --> Model["Anthropic or GLM"]
    QA --> Model
    Review --> Model
    Verify -.-> Model
```

The dashed line represents an optional model call for citation support. The application can select a language model provider by operation. The [environment template](.env.example) uses Anthropic for language tasks and Jina AI for embeddings.

## Engineering decisions & trade-offs

| Decision | Benefit and cost |
| --- | --- |
| [Choose context by document size](src/lib/services/checklist-service.ts) | When the estimated prompt fits a 16,000-token budget, the checklist can use all indexed passages. Selective retrieval limits input size on longer documents but can miss a relevant exception or definition. |
| [Store vectors with document records](src/lib/services/rag-service.ts) | PostgreSQL keeps search and document relationships together. Operators must maintain a compatible embedding dimension, HNSW index and scoped search functions. |
| [Batch questions and share passages](src/lib/services/checklist-service.ts) | Reusing passages reduces repeated input. The service validates which sources each question may cite and can retry individual items when a batch is incomplete or invalid. |
| [Persist work before dispatch](src/lib/services/processing/document-queue-service.ts) | An outbox makes interrupted dispatch recoverable. It adds state to track, including retry counts, lock expiry and pending work. |

## Evidence and failure handling

Checklist verification asks two questions. Does the quotation occur in an allowed source passage? Does the evidence support the conclusion, including its risk rating?

```mermaid
flowchart TD
    A["Checklist finding"] --> B{"Matching quote in an allowed passage?"}
    B -->|No| C["Record evidence gap"]
    B -->|Yes| D{"Eligible for rule-based acceptance?"}
    D -->|Yes| E["Record supported finding"]
    D -->|No| F{"Does the model judge the evidence sufficient?"}
    F -->|Yes| E
    F -->|No| G["Needs review, risk unknown"]
    C --> H["Human review"]
    E --> H
    G --> H
```

- **Missing evidence.** If retrieval returns no passages, the checklist records an evidence gap. A finding without a matching quote goes to review unless its status is already `NOT_FOUND`. A search miss alone cannot establish that a clause is absent.
- **Unsupported claims.** The rule-based path considers confidence, answer length, status, risk and word overlap. It can miss changes in meaning. The model-based path can also make mistakes. Reviewers can inspect the evidence and record a decision.
- **Provider failures.** The [model service](src/lib/services/model-call-service.ts) retries eligible transient errors with bounded backoff and observes rate-limit cooldowns. Checklist items that fail evaluation can be recorded separately from completed findings.
- **Recovery.** [Inngest workers](src/inngest/functions) process documents and checklists asynchronously. Production schedules revisit stalled work and pending dispatches. Local development registers event-triggered functions only.
- **Ownership.** The [document service](src/lib/services/document-service.ts) checks ownership before returning a document. Retrieval uses the user and document scope. [Citation integrity checks](docs/production-citation-integrity-runbook.md) tie stored citations to source chunks and content hashes.

### Known limitations

[Document Q&A](src/lib/services/agent-question-service.ts) can substitute a source excerpt when a generated quote fails to match. Its citations do not receive the same support assessment as checklist findings. A verified quotation establishes that the text exists. It cannot guarantee that every claim in the answer follows from it.

The database setup also has two known schema drift issues, described under [Local development](#local-development).

## Evaluation results

### Current checkout · 19 December 2026

Verified on [commit 5556dc6](https://github.com/SirColumbus/document-intelligence-agent/commit/5556dc6) in an isolated development environment.

| Check | Observed result |
| --- | --- |
| TypeScript, ESLint and production build | Passed |
| Jest | 686 tests passed across 72 suites |
| Playwright | 2 Chromium tests passed, covering the login entry point and multi-upload workflow with a test session and intercepted uploads |
| [Offline checklist evaluation](evals/fixtures/phase1-contract-checklist.json) | 6 of 6 predefined findings passed on one synthetic fixture |
| [Performance regression checks](evals/performance-eval.ts) | 3 of 3 deterministic timing scenarios passed for 1, 7 and 13 documents |
| Database drift checks | Both reported differences |

The offline evaluations score fixed inputs and outputs. They do not measure live provider accuracy or production throughput. This verification used no paid AI calls and did not exercise hosted Supabase authentication or storage.

### Historical provider run · 3 July 2026

The [Project H baseline](docs/project-h-phase0-baseline.md) recorded one run with Claude Sonnet 4.6 across three documents.

| Metric | Recorded value |
| --- | ---: |
| Checklist questions completed | 18/18 |
| Findings that passed citation support checks | 12/18 (66.7%) |
| Evidence gaps | 6 |
| Wall-clock time | 87.3 seconds |
| Model requests / retries | 6 / 0 |
| Estimated model cost | $0.1411 |

All 18 findings reached citation support assessment. The six gaps were distributed 1, 1 and 4 across the documents. The aggregate report does not identify which clauses were genuinely absent, which answers overstated the evidence or which support decisions were incorrect. **The 66.7% figure measures acceptance by the verifier, not answer accuracy.**

The same historical snapshot recorded seven failing unit tests on a work-in-progress branch. All seven passed in the December checkout.

## Local development

The verified setup used Node.js 24.13.1, npm 11.8.0, PostgreSQL 18.4 with pgvector, and Inngest CLI 1.36.0. For connected workflows, configure Supabase Auth, a private storage bucket and the selected AI providers. Use a dedicated development database.

```bash
git clone https://github.com/SirColumbus/document-intelligence-agent.git
cd document-intelligence-agent
npm ci
cp .env.example .env.local
```

Fill in the [environment template](.env.example) values in `.env.local`. Keep credentials out of Git. Make the same development `DATABASE_URL` available to the Prisma CLI in your shell.

```bash
npm run prisma:generate
npx prisma migrate deploy
```

All 33 automatic migrations applied on a fresh database. Vector search and citation integrity require additional SQL.

1. Follow the [vector setup runbook](docs/production-rag-vector-runbook.md) for backfill, HNSW indexing, vector cutover and readiness checks. The legacy 1,536-dimension repair is for affected existing installations only.
2. At the citation step, follow the [citation integrity runbook](docs/production-citation-integrity-runbook.md) and run the [checklist integrity check](prisma/manual_migrations/20260621123500_verify_checklist_citation_integrity_ready.sql).
3. Apply the [project retrieval function](prisma/manual_migrations/20260630200000_harden_project_scoped_retrieval.sql) for project-scoped search. Follow the runbook's rollback and cleanup guidance before removing legacy data.

> **Known schema drift.** The [post-cutover snapshot](prisma/schema.post-cutover.prisma) omits eight newer tables. After cleanup, five index names differ, and the [stage-attempt migration](prisma/migrations/20260701123000_add_document_processing_stage_attempts/migration.sql) creates a regular index where the [Prisma schema](prisma/schema.prisma) expects uniqueness. The isolated database accepted duplicate attempt numbers for the same document, run and stage. Do not apply the drift output as a migration.

Start the application and the Inngest development server in separate terminals.

```bash
npm run dev
```

```bash
npx inngest-cli@1.36.0 dev --no-discovery --host 127.0.0.1 -u http://127.0.0.1:3000/api/inngest
```

Open [the local application](http://localhost:3000). The isolated setup registered seven event-triggered functions.

### Verification commands

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run evals
npm run build
```

The protected upload test can skip when its database or test authentication configuration is unavailable. Check the test counts alongside the exit status. See the [quality gates](QUALITY_GATES.md) and [synthetic test corpus](docs/test-corpus/phase1).

## Roadmap

- Verify individual claims against exact source spans across Q&A and checklists.
- Evaluate numerical discrepancies, negation and missing clauses against independently labelled examples.
- Measure accuracy, latency and cost across a broader live document set.

## Author

**Columbus Tabuo** · [Portfolio](https://columbus-tabuo.vercel.app/) · [LinkedIn](https://www.linkedin.com/in/columbus-tabuo/) · [GitHub](https://github.com/SirColumbus)
