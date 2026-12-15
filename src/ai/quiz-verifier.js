import { QUIZ_CONTRACTS, buildIndependentCases, parseLearningScope } from "./quiz-contracts.js";
import { runPythonSuite } from "./python-executor.js";
import { compareOutputs } from "./output-values.js";
import { createMultipleChoice, formatValue, codeBlock } from "./multiple-choice.js";
export { compareOutputs } from "./output-values.js";

export function extractQuizJSON(rawText) {
  if (typeof rawText !== "string") return null;
  let text = rawText.trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) text = fenced[1];
  try { return JSON.parse(text); } catch { return null; }
}

function isJSONValue(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJSONValue);
  return value && typeof value === "object" && Object.values(value).every(isJSONValue);
}

export function validateQuizSchema(data) {
  if (!data || Array.isArray(data) || typeof data !== "object") return { isValid: false, error: "JSONオブジェクトが必要です。" };
  for (const key of ["title", "target", "description", "functionName", "code", "explanation"]) {
    if (typeof data[key] !== "string" || !data[key].trim()) return { isValid: false, error: `${key} は空でない文字列にしてください。` };
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(data.functionName) || data.functionName.startsWith("__")) {
    return { isValid: false, error: "実行対象の関数名が不正です。" };
  }
  if (data.target.includes("\n") || data.target.length > 150 || data.explanation.length > 400 || data.code.length > 16000) {
    return { isValid: false, error: "学習目標・解説・コードが長すぎるか、学習目標に改行があります。" };
  }
  if (!Array.isArray(data.hints) || data.hints.length < 1 || data.hints.length > 2 || data.hints.some(h => typeof h !== "string" || !h.trim())) {
    return { isValid: false, error: "hints は空でない文字列1〜2個の配列にしてください。" };
  }
  const cases = getAICases(data);
  if (!cases.length || cases.length > 20 || cases.some(c => !c || !Array.isArray(c.args) || !isJSONValue(c.args) || !Object.hasOwn(c, "expected") || !isJSONValue(c.expected))) {
    return { isValid: false, error: "testCases（または互換用testCase）にJSON型の args 配列と expected が必要です。最大20件です。" };
  }
  if (data.verificationType !== undefined && typeof data.verificationType !== "string") return { isValid: false, error: "verificationType は文字列にしてください。" };
  return { isValid: true };
}

function getAICases(data) {
  if (data.testCases !== undefined) return Array.isArray(data.testCases) ? data.testCases : [];
  return data.testCase ? [data.testCase] : [];
}

// 旧形式の数値期待値 "3" も読むが、実行結果の型比較は緩めない。
function normalizeClaim(value, expected) {
  if (typeof value !== "string" || typeof expected === "string") return value;
  try { return JSON.parse(value); } catch { return value; }
}
function pythonTypeMatches(result, expected) {
  const type = expected === null ? "NoneType" : Array.isArray(expected) ? "list" :
    ({ string: "str", boolean: "bool", number: Number.isInteger(expected) ? "int" : "float", object: "dict" })[typeof expected];
  return result.pythonType === type;
}

