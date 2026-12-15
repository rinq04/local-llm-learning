import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import vm from "node:vm";
import { verifyQuiz, formatQuizToMarkdown, compareOutputs, verificationSummary } from "../src/ai/quiz-verifier.js";
import { generateMockQuiz } from "./fixtures/quiz-data.js";
import { parseLearningScope, QUIZ_CONTRACTS } from "../src/ai/quiz-contracts.js";
import { PYTHON_RUNNER } from "../src/ai/python-runner-source.js";
import { PYTHON_WORKER_SOURCE, runPythonSuite } from "../src/ai/python-executor.js";
import { getQuizSystemPrompt, buildQuizPrompt, quizResponseSchema } from "../src/prompts.js";

// Pyodideが使うものと同じPythonソースを、本物のCPythonで実行する回帰テスト。
// 候補コードを試すのはこのファイル内の固定フィクスチャのみ。
const python = process.env.TEST_PYTHON || "python3";
function nativePython(payload) {
  const run = spawnSync(python, ["-c", PYTHON_RUNNER + '\nprint(json.dumps(run_suite(json.loads(sys.stdin.read())), ensure_ascii=False, allow_nan=False))'], {
    input: JSON.stringify(payload), encoding: "utf8", timeout: 2000
  });
  if (run.error) return { status: "failed", reason: run.error.message };
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}
const quiz = scope => JSON.parse(generateMockQuiz("Python", "初心者", scope || "for文"));
const verify = (q, scope = "for文", options = {}) => verifyQuiz(JSON.stringify(q), "python", { scope, executePython: nativePython, ...options });

for (const scope of ["for文", "while文", "for文, if文", "for文, while文, if文", "文字列", "if文"]) {
  test(`独立判定・境界ケースと実構文: ${scope}`, async () => {
    const result = await verify(quiz(scope), scope);
    assert.equal(result.isValid, true, result.reason);
    assert.equal(result.verifiedByOracle, true);
    assert.ok(result.testCount >= 8);
    assert.equal(result.scope.status, scope === "文字列" ? "unverified" : "checked");
    assert.match(verificationSummary(result), /テスト範囲内/);
    assert.doesNotMatch(formatQuizToMarkdown(result.data, result), /自動検証済み|実行テストに合格|解答コードの実行確認/);
  });
}

test("AI期待値と解答が両方同じ間違いでも不合格", async () => {
  const q = quiz();
  q.testCases.forEach(c => c.expected = 999);
  q.outputExample = "999";
  q.code = "def sum_numbers(numbers):\n    return 999";
  const result = await verify(q);
  assert.equal(result.isValid, false);
  assert.match(result.reason, /独立判定とAI期待値/);
});

test("入力例だけに正しいコードは境界ケースで不合格", async () => {
  const q = quiz();
  q.testCases = [q.testCases[0]];
  q.code = "def sum_numbers(numbers):\n    total = 0\n    for n in numbers:\n        total += abs(n)\n    return total";
  const result = await verify(q);
  assert.equal(result.isValid, false);
  assert.match(result.reason, /期待値=-5/);
});

test("max: 負数・空リスト・重複を検査", async () => {
  const q = quiz();
  const c = QUIZ_CONTRACTS.max_list_v1;
  Object.assign(q, { verificationType: "max_list_v1", code: "def sum_numbers(numbers):\n    return max(numbers) if numbers else None",
    testCases: [{ args: [[2, 9]], expected: 9 }], outputExample: "9" });
  const ok = await verify(q, "");
  assert.equal(ok.verifiedByOracle, true, ok.reason);
  assert.ok(ok.testCount >= c.inputs.length);
  q.code = "def sum_numbers(numbers):\n    result = 0\n    for n in numbers:\n        if n > result:\n            result = n\n    return result";
  assert.equal((await verify(q)).isValid, false);
});

