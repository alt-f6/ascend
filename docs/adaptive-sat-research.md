# Adaptive Digital SAT simulator — research, design decisions and limitations

Status: implemented in Ascend (schema v3). Research conducted 2026-11-26 against the documents listed under *Sources*. Quotations come from the raw text of those documents. Page numbers are printed page numbers and may be off by ±1 because of PDF text extraction.

Ascend's simulator is an **unofficial practice tool**. Nothing in it is College Board item calibration, a College Board routing rule, or a College Board score conversion. Every score it shows is labelled **Estimated SAT Score — Unofficial Simulation**.

## Sources

| Key | Document |
| --- | --- |
| TM | *Digital SAT Suite of Assessments Technical Manual* (2026 edition). https://research.collegeboard.org/media/pdf/Digital%20SAT%20Suite%20of%20Assessments%20Technical%20Manual-FINAL.pdf |
| AF | *Assessment Framework for the Digital SAT Suite*, Version 4, September 2026. https://satsuite.collegeboard.org/media/pdf/assessment-framework-for-digital-sat-suite.pdf |
| STRUCT | SAT structure page. https://satsuite.collegeboard.org/sat/whats-on-the-test/structure |
| SCORES | How SAT scores are calculated. https://satsuite.collegeboard.org/scores/what-scores-mean/how-scores-calculated |
| RULES | SAT testing rules. https://satsuite.collegeboard.org/testing-rules/sat |
| BLOG-MST | "What is digital SAT adaptive testing?" (14 Aug 2023). https://blog.collegeboard.org/what-digital-sat-adaptive-testing |
| BLOG-SCORE | "Why is my SAT score lower than I expected?" (13 Feb 2024). https://blog.collegeboard.org/why-is-my-sat-score-lower-than-i-expected |
| BB | Bluebook practice page. https://satsuite.collegeboard.org/practice/bluebook and https://satsuite.collegeboard.org/practice/practice-tests/bluebook |
| PROCTOR | Fall 2026 SAT Weekend Proctor Manual. https://satsuite.collegeboard.org/media/pdf/sat-proctor-manual.pdf |
| COORD | Fall 2026 SAT Suite Test Coordinator Manual. https://satsuite.collegeboard.org/media/pdf/sats-test-coordinator-manual.pdf |
| BREAKS | Help center: how student breaks work. https://satsuite.collegeboard.org/help-center/how-do-student-breaks-work |
| CALC | Calculator policy. https://satsuite.collegeboard.org/sat/what-to-bring-do/calculator-policy |
| ANNUAL | 2025 and 2026 Total Group SAT Suite of Assessments Annual Reports. https://reports.collegeboard.org/media/pdf/2025-total-group-sat-suite-of-assessments-annual-report.pdf, https://reports.collegeboard.org/media/pdf/2026-total-group-sat-suite-of-assessments-annual-report-ada.pdf |
| DESMOS | Desmos College Board calculator (https://www.desmos.com/testing/collegeboard/graphing), its PDF guide (https://www.desmos.com/assessment-pdfs/CollegeBoard_Desmos_Calculator.pdf), API docs (https://www.desmos.com/api/v1.12/docs/index.html) and API Terms of Service v1.0, 11 July 2025 (https://www.desmos.com/api-terms) |
| QB | Student Question Bank tips. https://satsuite.collegeboard.org/practice/student-question-bank/tips |

---

## 1. Officially documented facts

### 1.1 Structure, timing, navigation

- Reading and Writing (RW) comes first, then Math. RW takes 64 minutes in two 32-minute modules with 54 questions. Math takes 70 minutes in two 35-minute modules with 44 questions. The test totals 134 minutes and 98 questions (STRUCT).
- Each RW module has 27 items: "25 are operational … and 2 items are pretest" (TM p.31). Each Math module has 22 items: 20 operational and 2 pretest (TM p.37). Each section therefore has 50 (RW) or 40 (Math) scored questions.
- There is one 10-minute break between the sections (STRUCT). "Students can't start or end scheduled breaks early. When their break time ends, students click a button to start the next section" (PROCTOR pp.23–24; COORD p.17 and BREAKS say the same).
- "Students may navigate freely through a given module … once Bluebook has moved them to the second module … students may not return to the items in the first module, nor may students return to the Reading and Writing section" (TM p.31). RULES: "Once you leave a module, you cannot return to it."
- On test day, standard-time students "cannot submit your answers before the standard timer runs out" (RULES). Bluebook practice tests "are timed like a real test, except you can move forward from one section to the next before time expires" (BB).
- If a device fails, students "resume testing without loss of either testing time or their work" (TM p.20). The proctor manual says the timer "will pause for a limited period" (PROCTOR p.25).

### 1.2 Multistage adaptive design and routing

- The design is a 1-2 MST: "stage one consists of a single routing module … and stage two consists of a lower- and higher-difficulty module" (TM p.78).
- Module 1 has "a broad mix of easy, medium-difficulty, and hard items" (TM p.31). Module 2 "also contains a mix of easy, medium-difficulty, and hard items, but the average item difficulty is targeted … either of higher or lower difficulty" (TM pp.30–31).
- **Routing estimator:** "The first estimate is used for determining the student's second module … and is based on an expected a posteriori (EAP) estimate" (TM p.69). "The prior used is the uniform distribution on a range of [-5,5] with 101 quadrature points" (TM p.80). The estimate uses only the routing module's items.
- **Routing point:** the program uses "a population distribution approach … to determine the median student performance that is then used to set the routing decision point" (TM p.79). The break point "is set around the median … roughly half of all test takers are routed to the higher-difficulty module" (AF pp.11–12).
- No numeric routing threshold (θ or raw) is published.
- Route consequences: "If you get a couple questions wrong on the first module, scoring an 800 for the section won't be possible even if you get every answer right in the second module" (BLOG-MST). In a gaming simulation, a student who deliberately routed low and then answered every lower-module item correctly "would, at most, earn a 580" in Math (TM p.88).

### 1.3 Pretest questions

- There are 2 per module, 4 per section and 8 per test. "Pretest items may appear in any location … except as the first or last two items within a stage" (TM p.99).
- "To students, pretest items appear the same as operational items" (TM p.31), and responses to them "don't affect their scores" (SCORES).
- RW pretest items sit "alongside items testing the same skill/knowledge element" (TM p.31).

### 1.4 Content, formats, ordering

These are operational (scored) questions per form (AF Tables 10 and 16):

| RW domain | Share | Count | Math domain | Share | Count |
| --- | --- | --- | --- | --- | --- |
| Craft and Structure | ≈28% | 13–15 | Algebra | ≈35% | 13–15 |
| Information and Ideas | ≈26% | 12–14 | Advanced Math | ≈35% | 13–15 |
| Standard English Conventions | ≈26% | 11–15 | Problem-Solving and Data Analysis | ≈15% | 5–7 |
| Expression of Ideas | ≈20% | 8–12 | Geometry and Trigonometry | ≈15% | 5–7 |

- "All Reading and Writing test items are in the four-option multiple-choice format" (TM p.32). Math is about 75% multiple choice and 25% student-produced response (TM Table 2.3).
- RW order is Craft and Structure, Information and Ideas, Standard English Conventions, Expression of Ideas (TM Table 2.2). Within each domain except Conventions, items are ordered by skill and then easiest to hardest; Conventions items go easiest to hardest regardless of skill (TM p.31). In Math, "items are arranged from easiest to hardest" (TM p.37).

### 1.5 IRT, scoring and scale

- Multiple-choice items use a 3PL model with D = 1. SPR items use the graded response model, which is equivalent to the 2PL when scored dichotomously, so there is no lower asymptote (TM pp.79–80, 100). Calibration uses flexMIRT with fixed-item linking to a pre-equated pool (TM pp.45, 100).
- **Final score:** "maximum likelihood estimation (MLE) using a Newton-Raphson method … the basis for the student's final score" (TM p.69). "The IRT models rely on pattern scoring" (TM p.80). It uses all operational items from both modules.
- **Scale:** θ is linked to the scale by equipercentile linking through unpublished "theta-to-scale score conversion tables"; θ is "continuous on a range of -5 to 5" (TM p.82). Design goal: "All items answered correctly convert to the highest obtainable scale score … None correct convert to the lowest" (TM p.81). Sections are 200–800 in 10-point steps; the total is their sum, 400–1600 (TM pp.30, 36, 82).
- **Response patterns:** "two students who answer the same number of questions correctly … may earn differing section scores" (SCORES). This is "not the same as a 'guessing penalty'" (AF p.33). Unanswered items score 0 and wrong answers carry no penalty (TM p.68).
- **Precision:** reported score ranges "are derived from the standard error of measurement" (TM p.73). cSEM(θ) = 1/√TIF(θ), with the θ cSEM capped at 1.75. The total cSEM is √(cSEM_RW² + cSEM_M²) (TM pp.95–96). Each panel must have reliability ≥ 0.90 (TM p.103).
- **Population:** the Class of 2025 total group (N = 2,004,965) had ERW mean 521 (SD 121) and Math mean 508 (SD 126) (ANNUAL 2025). The Class of 2026 report gives means (RW 528, Math 517) but no SDs.

### 1.6 Bluebook tools

- Universal tools (TM §7.3.2): mark for review; the timer ("can hide the timer until five minutes remain … the timer can no longer be hidden"; it turns red at five minutes); the built-in Desmos calculator for the whole Math section; the reference sheet; highlights and notes (RW only); line reader; option eliminator; question menu and review page; zoom; color contrast; and expand left/right.
- Students may use their own approved handheld calculator on all Math questions. CAS calculators are banned, and no calculator is allowed in RW (AF §5.3.2; CALC).
- The reference sheet contents are in AF Appendix D (reproduced in the player as plain formulas).

### 1.7 Bluebook practice tests vs real administrations

- "The practice tests use the same multistage adaptive model" (BB). They are scored, can be paused and resumed later, and allow moving on before time expires (BB).
- Nothing official says practice tests use the identical scoring pipeline.

### 1.8 Desmos

- No public, supported way exists to embed the College Board-configured calculator. The Desmos API needs an API key. Its free Trial Tier is limited to "personal, non-commercial use or … a 90 day trial", and production use needs a paid plan or a Commercial Addendum. Keys must stay confidential, and branding must not be removed (DESMOS API Terms §§2, 3, 5).

---

## 2. Reasonable inferences (not official)

- **Routing cut in θ terms:** if θ is standardized on the reference population, "the median" is θ ≈ 0. This is the simulator's default routing point.
- **Linear θ-to-scale conversion as a stand-in for equipercentile linking:** if θ ~ N(0, 1) in the reference population and scale scores follow the published section distribution, equipercentile linking under normality reduces to `scale = mean + SD·θ`.
- **Typical SEM:** the simulated RMSE in TM Table 6.2 (≈20 points) and the 0.90 reliability floor imply section SEMs of roughly 20–40 points, larger at the extremes. Ascend's model-based ranges come out at ±30–50 points for the demo form. That is consistent in magnitude, but it is **not** validated.
- **Module 2 composition:** domain proportions are probably preserved in each module ("Questions from all four domains appear in each module", AF).
- **Shared pretest items:** the two module 2 forms of a section likely carry the same stage-two pretest items (TM p.99 describes pretest slots per stage). The importer allows this but does not require it.
- **Question Bank labels:** QB maps a 7-box domain band to Easy (1–3), Medium (4–5) and Hard (6–7) (QB). How an item's label is derived (e.g., from IRT difficulty) is not documented.

## 3. Unknown or proprietary

- Item parameters (a, b, c) for any operational or practice form.
- θ-to-scale conversion tables; the polynomial coefficients are not published either.
- The exact routing cut, and whether it differs by form or panel.
- How the official MLE handles patterns with no finite maximum. Only the endpoint rule (all correct → highest, none correct → lowest) is stated.
- Per-form test information targets, Module 2 difficulty mixes, and operational SEM or reliability values.
- How long Bluebook pauses the timer after a crash, and what happens when a student returns late from the break.

## 4. Simulator-specific approximations (what Ascend does)

### 4.1 Item parameters (`src/lib/exam.ts`, `label-estimates-v1`)

Packages may supply `irt: { a, b, c }` per item. Any parameter not marked `"calibrated"` (with a provenance note) is treated as an estimate. Discriminations below a = 0.1 are rejected as effectively uninformative. When parameters are missing or unusable (non-finite or out of range), Ascend estimates them from the author's difficulty label:

| Label | a | b | c (MCQ) | c (SPR) |
| --- | --- | --- | --- | --- |
| easy | 1.7 | −1.25 | 0.20 | 0 |
| medium | 1.7 | 0 | 0.20 | 0 |
| hard | 1.7 | +1.25 | 0.20 | 0 |

The metric is D = 1. a = 1.7 corresponds to unit discrimination on the normal-ogive metric. b assumes the reference population is N(0, 1). c = 0.2 sits just below the 0.25 blind-guess rate, as fitted lower asymptotes typically do. **These are guesses for simulation, not calibration.** Results pages say how many scored items used label estimates.

### 4.2 Routing (`src/lib/routing.ts`, `ascend-routing-v1`)

1. Score only **operational** module 1 items. Pretest and invalidated items are excluded, and a missing answer counts as incorrect.
2. Compute the EAP estimate with a **uniform prior on [−5, 5] and 101 quadrature points**, as documented (TM p.80).
3. Route to the higher module when θ̂ ≥ `thetaCut` (default 0, the assumed population median).

A package may override the cut (`routing: { method: "theta-cut", thetaCut }`). It may also opt into **approximate maximum-information routing** (Luecht & Nungester, 1998; `method: "max-information"`), which routes to whichever module 2 form gives more test information at θ̂. That is sensible once a package ships real parameters for both forms.

Routing never sees confidence, response time, pretest items or historical mastery. Adaptation happens only between modules. The decision, including θ̂, its posterior SD, the counts and the config version, is stored on the run when module 1 is submitted. **It is never recomputed.** Later key corrections change the score but not the route that was administered. If module 1 leaves no usable scored item (for example, every one was invalidated), the decision is recorded as a **fallback** to the lower module (`fallback: "no-evidence"`) rather than presented as ability-based.

Because this is pattern-based, no fixed number-correct threshold exists. Under label estimates, θ̂ ≈ 0 corresponds to about 60% expected correct on a balanced module, but the exact flip point depends on which items are answered correctly.

### 4.3 Scoring (`src/lib/scoring.ts`, `ascend-scoring-v1`)

1. **θ̂ is the MLE** under 3PL/2PL, computed over all administered **operational** items in both modules, excluding pretest and invalidated items. Log-probabilities are computed in a numerically stable form. A 1,001-point grid on [−5, 5] finds the global maximum (3PL likelihoods can be multimodal), and a safeguarded golden-section search then refines it inside the neighbouring grid cells. (The manual uses Newton–Raphson; both reach the same maximum.) A mixed pattern whose maximum lies on a bound is reported as a *boundary* solution, and a numerically flat likelihood as *uninformative*. A flipped wrong→right response can never lower θ̂: multiplying the likelihood by P/Q, which increases in θ, moves the argmax weakly right.
2. **Conversion:** `scale = mean + SD·θ̂`, using the Class of 2025 moments (RW 521/121, Math 508/126). The result is clamped to 200–800 and rounded to the nearest 10. As documented for the real test, all correct → 800 and none correct → 200. There is no route-specific cap. Lower-route ceilings arise only because easy items carry little information at high θ. For example, with the demo form, 40% correct on Math module 1 and 100% on the lower module 2 yields ≈560. That is the same magnitude as the manual's "at most 580" gaming example, but this is a plausibility check, not validation.
3. **Range:** scale ± SD·cSEM, where cSEM = 1/√TIF of the administered operational items, capped at 1.75 (the documented formula). It is evaluated at the θ of the *reported* score, so extreme patterns don't get absurd ranges. The total combines the **unrounded** section standard errors as √(SE_RW² + SE_Math²) (TM §6.3.2), then rounds and clips once. Combining already-clipped section ranges would understate uncertainty near 800. **This is a model-based interval under estimated parameters. It ignores parameter uncertainty and is not a validated confidence interval.**
4. No guessing penalty: a blank and a wrong answer score identically.
5. **Insufficient evidence:** a section is estimated only when at least half of its route's scored items remain usable (25 of 50 R&W, 20 of 40 Math) and the likelihood is informative. Otherwise it shows "No estimate", and the total is withheld. This threshold is a simulator rule, not a College Board one.
6. Versioned and reproducible: each run stores its `routingVersion` and `scoringVersion`. Scores are recomputed from stored attempts and are never stored as counters. The "estimate at completion" is computed from a snapshot of the grades and exclusions taken when the run completed (`completionInputs`). Later regrades, key corrections, invalidations and restorations therefore cannot change it.
7. **Abandoned runs** never receive an estimate. Only answered questions in the abandoned module become attempts, so untouched questions add no skips, mistakes or mastery evidence.

### 4.4 Timing and state (`src/lib/exam-run.ts`)

- Each administered module is an ordinary Ascend `Session` with an absolute deadline. Session ids are deterministic (`${runId}-${stage}`), so tabs cannot start duplicate clocks. Submission is idempotent and attempt ids remain `${sessionId}:${questionId}`.
- Strict mode follows the official rules where they are documented. The break can't be ended early, and the student clicks **Resume Testing** when it ends. The timer can't be hidden in the last five minutes and turns red then.
- **Deliberate differences from test day:**
  - Early module submission is allowed, following Bluebook *practice* tests.
  - The wall clock keeps running while the browser is closed. Ascend can't distinguish a crash from walking away, so it does not pause the way the proctor-assisted crash recovery does.
  - If a module expires while the student is away (browser closed, or the player tab hidden), only the expired module is submitted. The next module waits for the student on a Resume Testing screen instead of silently consuming its own time.
  - Only one test can be in progress. The rule is enforced inside the storage write transaction, so two tabs starting from the same snapshot cannot both commit a run; the losing tab opens the committed one.
  - If a save conflict occurs during a test, the recovery download contains only that test's responses and timing, never question content or answer keys. A "Reload saved state" control resumes from the committed data. Late starts and break overruns are recorded as *timing irregularities* and shown on results and in history.
- **Untimed practice mode** has no deadlines and an optional break. It is labelled everywhere, including results, the tests list and Exam History.
- **Sealing:** while a test is in progress, every page except the player shows a lock screen. Modules are graded at submission, so the Analytics and Mistake Journal pages would otherwise reveal module 1 performance and the route.

### 4.5 Tools

The player has: section/module heading; hideable timer; question navigator with answered and for-review states; option eliminator; mark for review; passage panel; multiple choice and student-produced response (with the live input preview); KaTeX; tables and point/line graphs; reference sheet; directions; and a "Check Your Work" review page with submission confirmation.

**Calculator:** Ascend has no licensed way to embed the College Board Desmos configuration (see §1.8). The player explains this and offers to open Desmos's public College Board calculator page in a separate window. It also notes that an approved handheld calculator is allowed. **This fallback is not equivalent to the embedded Bluebook calculator.**

Not implemented: highlights and notes, line reader, zoom, and color contrast.

## 5. Import format (`ascend.adaptiveExam` / `ascend.adaptiveModule`, schemaVersion 1)

- **Full package:**
  ```
  { schemaVersion: 1, kind: "ascend.adaptiveExam", id, title, description?, sections: ["rw","math"],
    source, provenance?: { generator?, license?, notes? }, routing?, modules: [ { id, slot, title?, questions: [...] } ] }
  ```
- **One module per file:**
  ```
  { schemaVersion: 1, kind: "ascend.adaptiveModule", exam: <same header>, module: { id, slot, questions } }
  ```
  Module files accumulate into a draft exam. The header must match exactly.
- **Slots:** `rw1`, `rw2-lower`, `rw2-higher`, `math1`, `math2-lower`, `math2-higher`. A full test is 6 modules with 147 authored questions, of which 98 are administered.
- **Questions:** the existing practice-set question schema and taxonomy, plus `pretest?: boolean` and `irt?: { a, b, c, source?: "estimated" | "calibrated", note? }`. Question order is the array order.
- **Errors (block the import):**
  - wrong module size;
  - not exactly 2 pretest items;
  - section mismatch;
  - RW not multiple choice, or multiple choice without exactly 4 options;
  - missing answer key;
  - duplicate question or module ids, or duplicate content within the exam;
  - a slot that was already imported;
  - a header mismatch with an existing draft;
  - calibrated parameters without a note;
  - a module whose operational items use a single difficulty level;
  - a higher module 2 that is not clearly harder than the lower one (mean b at least 0.25 higher).
- **Warnings:**
  - route-level domain counts outside the College Board ranges;
  - a domain missing from a module;
  - module 1 with a difficulty level under 15%;
  - an unusual Math SPR share;
  - RW domain order or Math difficulty order not followed;
  - pretest items in the first or last two positions;
  - partial IRT parameters;
  - content matching existing questions (possibly already seen in practice).
- **Behavior:** imports only add data and are applied atomically (`applyExamImport` throws on any conflict). An exam can be started only for scopes whose three modules per section are all present.
- **Prompts:** the Import page has a full-test generation prompt and per-module prompts (`src/lib/exam-prompts.ts`). Both require original content and tell the model not to invent calibrated parameters.

## 6. Calibration path

Real calibration needs item-level responses from many independent examinees on the same items, typically hundreds to thousands per item; TM p.99 cites ≥1,000 per pretested item. **Aggregate scores, such as historical Bluebook totals, cannot calibrate items.**

Practice Tests → *Response data (CSV)* exports one row per administered item. Each row has the run, slot, position, question id, pretest flag, domain, skill, label, answer, correctness, time, the parameters actually used and their source. A calibrated package can then ship `irt` values marked `"calibrated"` with a provenance note, and a new scoring config version can change the conversion. Older runs keep scoring under the version they were taken with.

## 7. Limitations

- Estimates rest on label-derived parameters and a linear conversion. They have **not been validated** against official scores, and will be biased if a package's difficulty labels are off. AI-generated items vary in quality and difficulty calibration.
- Ranges reflect measurement error under the model only.
- The wall clock keeps running when the browser is closed, and timing uses the device clock.
- There's no embedded Desmos, highlighting, notes or line reader. Graphs are limited to point/line series.
- Answers stay local to one browser profile. Locking other pages during a test protects sealing only within Ascend.
- Pretest attempts count toward skill analytics and mastery, since they are genuine practice evidence, but never toward the estimate.