/** isValid は「表示可能」。正解確認の意味ではない。独立判定は verifiedByOracle で判断する。 */
export async function verifyQuiz(rawText, lang, { scope = "", signal, executePython = runPythonSuite } = {}) {
  const data = extractQuizJSON(rawText);
  const schema = validateQuizSchema(data);
  const fail = reason => ({ isValid: false, verifiedByExecution: false, verifiedByOracle: false, reason, data });
  if (!schema.isValid) return fail(schema.error);
  const scopePlan = parseLearningScope(scope);
  const notes = [];
  const requestedType = data.verificationType || "custom";
  const contract = lang.toLowerCase() === "python" && Object.hasOwn(QUIZ_CONTRACTS, requestedType) ? QUIZ_CONTRACTS[requestedType] : null;
  const aiCases = getAICases(data);
  let cases = aiCases;
  if (contract) {
    for (const c of aiCases) {
      if (!contract.accepts(c.args)) return fail("入力引数がアプリ定義の問題仕様に一致しません。" );
      const expected = contract.oracle(c.args);
      if (!compareOutputs(normalizeClaim(c.expected, expected), expected)) {
        return fail(`独立判定とAI期待値が不一致: args=${JSON.stringify(c.args)}, 正解=${JSON.stringify(expected)}, AI期待値=${JSON.stringify(c.expected)}`);
      }
    }
    cases = buildIndependentCases(contract, aiCases[0]);
    // AIが追加したケースも検証し、期待値は全件アプリ側で再計算。
    for (const c of aiCases.slice(1)) {
      if (!cases.some(t => compareOutputs(t.args, c.args))) cases.push({ args: c.args, expected: contract.oracle(c.args) });
    }
    // IDを問題文の意味推定として信用しない。表示する仕様自体を信頼できる定義に置き換える。
    data.title = contract.title;
    data.description = `${contract.description}\n\n関数名: \`${data.functionName}\`。${scope ? `指定学習範囲: ${scope}。` : ""}`;
    notes.push("問題タイトル・仕様・入力例はアプリ定義に統一しています。AIのヒント・解説の文章は正しさを検証していません。" );
  } else {
    notes.push("自由形式の問題です。問題文の意味に対応する独立した正解判定がなく、AIの期待値と解答が両方間違っている可能性を排除できません。" );
    if (requestedType !== "custom") notes.push(`問題種別 ${requestedType} は独立判定の対象外です。`);
  }
  // 入力例の自然言語解釈はせず、実際に渡す引数を必ず表示する。
  data.inputExample = `引数の配列 (JSON): ${JSON.stringify(aiCases[0].args)}`;
  const uniqueInputs = new Set(cases.map(c => JSON.stringify(c.args))).size;
  if (uniqueInputs < 3) notes.push(`異なるテスト入力が${uniqueInputs}件だけです。複数ケースでの確認は不十分です。`);
  data.questionCase = { args: aiCases[0].args, expected: contract ? contract.oracle(aiCases[0].args) : aiCases[0].expected };
  const base = { isValid: true, data, notes, verifiedByOracle: false, verifiedByExecution: false,
    testCount: 0, plannedTestCount: cases.length, scope: { ...scopePlan, checked: [] } };
  if (lang.toLowerCase() !== "python") {
    notes.push(`${lang} の実行・構文学習範囲チェックは未対応です。必須項目の形式だけを確認しました。`);
    base.scope.status = scope ? "unverified" : "not-requested";
    return base;
  }
  const execution = await executePython({ code: data.code, functionName: data.functionName, cases, required: scopePlan.required }, { signal });
  if (signal?.aborted || execution.status === "aborted") return fail("検証を中断しました。" );
  if (execution.status === "failed") return fail(execution.reason);
  if (execution.status !== "completed") {
    notes.push(execution.reason || "Python実行環境を利用できません。" );
    base.scope.status = scope ? "unverified" : "not-requested";
    return base;
  }
  if (!Array.isArray(execution.results) || execution.results.length !== cases.length) return fail("実行結果の件数が不正です。" );
  for (let i = 0; i < cases.length; i++) {
    const actual = execution.results[i];
    const expected = contract ? cases[i].expected : normalizeClaim(cases[i].expected, actual.value);
    if (!actual.ok) return fail(`テスト${i + 1}: 実行エラー ${actual.error}`);
    if (!compareOutputs(actual.value, expected) || !pythonTypeMatches(actual, expected)) {
      return fail(`テスト${i + 1}: args=${JSON.stringify(cases[i].args)}, 期待値=${JSON.stringify(expected)}, 実行結果=${JSON.stringify(actual.value)} (${actual.pythonType})`);
    }
  }
  const exampleIndex = cases.findIndex(c => compareOutputs(c.args, aiCases[0].args));
  data.questionCase.expected = execution.results[exampleIndex].value;
  data.outputExample = JSON.stringify(data.questionCase.expected);
  base.verifiedByExecution = true;
  base.verifiedByOracle = Boolean(contract) && uniqueInputs >= 3;
  base.testCount = cases.length;
  base.scope.checked = execution.scopeChecked || [];
  if (scopePlan.status === "pending") base.scope.status = "checked";
  if (!contract) notes.push("テスト合格はAI期待値との一致を示すだけで、問題の正解を保証しません。" );
  return base;
}

export function verificationSummary(info) {
  if (info.verifiedByOracle && info.verifiedByExecution) return `独立した正解判定による${info.testCount}件の実行テストに合格しました。テスト範囲内での確認です。`;
  if (info.verifiedByExecution) return `正確性は未検証です。AI期待値との一致を${info.testCount}件確認しました。`;
  return "正確性は未検証です。解答コードの実行確認を完了できていません。";
}

export function formatQuizToMarkdown(data, info = {}, question = createMultipleChoice(data), language = "python") {
  // 詳細な検証結果は内部に保持し、問題画面には成功バッジや長文を出さない。
  const notice = info.verifiedByExecution ? "" : "この問題の正確性は未検証です。\n\n";
  const hint = data.hints.map((h, i) => `${i + 1}. ${h}`).join("\n");
  const correct = question.choices[question.correctIndex];
  const call = `${data.functionName}(${question.args.map(value => formatValue(value, language)).join(", ")})`;
  const notation = language === "python" ? "Pythonの値" : "JSON表記の値";
  return `[PROBLEM]\n${notice}### コードの実行結果（四択）\n\n次の関数を、下の引数で呼び出したときの戻り値をA〜Dから1つ選んでください。選択肢は${notation}で表示しています。\n\n${codeBlock(data.code)}\n\n**関数の呼び出し:**\n${codeBlock(call)}\n\n[HINT]\n${hint}\n\n[ANSWER]\n**正解: ${"ABCD"[question.correctIndex]}**\n\n${codeBlock(formatValue(correct.value, language))}\n\n**解説:**\n${data.explanation}`;
}