for (const [name, code] of [
  ["forがコメントだけ", "def sum_numbers(numbers):\n    # for n in numbers\n    return sum(numbers)"],
  ["forが文字列だけ", 'def sum_numbers(numbers):\n    text = "for n in numbers:"\n    return sum(numbers)'],
  ["内包表記", "def sum_numbers(numbers):\n    return sum([n for n in numbers])"],
  ["別関数のfor", "def helper(numbers):\n    for n in numbers:\n        pass\ndef sum_numbers(numbers):\n    return sum(numbers)"],
  ["未実行のfor", "def sum_numbers(numbers):\n    if False:\n        for n in numbers:\n            pass\n    return sum(numbers)"],
  ["結果に関係ないfor", "def sum_numbers(numbers):\n    for n in numbers:\n        pass\n    return sum(numbers)"],
  ["入れ子の未呼出し関数", "def sum_numbers(numbers):\n    def unused():\n        for n in numbers:\n            pass\n    return sum(numbers)"]
]) {
  test(`学習範囲違反を検出: ${name}`, async () => {
    const q = quiz(); q.code = code;
    const result = await verify(q);
    assert.equal(result.isValid, false);
    assert.match(result.reason, /for/);
  });
}

test("構文エラーを検出", async () => {
  const q = quiz(); q.code = "def sum_numbers(numbers)\n    return 0";
  assert.match((await verify(q)).reason, /SyntaxError/);
});

test("boolをintとして合格させない", async () => {
  const q = quiz("文字列");
  q.testCases = [{ args: ["a", "a"], expected: 1 }]; q.outputExample = "1";
  q.code = "def count_char(text, char):\n    return True";
  const result = await verify(q, "");
  assert.equal(result.isValid, false);
  assert.match(result.reason, /bool/);
});

test("自由形式は複数ケースを実行しても正確性未検証", async () => {
  const q = quiz(); q.verificationType = "custom";
  const result = await verify(q);
  assert.equal(result.verifiedByExecution, true);
  assert.equal(result.verifiedByOracle, false);
  assert.equal(result.testCount, 3);
  const markdown = formatQuizToMarkdown(result.data, result);
  assert.match(verificationSummary(result), /正確性は未検証/);
  assert.doesNotMatch(markdown, /自動検証済み|静的検証済み|✅/);
});

test("自由形式の追加ケースの不一致も検出", async () => {
  const q = quiz(); q.verificationType = "custom"; q.testCases[2].expected = 11;
  assert.equal((await verify(q)).isValid, false);
});

test("旧testCase1件の自由問題は確認不足と明記", async () => {
  const q = quiz(); delete q.verificationType; q.testCase = q.testCases[0]; delete q.testCases;
  const result = await verify(q);
  assert.equal(result.isValid, true);
  assert.equal(result.verifiedByOracle, false);
  assert.match(result.notes.join(""), /1件だけ/);
});

test("未知の問題種別は自由形式扱い", async () => {
  const q = quiz(); q.verificationType = "toString";
  const result = await verify(q);
  assert.equal(result.verifiedByOracle, false);
  assert.match(result.notes.join(""), /対象外/);
});

test("独立判定IDを付けてもAI問題文を信用しない", async () => {
  const q = quiz(); q.description = "全要素の積を返してください"; q.title = "掛け算";
  const result = await verify(q);
  assert.equal(result.verifiedByOracle, true);
  assert.match(result.data.description, /合計/);
  assert.doesNotMatch(result.data.description, /積/);
  assert.match(result.notes.join(""), /アプリ定義/);
});

test("未使用のAI出力例が違っても実行結果から正解を構成する", async () => {
  const q = quiz(); q.outputExample = "7";
  const result = await verify(q);
  assert.equal(result.isValid, true, result.reason);
  assert.equal(result.data.questionCase.expected, 6);
  assert.equal(result.data.outputExample, "6");
});

test("契約に合わない型の引数を検出", async () => {
  const q = quiz(); q.testCases[0].args = [["1", "2"]];
  assert.equal((await verify(q)).isValid, false);
});

test("契約にない第4ケースも実行", async () => {
  const q = quiz(); q.testCases.push({ args: [[20, -20, 1]], expected: 1 });
  q.code = "def sum_numbers(numbers):\n    total = 0\n    for n in numbers:\n        total += n\n    if numbers == [20, -20, 1]:\n        return 99\n    return total";
  assert.equal((await verify(q)).isValid, false);
});

