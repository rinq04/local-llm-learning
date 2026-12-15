import { compareOutputs } from "./output-values.js";

// 検証した先頭ケースをそのまま出題する。正解を別途AIに生成させない。
export function createMultipleChoice(data, random = Math.random) {
  const example = data.questionCase || data.testCases?.[0] || data.testCase;
  const correct = example.expected;
  const values = [correct];
  const add = value => {
    if (values.length < 4 && !values.some(other => compareOutputs(other, value))) values.push(value);
  };
  if (typeof correct === "number") {
    [correct + 1, correct - 1, 0, -correct, 1, 2, 3].filter(Number.isFinite).forEach(add);
  } else if (typeof correct === "string") {
    if (["偶数", "奇数"].includes(correct)) ["偶数", "奇数", "判定できない", ""].forEach(add);
    else ["", correct + correct, correct + "1", "1"].forEach(add);
  } else if (typeof correct === "boolean") {
    [!correct, null, 0].forEach(add);
  } else if (Array.isArray(correct)) {
    [[], correct.slice(1), [...correct].reverse(), [...correct, 0], [...correct, 1], [null]].forEach(add);
  } else if (correct && typeof correct === "object") {
    [{}, { ...correct, value: 0 }, { ...correct, value: 1 }, { value: null }].forEach(add);
  }
  [null, 0, 1, "", false, [], {}].forEach(add);
  const choices = values.map(value => ({ value, correct: compareOutputs(value, correct) }));
  for (let i = choices.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }
  return { args: example.args, choices, correctIndex: choices.findIndex(choice => choice.correct) };
}

// Python学習時は true / null ではなく True / None を表示する。
export function formatValue(value, language = "python") {
  if (language !== "python") return JSON.stringify(value);
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (Array.isArray(value)) return `[${value.map(item => formatValue(item, language)).join(", ")}]`;
  if (typeof value === "object") return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${formatValue(item, language)}`).join(", ")}}`;
  return JSON.stringify(value);
}

export function codeBlock(text) {
  const runs = String(text).match(/`+/g) || [];
  const fence = "`".repeat(Math.max(3, ...runs.map(run => run.length + 1)));
  return `${fence}\n${text}\n${fence}`;
}
