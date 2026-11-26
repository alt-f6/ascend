<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Ascend — notes for coding agents (Codex, Claude Code)

Read `README.md` first. Key invariants to preserve when reviewing or changing code:

- **Domain logic lives in `src/lib/` as pure `(db) => db` functions.** Pages call them through `mutate()` from `src/lib/store.ts`. Do not mutate the DB object in place.
- **Analytics and mastery are derived from `attempts`**; never add stored counters.
- **Attempt ids are `${sessionId}:${questionId}`** and `submitSession` is idempotent. Keep both.
- **Never overwrite history**: regrades go through `manualGrade` / `correctAnswerKey` (preserve `originalCorrect`, append `regrades`/`keyCorrections`).
- **Exclusions**: invalidated questions and `sourceType: "sample"` must stay out of mastery/analytics (`isStatsEligible`).
- **Imports only add data.** `applyPracticeSetImport` must throw on conflicts rather than overwrite.
- **No `eval`/`Function`** for answer parsing. Imported text renders through `MathText` (React text + KaTeX with `trust: false`) or `Markdown` (no raw HTML).
- **Exam-like sessions** (`isExamLike`) must not show answers, explanations, difficulty, skill labels, or vocabulary definitions before submission.
- **Adaptive tests**:
  - Routing uses only operational module 1 correctness. Decisions are stored on the `ExamRun` and never recomputed.
  - Pretest and invalidated items never reach routing or scoring.
  - Scores are derived (`scoreRun`), never stored. Never label an estimate as official.
  - Module sessions stay sealed until the run completes (exam gate, `buildTutorReport`).
  - Add new `ROUTING_CONFIGS` / `SCORING_CONFIGS` versions instead of editing released ones.
- Schema changes: bump `DB_SCHEMA_VERSION` in `src/lib/db.ts` and add a migration step; bump import `schemaVersion` literals in `src/lib/schemas.ts` only for breaking changes.

Before finishing any change run: `npm run typecheck && npm run lint && npm test && npm run build`.

Tests live in `tests/*.test.ts` (Vitest, node env). Add a test with every rule change in `src/lib/`.