for (const status of ["unavailable", "unsupported"]) {
  test(`${status}は成功・検証済みと表示しない`, async () => {
    const result = await verify(quiz(), "for文", { executePython: async () => ({ status, reason: "実行できません" }) });
    assert.equal(result.isValid, true);
    assert.equal(result.verifiedByOracle, false);
    assert.equal(result.verifiedByExecution, false);
    assert.equal(result.scope.status, "unverified");
    assert.match(formatQuizToMarkdown(result.data, result), /正確性は未検証/);
  });
}

test("他言語は実行・学習範囲未確認", async () => {
  const result = await verifyQuiz(JSON.stringify(quiz()), "java", { scope: "for文", executePython: () => assert.fail("実行しない") });
  assert.equal(result.verifiedByOracle, false);
  assert.equal(result.scope.status, "unverified");
  assert.match(result.notes.join(""), /未対応/);
});

test("未対応の学習範囲や否定を検証済みにしない", () => {
  assert.equal(parseLearningScope("for文とクラス").status, "partial");
  assert.equal(parseLearningScope("forを使わない").status, "unverified");
  assert.deepEqual(parseLearningScope("if文、forループ").required.sort(), ["for", "if"]);
  assert.equal(parseLearningScope("").status, "not-requested");
});

test("出力比較は型・空白を区別し辞書のキー順だけ無視", () => {
  assert.equal(compareOutputs(" 3", "3"), false);
  assert.equal(compareOutputs(3, "3"), false);
  assert.equal(compareOutputs(true, 1), false);
  assert.equal(compareOutputs({ a: 1, b: 2 }, { b: 2, a: 1 }), true);
  assert.equal(compareOutputs([1, 2], [2, 1]), false);
});

test("入力JSONとスキーマの破損を検出", async () => {
  assert.equal((await verifyQuiz("not-json", "python")).isValid, false);
  for (const patch of [{ testCases: [] }, { testCases: [{ args: [], expected: undefined }] }, { functionName: "f();attack()" }, { testCases: "oops" }]) {
    assert.equal((await verify({ ...quiz(), ...patch })).isValid, false);
  }
});

test("importはPython実行対象外、正確性未検証", async () => {
  const q = quiz(); q.code = "import math\n" + q.code;
  const result = await verify(q);
  assert.equal(result.isValid, true);
  assert.equal(result.verifiedByOracle, false);
  assert.match(result.notes.join(""), /対応しない構文/);
});

test("プロンプトは独立判定ID・複数ケース・必須構文・初中級の制約を含む", () => {
  const system = getQuizSystemPrompt();
  assert.match(system, /sum_list_v1/);
  assert.match(system, /custom/);
  assert.match(system, /3件以上/);
  assert.match(buildQuizPrompt("Python", "初級", "for文"), /for/);
  assert.match(system, /初級.*中級/);
  assert.doesNotMatch(buildQuizPrompt("Python", "中級", "if文"), /試行|前回/);
  assert.equal(quizResponseSchema.properties.testCases.minItems, 3);
});

