// Official Digital SAT skill taxonomy: Section → Domain → Skill.
// Subskills are free-form (custom) and attached beneath official skills.

export type SectionId = "math" | "rw";

export interface SkillDef {
  id: string;
  name: string;
  domainId: string;
  section: SectionId;
  defaultSubskills: string[];
}

export interface DomainDef {
  id: string;
  name: string;
  section: SectionId;
  skills: SkillDef[];
}

export const SECTION_NAMES: Record<SectionId, string> = {
  math: "Math",
  rw: "Reading & Writing",
};

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

type RawDomain = [name: string, skills: [name: string, subskills?: string[]][]];

const RAW: Record<SectionId, RawDomain[]> = {
  math: [
    [
      "Algebra",
      [
        ["Linear equations in one variable"],
        ["Linear equations in two variables"],
        [
          "Linear functions",
          ["Slope", "Intercepts", "Rate of Change", "Parallel Lines", "Perpendicular Lines", "Function Notation"],
        ],
        [
          "Systems of two linear equations",
          [
            "No Solution",
            "Exactly One Solution",
            "Infinitely Many Solutions",
            "Solutions on an Axis",
            "Parameter-Based Systems",
          ],
        ],
        ["Linear inequalities"],
      ],
    ],
    [
      "Advanced Math",
      [["Equivalent expressions"], ["Nonlinear equations and systems"], ["Nonlinear functions"]],
    ],
    [
      "Problem-Solving and Data Analysis",
      [
        ["Ratios, rates, proportional relationships, and units"],
        ["Percentages"],
        ["One-variable data"],
        ["Two-variable data"],
        ["Probability and conditional probability"],
        ["Inference from sample statistics"],
        ["Evaluating statistical claims"],
      ],
    ],
    [
      "Geometry and Trigonometry",
      [["Area and volume"], ["Lines, angles, and triangles"], ["Right triangles and trigonometry"], ["Circles"]],
    ],
  ],
  rw: [
    ["Information and Ideas", [["Central Ideas and Details"], ["Command of Evidence"], ["Inferences"]]],
    ["Craft and Structure", [["Words in Context"], ["Text Structure and Purpose"], ["Cross-Text Connections"]]],
    ["Expression of Ideas", [["Rhetorical Synthesis"], ["Transitions"]]],
    ["Standard English Conventions", [["Boundaries"], ["Form, Structure, and Sense"]]],
  ],
};

export const DOMAINS: DomainDef[] = (Object.keys(RAW) as SectionId[]).flatMap((section) =>
  RAW[section].map(([name, skills]) => {
    const domainId = `${section}.${slug(name)}`;
    return {
      id: domainId,
      name,
      section,
      skills: skills.map(([skillName, subs]) => ({
        id: `${domainId}.${slug(skillName)}`,
        name: skillName,
        domainId,
        section,
        defaultSubskills: subs ?? [],
      })),
    };
  }),
);

export const SKILLS: SkillDef[] = DOMAINS.flatMap((d) => d.skills);

const norm = (s: string) => slug(s);

// Aliases commonly produced by AI generators.
const SKILL_ALIASES: Record<string, string> = {
  "systems-of-linear-equations": "math.algebra.systems-of-two-linear-equations",
  "systems-of-equations": "math.algebra.systems-of-two-linear-equations",
  "number-of-solutions": "math.algebra.systems-of-two-linear-equations",
  "linear-equations-in-1-variable": "math.algebra.linear-equations-in-one-variable",
  "linear-equations-in-2-variables": "math.algebra.linear-equations-in-two-variables",
  "words-in-context": "rw.craft-and-structure.words-in-context",
  "vocabulary-in-context": "rw.craft-and-structure.words-in-context",
  "cross-text-connection": "rw.craft-and-structure.cross-text-connections",
  "form-structure-sense": "rw.standard-english-conventions.form-structure-and-sense",
  "ratios-rates-proportional-relationships-and-units":
    "math.problem-solving-and-data-analysis.ratios-rates-proportional-relationships-and-units",
};

export function findDomain(section: SectionId, name: string): DomainDef | undefined {
  const n = norm(name);
  return DOMAINS.find((d) => d.section === section && (norm(d.name) === n || d.id === name));
}

/** Resolve a skill name (case/punctuation insensitive) to its canonical definition. */
export function findSkill(section: SectionId, name: string): SkillDef | undefined {
  const n = norm(name);
  const direct = SKILLS.find((s) => s.section === section && (norm(s.name) === n || s.id === name));
  if (direct) return direct;
  const alias = SKILL_ALIASES[n];
  return alias ? SKILLS.find((s) => s.id === alias && s.section === section) : undefined;
}

export function getSkill(id: string): SkillDef | undefined {
  return SKILLS.find((s) => s.id === id);
}

export function getDomain(id: string): DomainDef | undefined {
  return DOMAINS.find((d) => d.id === id);
}

export function skillLabel(id: string): string {
  return getSkill(id)?.name ?? id;
}

export function domainLabel(id: string): string {
  return getDomain(id)?.name ?? id;
}
