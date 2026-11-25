# Ascend — Every point matters.

A personal Digital SAT preparation app focused on targeted practice, weakness detection, error analysis, and vocabulary. Runs fully in the browser: no backend, no auth, no external AI APIs.

## Setup

```bash
npm install
npm run dev        # http://localhost:3000
```

Node 20+ (developed on Node 24).

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server (Turbopack) |
| `npm run build` / `npm start` | Production build / serve |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run lint` | ESLint (Next + React Compiler rules) |
| `npm test` | Vitest unit tests (`tests/`) |

## Architecture

```
src/
  app/                 Next.js App Router pages (all client components)
    page.tsx           Dashboard
    practice/          Practice Library; practice/[id] = Bluebook-style player (session id)
    results/[id]       Session results + per-question review
    skills, mistakes, vocabulary, notebook, analytics, planner, exams, import, settings
  components/          App shell, KaTeX MathText, question renderer/review, shadcn/ui primitives
  lib/                 Framework-free domain logic (unit tested)
    types.ts           Data model (DB shape)
    taxonomy.ts        Official SAT Section → Domain → Skill tree (+ name aliases)
    schemas.ts         Zod import schemas (practice set, vocabulary, tutor review)
    importer.ts        Validate/preview/apply imports, duplicate detection
    grading.ts         Safe numeric parsing + SAT answer equivalence (no eval)
    session.ts         Session timer, submission, mistakes, regrading, invalidation
    mastery.ts         Rule-based mastery states with explanations
    srs.ts             SM-2-style vocabulary scheduler
    analytics.ts       Stats derived from attempts (never stored counters)
    planner.ts         Rule-based recommendations + daily plan
    tutor.ts           "Copy for AI Tutor" report, tutor-review import, generation prompt
    db.ts              Defaults, seed data, schema migrations, backup/restore
    storage.ts         Persistence adapter interface (IndexedDB + in-memory)
    store.ts           Client store (useSyncExternalStore) with atomic IndexedDB writes
```

All mutations are pure `(db) => db` functions in `lib/`, applied via `mutate()`. UI never mutates state directly. This keeps business rules testable and makes a server port straightforward.

## Persistence

- IndexedDB stores each collection under its own key. Writes start immediately and commit the changed collections together.
- `StorageAdapter` (`lib/storage.ts`) is the only persistence boundary — swap in an HTTP/PostgreSQL adapter later.
- `schemaVersion` + `migrate()` upgrade older data without dropping records; newer-version data is refused, not overwritten.
- Settings → **Download full backup** / **Restore from backup**. Restore validates the records before preview and replaces the database in one transaction after confirmation. Reset downloads a backup first.
- Tabs merge independent edits and flag conflicting saves. The unsaved snapshot stays available for export.
- Timed sessions persist an absolute deadline. The clock runs while the tab is hidden or the browser is closed, and expired sessions submit on recovery. Active study time counts separately.

## Data model (summary)

`sets`, `questions`, `sessions`, `attempts`, `mistakes`, `vocab`, `vocabReviews`, `notes`, `tasks`, `exams`, `learningNotes`, `historical`, `customSubskills`, `settings` — see `src/lib/types.ts`.

- **Attempt** ids are `${sessionId}:${questionId}`, so a session can never be counted twice.
- **Regrades** keep `originalCorrect` and a `regrades[]` history. Answer-key fixes are appended to `question.keyCorrections[]`; the original key is never overwritten.
- **Invalidated** questions keep their attempts but are excluded from mastery and analytics.
- **Demo** questions (`sourceType: "sample"`) are excluded from all statistics.

## AI interoperability (copy/paste, no API)

1. **Generate**: Import → copy the *Generation prompt* (includes the v1 schema example) into Claude. Paste the returned JSON back. Validation errors are shown with JSON paths; invalid imports change nothing.
2. **Practice set schema v1**: `schemaVersion, id, title, description, section (math|rw|mixed), mode?, timeLimitMinutes, source, questions[]`. Question: `id, section, domain, skill, subskill?, difficulty, type (mcq|spr), passage?, secondaryPassage?, prompt, options?, correctAnswer?, acceptedAnswers?, gradingTolerance?, explanation?, alternativeSolution?, desmosStrategy?, vocabulary?, tags?, table?, graph?`. Omit `correctAnswer` to grade externally.
3. **Duplicates**: same set id is refused; same question id with identical content is reused; same id with different content is refused (or use *Import as copy*); identical content under another id is warned.
4. **Copy for AI Tutor** (results page): a self-contained report with full question text, passages, choices, student answers, keys, status, time, confidence, labels, notes, flagged words, invalidations.
5. **Tutor review import** (`kind: "ascend.tutorReview"`, v1): grades, corrected keys, explanations, error types, notes, invalidations, vocabulary, summary. Every grade must match an attempt in the submitted session. An error rejects the entire review.
6. **Vocabulary import** (`kind: "ascend.vocabulary"`, v1, or a bare array).

All AI-generated questions are labelled *Unofficial*.

## Grading rules

- MCQ: case-insensitive letter match.
- SPR accepts integers, decimals, fractions, and negatives within five characters for positive responses or six for negative responses. It accepts exact equivalents and correctly truncated or rounded decimals that fill the answer space, such as `5/3`, `1.666`, and `1.667`. Mixed numbers are invalid. A question's explicit `gradingTolerance` sets its own precision.
- Skips count as incorrect for accuracy and appear separately in results. Answered questions without a usable key remain ungraded until corrected.

## Mastery rules

Shown in-app on the Skill Tree. Independent attempts weigh 1 and repeated or hinted attempts weigh 0.25. The difficulty factor is 0.8/1/1.25. A correct guess earns 0 credit. States are Not assessed (<3 evidence), Weak (<60%), Learning, Needs review (>21 days since independent practice or a recent drop), and Mastered (≥85% weighted, ≥6 independent, recent weighted accuracy ≥80%, ≥2 independent medium/hard correct). These thresholds are study heuristics.

## Testing

`npm test` covers grading and corrections, timing and recovery, persistence and migration, import validation, statistics, mastery, and vocabulary review scheduling.

## Known limitations

- Data stays in the current browser profile. Timed sessions use the device clock.
- Graphs support point/line series data only (no function plotting, no images/diagrams).
- No PWA/offline service worker yet, no adaptive modules, no built-in Desmos.
- Vocabulary growth chart shows cumulative words only; per-day mastery history is not stored.
- Planner and recommendations are rule-based heuristics.