test("実際のWorkerソースの初期化・JSON受け渡し・Python実行", async () => {
  const messages = [];
  let payloadJSON;
  const context = vm.createContext({
    self: { postMessage: message => messages.push(message) },
    importScripts: url => assert.match(url, /v0.26.4/),
    loadPyodide: async () => ({
      globals: { set: (key, value) => { assert.equal(key, "payload_json"); payloadJSON = value; } },
      runPythonAsync: async source => {
        const run = spawnSync(python, ["-c", 'payload_json = ' + JSON.stringify(payloadJSON) + '\n' + source.replace(/\njson.dumps\(/, '\nprint(json.dumps(') + ')'], { encoding: "utf8", timeout: 2000 });
        assert.equal(run.status, 0, run.stderr);
        return run.stdout;
      }
    })
  });
  vm.runInContext(PYTHON_WORKER_SOURCE, context);
  const q = quiz();
  await context.self.onmessage({ data: { code: q.code, functionName: q.functionName, cases: q.testCases, required: ["for"] } });
  assert.equal(messages[0].type, "ready");
  assert.equal(messages[1].status, "completed", messages[1].reason);
  assert.equal(messages[1].results[0].value, 6);
});

// 実行不可・タイムアウトを合格にしない。Blob URLの回収と中断も検査する。
for (const scenario of ["unavailable", "startup-timeout", "execution-timeout", "success", "abort", "error"]) {
  test(`Workerライフサイクル: ${scenario}`, async () => {
    const OldWorker = globalThis.Worker;
    const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
    let terminated = 0, revoked = 0;
    const controller = new AbortController();
    URL.createObjectURL = () => "blob:test";
    URL.revokeObjectURL = () => revoked++;
    globalThis.Worker = class {
      terminate() { terminated++; }
      postMessage() {
        if (scenario === "unavailable") queueMicrotask(() => this.onmessage({ data: { type: "unavailable", reason: "offline" } }));
        if (scenario === "error") queueMicrotask(() => this.onerror());
        if (["success", "execution-timeout"].includes(scenario)) queueMicrotask(() => {
          this.onmessage({ data: { type: "ready" } });
          if (scenario === "success") this.onmessage({ data: { type: "result", status: "completed", results: [] } });
        });
        if (scenario === "abort") queueMicrotask(() => controller.abort());
      }
    };
    try {
      const result = await runPythonSuite({}, { signal: controller.signal, startupTimeoutMs: 15, executionTimeoutMs: 15 });
      const expected = ({ unavailable: "unavailable", "startup-timeout": "unavailable", "execution-timeout": "failed", success: "completed", abort: "aborted", error: "unavailable" })[scenario];
      assert.equal(result.status, expected);
      assert.equal(terminated, 1); assert.equal(revoked, 1);
    } finally {
      globalThis.Worker = OldWorker; URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke;
    }
  });
}

test("無限ループを終了できる", () => {
  const result = nativePython({ code: "def f(n):\n    while True:\n        pass", functionName: "f", cases: [{ args: [1], expected: 1 }], required: [] });
  assert.equal(result.status, "failed");
  assert.match(result.reason, /ETIMEDOUT/);
});

test("自由形式でも余分な出力例は無視し、実行結果を使う", async () => {
  const q = quiz(); q.verificationType = "custom"; q.outputExample = "100";
  const result = await verify(q);
  assert.equal(result.isValid, true, result.reason);
  assert.equal(result.data.questionCase.expected, 6);
});

test("AIが入出力例を省略してもテストと実行結果から構成できる", async () => {
  const q = quiz(); delete q.inputExample; delete q.outputExample;
  const result = await verify(q);
  assert.equal(result.verifiedByExecution, true, result.reason);
  assert.equal(result.data.questionCase.expected, 6);
});

test("JSONのbool・null・辞書をPythonに型を保って渡す", async () => {
  const q = quiz();
  Object.assign(q, {
    verificationType: "custom", functionName: "identity",
    code: "def identity(value):\n    return value",
    testCases: [{ args: [true], expected: true }, { args: [null], expected: null }, { args: [{ a: 1, b: 2 }], expected: { b: 2, a: 1 } }],
    outputExample: "true"
  });
  const result = await verify(q, "関数");
  assert.equal(result.isValid, true, result.reason);
  assert.equal(result.verifiedByExecution, true);
  assert.equal(result.verifiedByOracle, false);
});

test("JavaScriptモックも3ケース用意し正確性未検証と表示", async () => {
  const raw = generateMockQuiz("JavaScript", "初心者", "for文");
  assert.equal(JSON.parse(raw).testCases.length, 3);
  const result = await verifyQuiz(raw, "javascript", { scope: "for文" });
  assert.equal(result.isValid, true, result.reason);
  assert.equal(result.verifiedByExecution, false);
  assert.match(formatQuizToMarkdown(result.data, result), /正確性は未検証/);
});

test("モック非対応言語にJavaScriptコードを代用しない", () => {
  assert.throws(() => generateMockQuiz("Java", "初心者", "for文"), /モック問題生成は未対応/);
});
