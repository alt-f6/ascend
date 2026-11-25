import { PRACTICE_SET_SCHEMA_VERSION } from "./schemas";

/**
 * Demo practice set. Imported with sourceType "sample" so its attempts are
 * excluded from analytics and mastery. Written for this app (not College Board content).
 */
export const SAMPLE_SET = {
  schemaVersion: PRACTICE_SET_SCHEMA_VERSION,
  id: "ascend-demo-001",
  title: "Demo — Mixed Format Tour",
  description: "Six demo questions showing every supported format. Excluded from statistics.",
  section: "mixed",
  mode: "learning",
  timeLimitMinutes: 10,
  source: { type: "other", name: "Ascend demo" },
  questions: [
    {
      id: "demo-sys-1",
      section: "math",
      domain: "Algebra",
      skill: "Systems of two linear equations",
      subskill: "No Solution",
      difficulty: "medium",
      type: "mcq",
      prompt:
        "$$\\begin{aligned} 3x - 2y &= 7 \\\\ kx - 4y &= 10 \\end{aligned}$$ For what value of $k$ does the system of equations above have no solution?",
      options: ["$-6$", "$3$", "$6$", "$7$"],
      correctAnswer: "C",
      explanation:
        "No solution means parallel lines: equal slopes, different intercepts. Scale the first equation by 2: $6x - 4y = 14$. With $k = 6$ the left sides match but $14 \\ne 10$, so there is no solution.",
      alternativeSolution: "Set the ratio $\\frac{3}{k} = \\frac{-2}{-4}$, giving $k = 6$; then confirm $\\frac{7}{10} \\ne \\frac{1}{2}$.",
      desmosStrategy: "Enter both equations with a slider for $k$; find the value where the lines become parallel.",
      tags: ["number-of-solutions"],
    },
    {
      id: "demo-lf-1",
      section: "math",
      domain: "Algebra",
      skill: "Linear functions",
      subskill: "Slope",
      difficulty: "easy",
      type: "spr",
      prompt: "The table shows values of the linear function $f$. What is the slope of the graph of $y = f(x)$?",
      table: { caption: "Values of f", headers: ["$x$", "$f(x)$"], rows: [["1", "4"], ["4", "9"], ["7", "14"]] },
      correctAnswer: "5/3",
      explanation: "$m = \\frac{9 - 4}{4 - 1} = \\frac{5}{3}$. Accepted: 5/3, 1.666, 1.667.",
    },
    {
      id: "demo-2var-1",
      section: "math",
      domain: "Problem-Solving and Data Analysis",
      skill: "Two-variable data",
      difficulty: "medium",
      type: "mcq",
      prompt: "The scatterplot shows data with a line of best fit. Which is closest to the slope of the line of best fit?",
      graph: {
        kind: "scatter",
        xLabel: "Hours studied",
        yLabel: "Score",
        series: [
          { name: "Data", points: [[1, 52], [2, 55], [3, 61], [4, 63], [5, 70], [6, 72], [7, 78]] },
          { name: "Best fit", points: [[1, 51], [7, 78]] },
        ],
      },
      options: ["$0.2$", "$4.5$", "$9$", "$51$"],
      correctAnswer: "B",
      explanation: "From $(1, 51)$ to $(7, 78)$: $\\frac{27}{6} = 4.5$.",
    },
    {
      id: "demo-wic-1",
      section: "rw",
      domain: "Craft and Structure",
      skill: "Words in Context",
      difficulty: "medium",
      type: "mcq",
      passage:
        "Although early critics dismissed the novelist's experimental structure as merely ______, later scholars argued that its fragmented chapters deliberately mirror the narrator's unreliable memory.",
      prompt: "Which choice completes the text with the most logical and precise word or phrase?",
      options: ["gratuitous", "meticulous", "conventional", "ubiquitous"],
      correctAnswer: "A",
      explanation:
        "\"Although… dismissed… merely\" signals a negative judgment that later scholars reject by showing the structure has a purpose. \"Gratuitous\" (unnecessary, without justification) fits.",
      vocabulary: [
        { word: "gratuitous", partOfSpeech: "adjective", translationRu: "неоправданный, излишний", definition: "uncalled for; lacking good reason" },
        { word: "meticulous", partOfSpeech: "adjective", translationRu: "дотошный, тщательный", definition: "showing great attention to detail" },
      ],
    },
    {
      id: "demo-ctc-1",
      section: "rw",
      domain: "Craft and Structure",
      skill: "Cross-Text Connections",
      difficulty: "hard",
      type: "mcq",
      passage:
        "Text 1\nUrban planners have long assumed that widening highways reduces congestion. By adding lanes, a city increases capacity, so traffic should flow more freely.",
      secondaryPassage:
        "Text 2\nEconomists studying \"induced demand\" have found that new lanes tend to fill within a few years, as drivers who previously avoided the route begin using it. Congestion often returns to its original level.",
      prompt: "Based on the texts, how would the economists in Text 2 most likely respond to the assumption in Text 1?",
      options: [
        "By agreeing that added capacity permanently improves traffic flow",
        "By arguing that the assumption overlooks how added capacity changes driver behavior",
        "By claiming that highways should be narrowed to increase capacity",
        "By suggesting that planners have exaggerated current congestion levels",
      ],
      correctAnswer: "B",
      explanation: "Text 2 shows new lanes attract new drivers (induced demand), which the Text 1 assumption ignores.",
    },
    {
      id: "demo-pct-1",
      section: "math",
      domain: "Problem-Solving and Data Analysis",
      skill: "Percentages",
      difficulty: "hard",
      type: "spr",
      prompt: "A price is increased by $25\\%$ and then the new price is decreased by $p\\%$, returning to the original price. What is $p$?",
      correctAnswer: "20",
      explanation: "$1.25(1 - \\frac{p}{100}) = 1 \\Rightarrow 1 - \\frac{p}{100} = 0.8 \\Rightarrow p = 20$.",
      desmosStrategy: "Graph $y = 1.25(1 - x/100)$ and $y = 1$; read the intersection.",
    },
  ],
};
