/** AIの期待値・解答コードを参照しない、アプリ管理の問題仕様と正解判定。 */
const integerList = a => a.length === 1 && Array.isArray(a[0]) &&
  a[0].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 1000000) && a[0].length <= 100;

export const QUIZ_CONTRACTS = {
  count_char_v1: {
    title: "指定した1文字の出現回数",
    description: "文字列 text と、Unicodeの1文字 char を順に受け取り、text 内の char の個数を整数で返す関数を作成してください。大文字小文字を区別します。空の text は 0 を返します。char は必ず1文字です。",
    accepts: a => a.length === 2 && typeof a[0] === "string" && typeof a[1] === "string" && [...a[1]].length === 1,
    oracle: ([text, char]) => [...text].reduce((n, c) => n + (c === char ? 1 : 0), 0),
    inputs: [["banana", "a"], ["", "a"], ["bbb", "a"], ["a", "a"], ["aaaa", "a"], ["AaA", "a"], ["あいうあ", "あ"], ["🍎x🍎", "🍎"]]
  },
  parity_v1: {
    title: "偶数と奇数の判定",
    description: "整数 num を受け取り、偶数なら文字列「偶数」、奇数なら文字列「奇数」を返す関数を作成してください。0 と負の整数も対象です。",
    accepts: a => a.length === 1 && Number.isSafeInteger(a[0]),
    oracle: ([n]) => n % 2 === 0 ? "偶数" : "奇数",
    inputs: [[4], [3], [0], [1], [-1], [-2], [101], [-100]]
  },
  sum_list_v1: {
    title: "整数リストの合計",
    description: "整数のリスト numbers を受け取り、全要素の合計を整数で返す関数を作成してください。空リストの合計は 0 です。負数・0・重複する要素も含みます。各要素の絶対値は100万以下、要素数は100以下です。",
    accepts: integerList,
    oracle: ([numbers]) => numbers.reduce((total, n) => total + n, 0),
    inputs: [[[1, 2, 3]], [[]], [[0]], [[7]], [[-3, -2]], [[-2, 0, 2]], [[4, 4, 4]], [[1000000, -1]]]
  },
  max_list_v1: {
    title: "整数リストの最大値",
    description: "整数のリスト numbers を受け取り、最大値を整数で返す関数を作成してください。空リストの場合は None を返します。負数・0・重複する要素も含みます。各要素の絶対値は100万以下、要素数は100以下です。",
    accepts: integerList,
    oracle: ([numbers]) => numbers.length ? numbers.reduce((best, n) => n > best ? n : best) : null,
    inputs: [[[12, 45, 2, 99, 18]], [[]], [[-9, -2, -7]], [[0]], [[7]], [[3, 3]], [[9, 2, 1]], [[1, 2, 9]]]
  }
};

export function contractInstructions() {
  return Object.entries(QUIZ_CONTRACTS).map(([id, c]) => `${id}: ${c.description}`).join("\n");
}

export function buildIndependentCases(contract, example) {
  const inputs = [...contract.inputs, example.args];
  const seen = new Set();
  return inputs.filter(args => {
    const key = JSON.stringify(args);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(args => ({ args, expected: contract.oracle(args) }));
}

/** 自由記述の意味理解は行わない。解釈できない部分を必ず残す。 */
export function parseLearningScope(scope = "") {
  const text = scope.trim().toLowerCase();
  if (!text) return { required: [], unchecked: [], status: "not-requested" };
  // 禁止・否定・選択・回数指定は、単純な必須構文指定と区別する。
  if (/使わ|なし|禁止|以外|不要|ではなく|または|あるいは|\bor\b|\d/.test(text)) {
    return { required: [], unchecked: [scope], status: "unverified" };
  }
  const required = [];
  let rest = text;
  for (const [name, pattern] of [
    ["for", /\bfor\b(?:\s*(?:ループ|文))?/g],
    ["while", /\bwhile\b(?:\s*(?:ループ|文))?/g],
    ["if", /\bif\b(?:\s*文)?|条件分岐/g],
    ["function", /関数|\bfunction\b/g]
  ]) {
    if (pattern.test(rest)) {
      required.push(name);
      rest = rest.replace(pattern, " ");
    }
  }
  rest = rest.replace(/を使(?:う|った|って)|を用い(?:る|た|て)|の練習|について|と|、|，|,|・|\/|\s/g, "");
  const unchecked = rest ? [rest] : [];
  return { required, unchecked, status: unchecked.length ? (required.length ? "partial" : "unverified") : "pending" };
}
