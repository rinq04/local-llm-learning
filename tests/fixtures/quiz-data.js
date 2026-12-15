// 自動テスト専用の固定入力。本番の問題生成には使用しない。
import { QUIZ_CONTRACTS, parseLearningScope } from "../../src/ai/quiz-contracts.js";

export function generateMockQuiz(lang, level, scope) {
  if (lang.toLowerCase() === "python") return JSON.stringify(generatePythonMock(scope), null, 2);
  if (lang.toLowerCase() !== "javascript") {
    throw new Error(`${lang} のモック問題生成は未対応です。PythonかJavaScriptを選ぶか、Chrome Prompt APIを使用してください。`);
  }
  // JavaScriptは自由形式の模擬問題。実行環境・独立判定は未対応と表示する。
  const testCases = [
    { args: [[12, 45, 2, 99, 18]], expected: 99 },
    { args: [[]], expected: null },
    { args: [[-9, -2, -7]], expected: -2 }
  ];
  return JSON.stringify({
    title: `JavaScript ${level}向け：配列の最大値探索`,
    target: "配列を走査して最大値を求める基本アルゴリズムを理解すること。",
    description: "整数の配列 numbers を受け取り、その中の最大値を返す関数 findMax(numbers) を作成してください。空配列の場合は null を返してください。",
    functionName: "findMax",
    verificationType: "custom",
    testCases,
    inputExample: JSON.stringify(testCases[0].args),
    outputExample: "99",
    code: `function findMax(numbers) {
    if (numbers.length === 0) return null;
    let maxVal = numbers[0];
    for (let i = 1; i < numbers.length; i++) {
        if (numbers[i] > maxVal) maxVal = numbers[i];
    }
    return maxVal;
}`,
    hints: ["先頭要素を仮の最大値とし、各要素と比較しましょう。"],
    explanation: "各要素を現在の最大値と比較し、より大きければ更新します。"
  }, null, 2);
}

function generatePythonMock(scope = "") {
  const { required } = parseLearningScope(scope);
  const loop = required.includes("for") || required.includes("while");
  let verificationType = loop ? "sum_list_v1" : /文字|count|検索/i.test(scope) ? "count_char_v1" : "parity_v1";
  let functionName, code, explanation;
  if (verificationType === "sum_list_v1") {
    functionName = "sum_numbers";
    const lines = ["def sum_numbers(numbers):", "    total = 0"];
    if (required.includes("for") && required.includes("while")) {
      lines.push("    copied = []", "    for number in numbers:", "        copied.append(number)", "    numbers = copied");
    }
    const whileLoop = required.includes("while");
    if (whileLoop) lines.push("    i = 0", "    while i < len(numbers):", "        number = numbers[i]", "        i += 1");
    else lines.push("    for number in numbers:");
    if (required.includes("if")) lines.push("        if number >= 0:", "            total += number", "        else:", "            total -= abs(number)");
    else lines.push("        total += number");
    lines.push("    return total");
    code = lines.join("\n");
    explanation = "ループで各要素を処理して合計に加算します。空のリストでは初期値の0を返します。";
  } else if (verificationType === "count_char_v1") {
    functionName = "count_char";
    code = "def count_char(text, char):\n    count = 0\n    for c in text:\n        if c == char:\n            count += 1\n    return count";
    explanation = "各文字を比較し、一致した場合だけ個数を増やします。";
  } else {
    functionName = "check_even_odd";
    code = 'def check_even_odd(num):\n    if num % 2 == 0:\n        return "偶数"\n    return "奇数"';
    explanation = "2で割った余りを条件分岐で調べ、偶数または奇数を返します。";
  }
  const contract = QUIZ_CONTRACTS[verificationType];
  const testCases = contract.inputs.slice(0, 3).map(args => ({ args, expected: contract.oracle(args) }));
  return { title: contract.title, target: "指定した構文で入力を処理する関数を実装すること。", description: contract.description,
    functionName, code, verificationType, testCases, inputExample: JSON.stringify(testCases[0].args),
    outputExample: JSON.stringify(testCases[0].expected), hints: ["各入力と境界条件で処理を追ってみましょう。"], explanation };
}
