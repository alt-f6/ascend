import { ADAPTIVE_EXAM_SCHEMA_VERSION } from "./schemas";
import type { Difficulty, ModuleSlotId } from "./types";

/**
 * Deterministic, template-generated demo package for trying the adaptive simulator.
 * All content is original to Ascend (no College Board material). Imported with
 * sourceType "sample", so its attempts never reach statistics, mastery or history.
 * Item quality is intentionally simple: this exercises the structure, not SAT content quality.
 */

type Item = Record<string, unknown> & { id: string; difficulty: Difficulty; pretest?: boolean };

function rng(seed: number) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = ReturnType<typeof rng>;
const int = (r: Rand, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

/** Four unique options in a seeded order; returns options and the key letter. */
function choices(r: Rand, correct: string, distractors: string[]): { options: string[]; correctAnswer: string } {
  const pool = [...new Set(distractors.filter((d) => d !== correct))].slice(0, 3);
  let k = 1;
  while (pool.length < 3) pool.push(`${correct}${"′".repeat(k++)}`);
  const all = [correct, ...pool].map((v) => [r(), v] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  return { options: all, correctAnswer: "ABCD"[all.indexOf(correct)] };
}

const m = (x: number | string) => `$${x}$`;

// ---------- Math ----------

type MathGen = (r: Rand, d: Difficulty) => Omit<Item, "id" | "difficulty">;
const ALG = { section: "math", domain: "Algebra" };
const ADV = { section: "math", domain: "Advanced Math" };
const PSDA = { section: "math", domain: "Problem-Solving and Data Analysis" };
const GEO = { section: "math", domain: "Geometry and Trigonometry" };

const mathGens: Record<"alg" | "adv" | "psda" | "geo", MathGen[]> = {
  alg: [
    (r, d) => {
      const a = int(r, 2, d === "hard" ? 9 : 6), x = int(r, -6, 9), b = int(r, 1, 15);
      return { ...ALG, skill: "Linear equations in one variable", type: "mcq", prompt: `If ${m(`${a}x + ${b} = ${a * x + b}`)}, what is the value of ${m("x")}?`,
        ...choices(r, m(x), [m(x + 1), m(-x), m(x - 2)]), explanation: `Subtract ${b} and divide by ${a}: $x = ${x}$.` };
    },
    (r, d) => {
      const x1 = int(r, -4, 3), dx = int(r, 1, 4), mm = int(r, -3, 4) || 2, y1 = int(r, -5, 6);
      const y2 = y1 + mm * dx;
      return { ...ALG, skill: "Linear functions", subskill: "Slope", type: d === "easy" ? "mcq" : "spr",
        prompt: `A line in the ${m("xy")}-plane passes through the points ${m(`(${x1}, ${y1})`)} and ${m(`(${x1 + dx}, ${y2})`)}. What is the slope of the line?`,
        ...(d === "easy" ? choices(r, m(mm), [m(-mm), m(dx), m(y2 - y1)]) : { correctAnswer: String(mm) }),
        explanation: `Slope $= \\frac{${y2} - ${y1}}{${dx}} = ${mm}$.` };
    },
    (r) => {
      const x = int(r, 1, 6), y = int(r, 1, 6), a = int(r, 2, 5);
      return { ...ALG, skill: "Systems of two linear equations", type: "spr",
        prompt: `$$\\begin{aligned} x + y &= ${x + y} \\\\ ${a}x - y &= ${a * x - y} \\end{aligned}$$ The solution to the system of equations above is ${m("(x, y)")}. What is the value of ${m("x")}?`,
        correctAnswer: String(x), explanation: `Add the equations: $${a + 1}x = ${(a + 1) * x}$, so $x = ${x}$.` };
    },
    (r) => {
      const a = int(r, 2, 5), b = int(r, 2, 6) * a;
      return { ...ALG, skill: "Systems of two linear equations", subskill: "No Solution", type: "mcq",
        prompt: `$$\\begin{aligned} ${a}x + 3y &= 7 \\\\ kx + 6y &= ${b} \\end{aligned}$$ For what value of ${m("k")} does the system have no solution?`,
        ...choices(r, m(2 * a), [m(a), m(-2 * a), m(3 * a)]), explanation: `Parallel lines need equal slopes: $k = ${2 * a}$, and $${b} \\ne 14$ so the lines are distinct.` };
    },
    (r) => {
      const a = int(r, 2, 6), c = int(r, 5, 30);
      const bound = Math.floor(c / a);
      return { ...ALG, skill: "Linear inequalities", type: "mcq", prompt: `Which value of ${m("x")} satisfies ${m(`${a}x < ${c}`)}?`,
        ...choices(r, m(bound - (c % a === 0 ? 1 : 0)), [m(bound + 1), m(bound + 2), m(bound + 3)]), explanation: `$x < \\frac{${c}}{${a}}$.` };
    },
    (r) => {
      const rate = int(r, 3, 12), base = int(r, 10, 60);
      return { ...ALG, skill: "Linear equations in two variables", type: "mcq",
        prompt: `A plan charges a fixed fee of ${m(`\\$${base}`)} plus ${m(`\\$${rate}`)} per hour. Which equation gives the total cost ${m("C")}, in dollars, for ${m("h")} hours?`,
        ...choices(r, m(`C = ${rate}h + ${base}`), [m(`C = ${base}h + ${rate}`), m(`C = ${rate + base}h`), m(`C = ${rate}(h + ${base})`)]),
        explanation: "The hourly rate multiplies $h$; the fixed fee is added once." };
    },
  ],
  adv: [
    (r) => {
      const a = int(r, 1, 7), b = int(r, 1, 7);
      return { ...ADV, skill: "Equivalent expressions", type: "mcq", prompt: `Which expression is equivalent to ${m(`(x + ${a})(x + ${b})`)}?`,
        ...choices(r, m(`x^2 + ${a + b}x + ${a * b}`), [m(`x^2 + ${a * b}x + ${a + b}`), m(`x^2 + ${a * b}`), m(`x^2 + ${a + b}x + ${a + b}`)]),
        explanation: `Expand: $x^2 + ${a + b}x + ${a * b}$.` };
    },
    (r, d) => {
      const p = int(r, 1, 8), q = int(r, 1, 8);
      return { ...ADV, skill: "Nonlinear equations and systems", type: d === "hard" ? "spr" : "mcq",
        prompt: `What is the sum of the solutions to ${m(`x^2 - ${p + q}x + ${p * q} = 0`)}?`,
        ...(d === "hard" ? { correctAnswer: String(p + q) } : choices(r, m(p + q), [m(p * q), m(-(p + q)), m(Math.abs(p - q))])),
        explanation: `The solutions are $${p}$ and $${q}$; their sum is $${p + q}$.` };
    },
    (r) => {
      const b = int(r, 2, 10) * 2;
      return { ...ADV, skill: "Nonlinear equations and systems", type: "spr",
        prompt: `For what positive value of ${m("c")} does ${m(`x^2 + ${b}x + c = 0`)} have exactly one real solution?`,
        correctAnswer: String((b / 2) ** 2), explanation: `The discriminant $${b}^2 - 4c = 0$ gives $c = ${(b / 2) ** 2}$.` };
    },
    (r) => {
      const a = int(r, 2, 5), base = int(r, 2, 3), x = int(r, 1, 3);
      return { ...ADV, skill: "Nonlinear functions", type: "mcq", prompt: `The function ${m("f")} is defined by ${m(`f(x) = ${a}(${base})^x`)}. What is the value of ${m(`f(${x})`)}?`,
        ...choices(r, m(a * base ** x), [m((a * base) ** x), m(a * base * x), m(a + base ** x)]), explanation: `$${a}\\cdot ${base}^${x} = ${a * base ** x}$.` };
    },
    (r) => {
      const h = int(r, -5, 5), k = int(r, -9, 9);
      return { ...ADV, skill: "Nonlinear functions", type: "mcq",
        prompt: `The graph of ${m(`y = (x ${h < 0 ? "+" : "-"} ${Math.abs(h)})^2 ${k < 0 ? "-" : "+"} ${Math.abs(k)}`)} in the ${m("xy")}-plane has its vertex at which point?`,
        ...choices(r, m(`(${h}, ${k})`), [m(`(${-h}, ${k})`), m(`(${h}, ${-k})`), m(`(${k}, ${h})`)]), explanation: "Vertex form $y = (x - h)^2 + k$ has vertex $(h, k)$." };
    },
  ],
  psda: [
    (r, d) => {
      const p = int(r, 1, 9) * 5, n = int(r, 2, 16) * 20;
      if (d !== "hard")
        return { ...PSDA, skill: "Percentages", type: "spr", prompt: `What is ${m(`${p}\\%`)} of ${m(n)}?`, correctAnswer: String((p * n) / 100), explanation: `$${p / 100} \\times ${n} = ${(p * n) / 100}$.` };
      const up = int(r, 1, 4) * 10;
      const down = Math.round((1 - 1 / (1 + up / 100)) * 1000) / 10;
      return { ...PSDA, skill: "Percentages", type: "mcq", prompt: `A price increases by ${m(`${up}\\%`)} and then decreases by ${m("p\\%")}, returning to its original value. Which is closest to ${m("p")}?`,
        ...choices(r, m(down), [m(up), m(up / 2), m(down + 5)]), explanation: `$(1 + ${up / 100})(1 - p/100) = 1$.` };
    },
    (r) => {
      const speed = int(r, 30, 70), hours = int(r, 2, 5);
      return { ...PSDA, skill: "Ratios, rates, proportional relationships, and units", type: "mcq",
        prompt: `A car travels at a constant ${m(speed)} miles per hour. How many miles does it travel in ${m(hours * 60)} minutes?`,
        ...choices(r, m(speed * hours), [m(speed * hours * 60), m(speed + hours), m(speed * (hours - 1))]), explanation: `${hours * 60} minutes is ${hours} hours: $${speed} \\times ${hours}$.` };
    },
    (r) => {
      const vals = Array.from({ length: 5 }, () => int(r, 2, 20));
      const sum = vals.reduce((s, v) => s + v, 0);
      const extra = 5 - (sum % 5);
      vals[4] += extra % 5;
      const mean = vals.reduce((s, v) => s + v, 0) / 5;
      return { ...PSDA, skill: "One-variable data", type: "spr", prompt: `What is the mean of the data set ${m(vals.join(", "))}?`, correctAnswer: String(mean), explanation: `Sum / 5 = ${mean}.` };
    },
    (r) => {
      const a = int(r, 10, 30), b = int(r, 10, 30), c = int(r, 10, 30), e = int(r, 10, 30);
      return { ...PSDA, skill: "Probability and conditional probability", type: "mcq",
        prompt: "The table shows how a group of students answered a survey. If a student who prefers mornings is selected at random, what is the probability the student is a senior?",
        table: { headers: ["", "Prefers mornings", "Prefers evenings"], rows: [["Junior", String(a), String(b)], ["Senior", String(c), String(e)]] },
        ...choices(r, m(`\\frac{${c}}{${a + c}}`), [m(`\\frac{${c}}{${a + b + c + e}}`), m(`\\frac{${a}}{${a + c}}`), m(`\\frac{${c}}{${c + e}}`)]),
        explanation: `Restrict to the ${a + c} morning students; ${c} are seniors.` };
    },
  ],
  geo: [
    (r) => {
      const a = int(r, 3, 12), b = int(r, 3, 12);
      const h = int(r, 2, 6);
      return { ...GEO, skill: "Area and volume", type: "mcq",
        prompt: `A rectangular box has a length of ${m(a)}, a width of ${m(b)}, and a height of ${m(h)}. What is the volume of the box?`,
        ...choices(r, m(a * b * h), [m(a * b), m(2 * (a * b + b * h + a * h)), m(a + b + h)]), explanation: `$V = ${a} \\times ${b} \\times ${h}$.` };
    },
    (r) => {
      const [p, q, h] = [[3, 4, 5], [5, 12, 13], [8, 15, 17], [7, 24, 25]][int(r, 0, 3)];
      const k = int(r, 1, 3);
      return { ...GEO, skill: "Right triangles and trigonometry", type: "mcq",
        prompt: `In right triangle ${m("ABC")}, angle ${m("C")} is a right angle, ${m(`AC = ${p * k}`)}, and ${m(`BC = ${q * k}`)}. What is ${m("\\sin A")}?`,
        ...choices(r, m(`\\frac{${q}}{${h}}`), [m(`\\frac{${p}}{${h}}`), m(`\\frac{${q}}{${p}}`), m(`\\frac{${h}}{${q}}`)]), explanation: `$AB = ${h * k}$; $\\sin A = \\frac{BC}{AB}$.` };
    },
    (r) => {
      const x = int(r, 20, 70), y = int(r, 20, 80);
      return { ...GEO, skill: "Lines, angles, and triangles", type: "spr", prompt: `Two angles of a triangle measure ${m(`${x}^\\circ`)} and ${m(`${y}^\\circ`)}. What is the measure, in degrees, of the third angle?`,
        correctAnswer: String(180 - x - y), explanation: "Angles in a triangle sum to $180^\\circ$." };
    },
    (r) => {
      const h = int(r, -6, 6), k = int(r, -6, 6), rad = int(r, 2, 9);
      return { ...GEO, skill: "Circles", type: "mcq",
        prompt: `The equation ${m(`(x ${h < 0 ? "+" : "-"} ${Math.abs(h)})^2 + (y ${k < 0 ? "+" : "-"} ${Math.abs(k)})^2 = ${rad * rad}`)} defines a circle in the ${m("xy")}-plane. What is the radius of the circle?`,
        ...choices(r, m(rad), [m(rad * rad), m(2 * rad), m(rad + 1)]), explanation: `$r^2 = ${rad * rad}$, so $r = ${rad}$.` };
    },
  ],
};

// ---------- Reading and Writing ----------

interface Scenario {
  name: string;
  role: string;
  topic: string;
  claim: string;
  prior: string;
  support: string;
  aside: string;
  implication: string;
}

const SCENARIOS: Scenario[] = [
  { name: "Mara Lind", role: "ecologist", topic: "kelp forests", claim: "sea otters help kelp forests recover by keeping sea urchin populations low", prior: "kelp loss was driven mainly by warming water", support: "kelp density tripled at sites where otters returned", aside: "kelp can grow more than half a meter in a single day", implication: "protecting otters may be an effective way to restore kelp" },
  { name: "Tomás Reyes", role: "entomologist", topic: "urban bees", claim: "small rooftop gardens can support surprisingly diverse bee communities", prior: "city bees depend almost entirely on large parks", support: "rooftop plots recorded forty bee species over two summers", aside: "honeybees communicate through a movement called the waggle dance", implication: "planners could boost pollinators without setting aside new parkland" },
  { name: "Imani Okoro", role: "archaeologist", topic: "ancient pottery", claim: "coastal villages traded pottery over far greater distances than once assumed", prior: "pottery was made and used within a single valley", support: "clay in the vessels matched deposits three hundred kilometers away", aside: "the vessels were decorated with spiral patterns", implication: "these communities maintained long-distance exchange networks" },
  { name: "Leah Varga", role: "psychologist", topic: "sleep and memory", claim: "a short afternoon nap can strengthen recently learned word lists", prior: "only overnight sleep consolidates new memories", support: "napping participants recalled more words than those who stayed awake", aside: "many participants reported drinking coffee in the morning", implication: "brief daytime sleep may aid students studying vocabulary" },
  { name: "Arjun Mehta", role: "geologist", topic: "glacial rivers", claim: "meltwater from retreating glaciers is changing the chemistry of mountain rivers", prior: "river chemistry was stable across decades", support: "dissolved calcium levels rose each year as the glacier shrank", aside: "the river is a popular destination for kayakers", implication: "downstream ecosystems may face gradual chemical shifts" },
  { name: "Noor Haddad", role: "literary scholar", topic: "a novel's narrator", claim: "the novel's narrator is deliberately unreliable, and the gaps in the story are intentional", prior: "the novel's gaps were simply editing errors", support: "early drafts show the author adding contradictions in later revisions", aside: "the novel was first published in a literary magazine", implication: "readers are meant to question the narrator's account" },
  { name: "Sven Holm", role: "urban climatologist", topic: "street trees", claim: "rows of street trees noticeably lower summer temperatures on nearby sidewalks", prior: "trees mattered little compared with building materials", support: "shaded sidewalks measured up to eight degrees cooler at midday", aside: "the city planted its first street trees over a century ago", implication: "expanding tree cover could reduce heat risk for pedestrians" },
  { name: "Keiko Arai", role: "marine biologist", topic: "octopus problem solving", claim: "octopuses can learn to open containers by watching another octopus", prior: "octopuses, being solitary, learn only by trial and error", support: "observer octopuses opened jars faster than those that had not watched", aside: "octopuses have three hearts", implication: "social learning may not require a social lifestyle" },
  { name: "Elena Petrova", role: "conservator", topic: "medieval inks", claim: "the scribes of one monastery mixed their own inks from local plants", prior: "the monastery imported its ink from distant cities", support: "chemical traces in the ink matched oak galls from nearby forests", aside: "the manuscripts are stored in a climate-controlled room", implication: "the monastery was more self-sufficient than records suggest" },
  { name: "David Mensah", role: "ornithologist", topic: "wind turbines", claim: "placing turbines away from ridgelines sharply reduces collisions with migrating birds", prior: "turbine collisions were unavoidable wherever turbines stood", support: "turbines in valleys recorded far fewer strikes than ridge turbines", aside: "some turbine blades are longer than a football field", implication: "careful siting can make wind power safer for birds" },
  { name: "Lucía Moreno", role: "linguist", topic: "music training", claim: "children who study music identify speech sounds more accurately", prior: "music lessons had no measurable effect on language skills", support: "students in music classes outperformed peers on sound-discrimination tests", aside: "the school offered both violin and piano", implication: "music education might support early reading development" },
  { name: "Hana Novak", role: "botanist", topic: "desert plants", claim: "a desert shrub stores water in its roots during rare storms", prior: "the shrub survived droughts by going dormant", support: "root moisture stayed high for months after heavy rain", aside: "the shrub's flowers bloom only at night", implication: "the shrub can remain active long after storms pass" },
];

const WIC: { sentence: string; word: string; wrong: string[] }[] = [
  { sentence: "Because the evidence was ______, the committee postponed its decision until more data arrived.", word: "inconclusive", wrong: ["decisive", "abundant", "irrelevant"] },
  { sentence: "The architect's design was praised for being ______: every element served a clear purpose.", word: "economical", wrong: ["ornate", "haphazard", "extravagant"] },
  { sentence: "Although the theory was once ______, it is now accepted by most researchers in the field.", word: "controversial", wrong: ["obvious", "popular", "trivial"] },
  { sentence: "The historian's account is ______, drawing on letters, diaries, and official records alike.", word: "comprehensive", wrong: ["speculative", "brief", "biased"] },
  { sentence: "The new policy had an ______ effect, discouraging the very behavior it aimed to encourage.", word: "unintended", wrong: ["immediate", "intended", "insignificant"] },
  { sentence: "Her critique was ______ rather than harsh, pointing out flaws while suggesting improvements.", word: "constructive", wrong: ["dismissive", "vague", "hostile"] },
  { sentence: "The poet's imagery is so ______ that readers can almost hear the waves she describes.", word: "vivid", wrong: ["obscure", "repetitive", "restrained"] },
  { sentence: "Early maps of the region were ______, often placing rivers many kilometers from their true courses.", word: "inaccurate", wrong: ["detailed", "ancient", "colorful"] },
  { sentence: "The scientist remained ______ about the results, refusing to draw conclusions from a single trial.", word: "cautious", wrong: ["exuberant", "indifferent", "certain"] },
  { sentence: "The museum's collection is ______, ranging from ancient coins to contemporary sculpture.", word: "eclectic", wrong: ["uniform", "modest", "fragile"] },
];

const RW = (domain: string, skill: string) => ({ section: "rw", domain, skill, type: "mcq" });
const CS = "Craft and Structure", II = "Information and Ideas", SEC = "Standard English Conventions", EOI = "Expression of Ideas";
const intro = (s: Scenario) => `${s.role[0].toUpperCase()}${s.role.slice(1)} ${s.name} studied ${s.topic}.`;
const other = (s: Scenario, k: number) => SCENARIOS[(SCENARIOS.indexOf(s) + k) % SCENARIOS.length];

type RwGen = (r: Rand, s: Scenario, i: number) => Omit<Item, "id" | "difficulty">;
const rwGens: Record<string, RwGen> = {
  wic: (r, _s, i) => {
    const w = WIC[i % WIC.length];
    return { ...RW(CS, "Words in Context"), passage: w.sentence, prompt: "Which choice completes the text with the most logical and precise word or phrase?", ...choices(r, w.word, w.wrong) };
  },
  structure: (r, s) => ({ ...RW(CS, "Text Structure and Purpose"),
    passage: `For years, many researchers believed that ${s.prior}. ${intro(s)} The work suggests instead that ${s.claim}.`,
    prompt: "Which choice best describes the overall structure of the text?",
    ...choices(r, "It presents a long-held view and then describes research that challenges it.", ["It describes a method and then lists its practical limitations.", "It compares two studies that reached the same conclusion.", "It summarizes a debate without taking a position."]) }),
  crossText: (r, s) => ({ ...RW(CS, "Cross-Text Connections"),
    passage: `Text 1\nIt is widely held that ${s.prior}. On this view, little else needs explaining.`,
    secondaryPassage: `Text 2\n${intro(s)} The findings indicate that ${s.claim}.`,
    prompt: "Based on the texts, how would the author of Text 2 most likely respond to the view described in Text 1?",
    ...choices(r, "By arguing that the view overlooks evidence that points to a different explanation", ["By agreeing that the view is fully supported by recent findings", "By claiming that the topic cannot be studied scientifically", "By suggesting that the view applies only to older studies"]) }),
  central: (r, s) => ({ ...RW(II, "Central Ideas and Details"),
    passage: `${intro(s)} After careful observation, the evidence suggested that ${s.claim}. Notably, ${s.aside}.`,
    prompt: "Which choice best states the main idea of the text?",
    ...choices(r, `Research suggests that ${s.claim}.`, [`Researchers have confirmed that ${s.prior}.`, `${s.aside[0].toUpperCase()}${s.aside.slice(1)}.`, `Research suggests that ${other(s, 1).claim}.`]) }),
  evidence: (r, s) => ({ ...RW(II, "Command of Evidence"),
    passage: `${intro(s)} The researcher claims that ${s.claim}.`,
    prompt: "Which finding, if true, would most directly support the researcher's claim?",
    ...choices(r, `${s.support[0].toUpperCase()}${s.support.slice(1)}.`, [`${s.aside[0].toUpperCase()}${s.aside.slice(1)}.`, `${other(s, 2).support[0].toUpperCase()}${other(s, 2).support.slice(1)}.`, `Some earlier researchers believed that ${s.prior}.`]) }),
  inference: (r, s) => ({ ...RW(II, "Inferences"),
    passage: `${intro(s)} The results showed that ${s.claim}. Therefore, it is reasonable to conclude that ______`,
    prompt: "Which choice most logically completes the text?",
    ...choices(r, `${s.implication}.`, [`${s.prior}.`, `${other(s, 3).implication}.`, `${s.aside}.`]) }),
  boundary: (r, s) => ({ ...RW(SEC, "Boundaries"),
    passage: `${s.role[0].toUpperCase()}${s.role.slice(1)} ${s.name} spent several seasons studying ______ results surprised many colleagues.`,
    prompt: "Which choice completes the text so that it conforms to the conventions of Standard English?",
    ...choices(r, `${s.topic}; the`, [`${s.topic}, the`, `${s.topic} the`, `${s.topic}, and, the`]) }),
  form: (r, s) => ({ ...RW(SEC, "Form, Structure, and Sense"),
    passage: `The results of ${s.name}'s experiments on ${s.topic} ______ that ${s.claim}.`,
    prompt: "Which choice completes the text so that it conforms to the conventions of Standard English?",
    ...choices(r, "indicate", ["indicates", "has indicated", "is indicating"]) }),
  transition: (r, s) => ({ ...RW(EOI, "Transitions"),
    passage: `Many researchers long assumed that ${s.prior}. ______ ${s.name}'s research suggests that ${s.claim}.`,
    prompt: "Which choice completes the text with the most logical transition?",
    ...choices(r, "However,", ["Therefore,", "For example,", "Similarly,"]) }),
  synthesis: (r, s) => ({ ...RW(EOI, "Rhetorical Synthesis"),
    passage: `While researching a topic, a student has taken the following notes:\n\n- ${s.name} is a ${s.role}.\n- ${s.name} studied ${s.topic}.\n- Finding: ${s.claim}.\n- Supporting result: ${s.support}.`,
    prompt: `The student wants to emphasize the evidence for ${s.name}'s finding. Which choice most effectively uses relevant information from the notes to accomplish this goal?`,
    ...choices(r, `In ${s.name}'s study, ${s.support}, supporting the finding that ${s.claim}.`, [`${s.name} is a ${s.role} who studied ${s.topic}.`, `${s.name}'s study concerned ${s.topic}, a subject of ongoing research.`, `Many people are interested in ${s.topic}.`]) }),
};

// Domain plan per R&W module (27 = 25 operational + 2 pretest).
const RW_PLAN: [gen: keyof typeof rwGens, count: number][] = [
  ["wic", 3], ["structure", 2], ["crossText", 2], ["central", 3], ["evidence", 2], ["inference", 2],
  ["boundary", 4], ["form", 3], ["transition", 3], ["synthesis", 3],
];
// Math plan per module (22): algebra 8, advanced 8, PSDA 3, geometry 3 (two of these are pretest).
const MATH_PLAN: [keyof typeof mathGens, number][] = [["alg", 8], ["adv", 8], ["psda", 3], ["geo", 3]];

const DIFFICULTY_MIX: Record<"stage1" | "lower" | "higher", [number, number, number]> = {
  stage1: [0.34, 0.36, 0.3],
  lower: [0.45, 0.4, 0.15],
  higher: [0.15, 0.35, 0.5],
};

function difficultyList(n: number, mix: [number, number, number], r: Rand): Difficulty[] {
  const easy = Math.round(n * mix[0]);
  const hard = Math.round(n * mix[2]);
  const list: Difficulty[] = [...Array(easy).fill("easy"), ...Array(n - easy - hard).fill("medium"), ...Array(hard).fill("hard")];
  return list.map((d) => [r(), d] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

const ORDER: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };

/** Regenerate until the content is new to the package (the importer rejects duplicate content). */
function fresh(seen: Set<string>, make: () => Omit<Item, "id" | "difficulty">): Omit<Item, "id" | "difficulty"> {
  for (let i = 0; i < 50; i++) {
    const q = make();
    const key = JSON.stringify([q.prompt, q.passage, q.secondaryPassage, [...((q.options as string[] | undefined) ?? [])].sort(), q.table]);
    if (!seen.has(key)) {
      seen.add(key);
      return q;
    }
  }
  throw new Error("Demo generator could not produce unique content");
}

function buildModule(slot: ModuleSlotId, seed: number, prefix: string, seen: Set<string>): { id: string; slot: ModuleSlotId; questions: Item[] } {
  const r = rng(seed);
  const kind = slot.endsWith("lower") ? "lower" : slot.endsWith("higher") ? "higher" : "stage1";
  const rw = slot.startsWith("rw");
  const items: Item[] = [];
  if (rw) {
    const offset = { rw1: 0, "rw2-lower": 4, "rw2-higher": 8 }[slot as "rw1"] ?? 0;
    const diffs = difficultyList(27, DIFFICULTY_MIX[kind], r);
    let n = 0;
    // Official order: Craft and Structure, Information and Ideas, Standard English Conventions,
    // Expression of Ideas. Within a domain by skill then difficulty; conventions by difficulty only.
    let sec: Item[] = [];
    for (const [gen, count] of RW_PLAN) {
      const group: Item[] = [];
      for (let i = 0; i < count; i++) {
        const scenario = SCENARIOS[(offset + i * 5 + RW_PLAN.findIndex((p) => p[0] === gen)) % SCENARIOS.length];
        const wicIndex = { rw1: 0, "rw2-lower": 3, "rw2-higher": 6 }[slot as "rw1"] + i;
        group.push({ id: "", difficulty: diffs[n++], ...fresh(seen, () => rwGens[gen](r, scenario, wicIndex)) });
      }
      group.sort((a, b) => ORDER[a.difficulty] - ORDER[b.difficulty]);
      if (gen === "boundary" || gen === "form") {
        sec.push(...group);
        if (gen === "form") {
          items.push(...sec.sort((a, b) => ORDER[a.difficulty] - ORDER[b.difficulty]));
          sec = [];
        }
      } else items.push(...group);
    }
    // Pretest: one Information and Ideas and one Expression of Ideas item, placed with their skill.
    items[9].pretest = true;
    items[22].pretest = true;
  } else {
    const diffs = difficultyList(22, DIFFICULTY_MIX[kind], r);
    let n = 0;
    for (const [domain, count] of MATH_PLAN) {
      for (let i = 0; i < count; i++) {
        const gens = mathGens[domain];
        const d = diffs[n++];
        items.push({ id: "", difficulty: d, ...fresh(seen, () => gens[(i + seed) % gens.length](r, d)) });
      }
    }
    items.sort((a, b) => ORDER[a.difficulty] - ORDER[b.difficulty]);
    // Pretest: one algebra and one advanced math item, never in the first or last two positions.
    const inside = (i: number) => i >= 2 && i < items.length - 2;
    const algIdx = items.findIndex((q, i) => q.domain === "Algebra" && inside(i));
    const advIdx = items.findLastIndex((q, i) => q.domain === "Advanced Math" && inside(i));
    items[algIdx].pretest = true;
    items[advIdx].pretest = true;
  }
  return { id: `${prefix}-${slot}`, slot, questions: items.map((q, i) => ({ ...q, id: `${prefix}-${slot}-${String(i + 1).padStart(2, "0")}` })) };
}

export const DEMO_EXAM_ID = "ascend-demo-adaptive-001";

export function buildDemoExam(): Record<string, unknown> {
  const slots: ModuleSlotId[] = ["rw1", "rw2-lower", "rw2-higher", "math1", "math2-lower", "math2-higher"];
  const seen = new Set<string>();
  return {
    schemaVersion: ADAPTIVE_EXAM_SCHEMA_VERSION,
    kind: "ascend.adaptiveExam",
    id: DEMO_EXAM_ID,
    title: "Demo Adaptive Practice Test",
    description: "Template-generated original questions for trying the adaptive simulator. Excluded from statistics.",
    sections: ["rw", "math"],
    source: { type: "other", name: "Ascend demo (template-generated)" },
    provenance: { generator: "src/lib/exam-demo.ts", license: "Original Ascend content", notes: "Structural demo; item difficulty labels are nominal." },
    modules: slots.map((slot, i) => buildModule(slot, 1009 + i * 7919, "demo", seen)),
  };
}
