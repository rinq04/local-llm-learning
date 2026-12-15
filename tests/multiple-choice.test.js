import test from "node:test";
import assert from "node:assert/strict";
import { createMultipleChoice, formatValue } from "../src/ai/multiple-choice.js";
import { compareOutputs } from "../src/ai/output-values.js";
import { verifyQuiz, formatQuizToMarkdown } from "../src/ai/quiz-verifier.js";
import { generateMockQuiz } from "./fixtures/quiz-data.js";
import { parseQuizResponse } from "../src/ui.js";

for (const expected of [0, 6, -5, 1e30, 1.5, "", "偶数", "奇数", "日本語", true, false, null, [], [1], [1, 1], { value: 0 }, {}]) {
  test(`四択は重複なし・正解は1つ: ${JSON.stringify(expected)}`, () => {
    const data = { testCases: [{ args: [42], expected }] };
    for (const random of [() => 0, () => 0.999, Math.random]) {
      const question = createMultipleChoice(data, random);
      assert.equal(question.choices.length, 4);
      assert.equal(question.choices.filter(c => c.correct).length, 1);
      assert.deepEqual(question.choices[question.correctIndex].value, expected);
      question.choices.forEach((c, i) => {
        question.choices.slice(i + 1).forEach(other => assert.equal(compareOutputs(c.value, other.value), false));
      });
    }
  });
}

test("選択肢のPython表記は型を保ち、文字列中のnull等を変えない", () => {
  assert.equal(formatValue([true, null, "null", { ok: false }]), '[True, None, "null", {"ok": False}]');
  assert.equal(formatValue([true, null], "javascript"), "[true,null]");
  assert.equal(formatValue("<script>alert(1)</script>"), '"<script>alert(1)</script>"');
});

test("出題入力の順番が独立テストと違っても、その入力の実行結果を使う", async () => {
  const q = JSON.parse(generateMockQuiz("Python", "初心者", "for文"));
  q.testCases[0] = { args: [[20, 30]], expected: 50 };
  q.outputExample = "50";
  const result = await verifyQuiz(JSON.stringify(q), "python", { executePython: async ({ cases }) => ({
    status: "completed", results: cases.map(c => ({ ok: true, value: c.expected, pythonType: "int" }))
  }) });
  assert.equal(result.verifiedByExecution, true);
  const question = createMultipleChoice(result.data);
  assert.deepEqual(question.args, [[20, 30]]);
  assert.equal(question.choices[question.correctIndex].value, 50);
  const sections = parseQuizResponse(formatQuizToMarkdown(result.data, result, question));
  assert.match(sections.problem, /sum_numbers\(\[20, 30\]\)/);
  assert.doesNotMatch(sections.problem, /出力例|実行テストに合格|自動検証済み|正解:/);
  assert.match(sections.answer, /50/);
});

test("実行で型が確定した旧形式の期待値も、選択肢では正しい型にする", async () => {
  const q = JSON.parse(generateMockQuiz("Python", "初心者", "for文"));
  q.verificationType = "custom";
  q.testCases.forEach(c => c.expected = String(c.expected));
  const result = await verifyQuiz(JSON.stringify(q), "python", { executePython: async ({ cases }) => ({
    status: "completed", results: cases.map(c => ({ ok: true, value: Number(c.expected), pythonType: "int" }))
  }) });
  assert.equal(result.isValid, true, result.reason);
  const question = createMultipleChoice(result.data);
  assert.equal(typeof question.choices[question.correctIndex].value, "number");
});
