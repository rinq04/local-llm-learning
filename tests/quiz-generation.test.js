import test from "node:test";
import assert from "node:assert/strict";
import { generateAIQuiz, generateAIQuizUntilValid } from "../src/ai/quiz-generation.js";
import { getSavedLanguage } from "../src/storage.js";

const input = { language: "python", label: "Python", level: "初級", scope: "if文" };
function fixture(overrides = {}) {
  const calls = { create: 0, generate: 0, verify: 0, destroy: 0 };
  const api = {
    checkAvailability: async () => "available",
    createSession: async () => { calls.create++; return { __hasSystemPrompt: true }; },
    executePrompt: async () => { calls.generate++; return "AI response"; },
    verifyQuiz: async () => { calls.verify++; return { isValid: true, verifiedByExecution: true }; },
    destroySession: () => calls.destroy++, ...overrides
  };
  return { calls, api };
}

for (const language of ["python", "php", "javascript"]) {
  for (const level of ["初級", "中級"]) {
    test(`AI生成とチェックは1回: ${language}/${level}`, async () => {
      const { calls, api } = fixture();
      await generateAIQuiz({ ...input, language, level }, api);
      assert.deepEqual(calls, { create: 1, generate: 1, verify: 1, destroy: 1 });
    });
  }
}

test("検証失敗でも再生成せずセッションを解放する", async () => {
  const { calls, api } = fixture();
  api.verifyQuiz = async () => { calls.verify++; return { isValid: false, reason: "期待値が不一致" }; };
  await assert.rejects(generateAIQuiz(input, api), /期待値が不一致/);
  assert.deepEqual(calls, { create: 1, generate: 1, verify: 1, destroy: 1 });
});

test("生成失敗でも再生成せずセッションを解放する", async () => {
  const { calls, api } = fixture();
  api.executePrompt = async () => { calls.generate++; throw new Error("モデルエラー"); };
  await assert.rejects(generateAIQuiz(input, api), /モデルエラー/);
  assert.deepEqual(calls, { create: 1, generate: 1, verify: 0, destroy: 1 });
});

for (const status of ["unavailable", "downloadable"]) {
  test(`AIが${status}なら模擬問題を出さない`, async () => {
    const { calls, api } = fixture({ checkAvailability: async () => status });
    await assert.rejects(generateAIQuiz(input, api), /AI/);
    assert.deepEqual(calls, { create: 0, generate: 0, verify: 0, destroy: 0 });
  });
}

test("Pythonの実行未完了を成功として表示しない", async () => {
  const { api } = fixture({ verifyQuiz: async () => ({ isValid: true, verifiedByExecution: false }) });
  await assert.rejects(generateAIQuiz(input, api), /実行確認/);
});

test("中断後はチェックせずセッションを解放する", async () => {
  const controller = new AbortController();
  const { calls, api } = fixture();
  api.executePrompt = async () => { calls.generate++; controller.abort(); return "response"; };
  await assert.rejects(generateAIQuiz({ ...input, signal: controller.signal }, api), { name: "AbortError" });
  assert.equal(calls.verify, 0);
  assert.equal(calls.destroy, 1);
});

test("削除した言語の保存設定が残っていてもPythonで起動できる", () => {
  const original = globalThis.localStorage;
  try {
    for (const value of ["c", "cpp", "java", "ruby", "go", "", null, "python", "php", "javascript"]) {
      globalThis.localStorage = { getItem: () => value };
      assert.equal(getSavedLanguage(), ["python", "php", "javascript"].includes(value) ? value : "python");
    }
  } finally { globalThis.localStorage = original; }
});

test("3回で止めず、チェックに合格した問題を返す", async () => {
  const { calls, api } = fixture();
  const failures = [];
  api.verifyQuiz = async () => {
    calls.verify++;
    return calls.verify < 5 ? { isValid: false, reason: "期待値の不一致" } : { isValid: true, verifiedByExecution: true };
  };
  const result = await generateAIQuizUntilValid({ ...input, onRetry: attempt => failures.push(attempt) }, api);
  assert.equal(result.isValid, true);
  assert.deepEqual(failures, [1, 2, 3, 4]);
  assert.deepEqual(calls, { create: 5, generate: 5, verify: 5, destroy: 5 });
});

test("自動再生成の待機中も中止でき、次の生成を始めない", async () => {
  const controller = new AbortController();
  const { calls, api } = fixture();
  api.verifyQuiz = async () => { calls.verify++; return { isValid: false, reason: "不一致" }; };
  await assert.rejects(generateAIQuizUntilValid({ ...input, signal: controller.signal,
    onRetry: () => controller.abort() }, api), { name: "AbortError" });
  assert.deepEqual(calls, { create: 1, generate: 1, verify: 1, destroy: 1 });
});

test("環境エラーでは自動再生成を続けない", async () => {
  const { calls, api } = fixture({ verifyQuiz: async () => ({ isValid: true, verifiedByExecution: false }) });
  await assert.rejects(generateAIQuizUntilValid(input, api), /実行確認/);
  assert.equal(calls.generate, 1);
  assert.equal(calls.destroy, 1);
});

test("AI利用不可では繰り返さない", async () => {
  const { calls, api } = fixture({ checkAvailability: async () => "unavailable" });
  await assert.rejects(generateAIQuizUntilValid(input, api), /AI/);
  assert.equal(calls.create, 0);
});
