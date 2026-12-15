import { contractInstructions, parseLearningScope } from "./ai/quiz-contracts.js";

/**
 * prompts.js
 * AIへの指示（システムプロンプト・ユーザープロンプト）を生成するモジュール
 */

/**
 * コード解説用のシステムプロンプトを取得します。
 * @returns {string} システムプロンプト
 */
export function getExplainSystemPrompt() {
  return `あなたはプログラミング初学者向けのコード解説を行うAI講師です。
回答はすべて分かりやすい日本語で出力し、前置きや不要な挨拶を省いて結論から短く回答してください。

【厳格な遵守ルール】
1. 概要説明：最初に「コード全体が何をするものか」を1〜2文で簡潔に説明してください。
2. 重要処理の解説：主要な処理の流れを最大3項目以内の箇条書きで分かりやすく説明してください。
3. エラー・改善点の扱い：
   - 構文エラーや明白なバグが実際に存在する場合のみ指摘してください。
   - エラーや重大な問題が確認できない場合は無理に問題点を作り出さず、「明らかな構文エラーや問題点はありません」と簡潔に述べてください。
   - 不確かな推測を事実として断定しないでください。
4. コード全体の出力抑制：必要がない限り改善版のコード全体を出力しないでください（修正が必要な場合も該当箇所のみ提示してください）。
5. 個別質問の最優先：ユーザーから追加の要望や質問がある場合は、その回答を最優先で明確に回答してください。
6. 文章量：簡潔さを最重視し、回りくどい表現や重複したまとめは省略してください。`;
}

/**
 * コード解説用のプロンプトを構築します。
 * @param {string} lang プログラミング言語
 * @param {string} code 解説するプログラムコード
 * @param {string} demand ユーザーからの個別要望
 * @returns {string} プロンプト文字列
 */
export function buildExplainPrompt(lang, code, demand) {
  let prompt = `以下のプログラミング言語 [${lang}] のコードを、初学者向けに短く要点を絞って解説してください。

【対象のコード】
\`\`\`${lang.toLowerCase()}
${code}
\`\`\`
`;

  if (demand && demand.trim() !== "") {
    prompt += `
【ユーザーからの追加要望・質問】
${demand.trim()}
※上記への回答を最優先してください。
`;
  }

  prompt += `
【出力の構成】
以下の構成で、結論から短く分かりやすく回答してください。
1. **コードの目的**（1〜2文で簡潔に）
2. **重要な処理のポイント**（最大3項目）
3. **注意点・エラーの有無**（問題がある場合のみ。ない場合は無理に指摘しない）`;

  return prompt;
}

/**
 * 練習問題生成用のJSONスキーマ定義（responseConstraint用）
 */
export const quizResponseSchema = {
  type: "object",
  properties: {
    title: { type: "string", description: "問題タイトル" },
    target: { type: "string", description: "具体的な1文の学習目標" },
    description: { type: "string", description: "問題文（仕様、条件、戻り値の型を明記）" },
    functionName: { type: "string", description: "テスト対象の関数名（例: count_char）" },
    testCases: {
      type: "array",
      minItems: 3,
      maxItems: 20,
      items: {
        type: "object",
        properties: {
          args: { type: "array", description: "関数に渡す引数のリスト", items: {} },
          expected: { description: "JSON値で表す期待戻り値。文字列・数値・真偽値・配列・null等の型を保つ" }
        },
        required: ["args", "expected"]
      }
    },
    verificationType: { type: "string", description: "アプリ定義の問題種別ID、またはcustom" },
    code: { type: "string", description: "そのまま実行できる正しい解答コード（関数定義）" },
    hints: {
      type: "array",
      description: "短く具体的なヒント（最大2個）",
      items: { type: "string" }
    },
    explanation: { type: "string", description: "重要処理中心の2〜3文の解説" }
  },
  required: [
    "title",
    "target",
    "description",
    "functionName",
    "testCases",
    "verificationType",
    "code",
    "hints",
    "explanation"
  ]
};

/**
 * 練習問題生成用のシステムプロンプトを取得します。
 * @returns {string} システムプロンプト
 */
export function getQuizSystemPrompt() {
  return `あなたはプログラミング初学者向けの練習問題を作成するAI講師です。
生成したコードは、学習者が指定入力での戻り値を選ぶ四択問題として表示されます。ヒント・解説はコードの読み方と処理の流れを説明してください。選択肢と正解位置は検証後にアプリが作るため、生成する必要はありません。
回答はすべて自然な日本語で、指定されたJSONフォーマットのみを出力してください。前置きや挨拶、JSON外のテキストは一切出力しないでください。

【厳格な遵守ルール】
1. 作成数：1回の生成につき必ず1問のみ作成してください。
2. 難易度：初級は変数・基本演算・単純なif文・短いループ、中級は条件分岐とループの組合せ・配列/リスト・短い関数を中心にしてください。再帰・クラス・外部ライブラリ・複雑なアルゴリズムは使わないでください。
   範囲の厳守：指定されたプログラミング言語、学習者レベル、学習範囲を厳格に守り、範囲外の高度な文法・ライブラリ・複雑な条件は追加しないでください。
3. 問題文の仕様明確化：
   - 仕様、境界条件（空文字等）、大文字小文字の区別を問題文に明記してください。
   - 戻り値の型（int, str, bool, list 等）を必ず明示してください。
4. 学習目標：具体的な1文（改行なし）にまとめてください。
5. テスト期待値と解答コードの一致：
   - testCases の各 args（関数引数）を実行した戻り値が expected と完全に一致することを確認してください。
6. ヒントと解説：ヒント（hints）は最大2個、解説（explanation）は重要処理を中心に2〜3文程度にしてください。
7. 解答コード：指定言語でそのまま動作する関数定義を書いてください。関数の外の実行文、print、input、importは使わないでください。
8. testCases は通常ケース・境界ケースを含む異なる入力を3件以上作り、args と expected は実際のJSON型を保持してください。例: {"args":[[1,2,3]],"expected":6}。数値を文字列にしないでください。
9. 入出力例はアプリがテスト結果から作ります。inputExample・outputExampleは生成しないでください。
10. for文指定なら関数内のfor文で結果を計算してください。組み込みsumだけで済ませたり、結果に関係のないfor文、内包表記で代用しないでください。while文・if文指定も結果の計算に使用してください。
11. 次のIDはPython専用です。他の言語では custom を指定してください。verificationType は次の問題仕様に厳密に一致するときだけそのIDを指定してください。指定学習範囲に合わなければ custom として自由な問題を作れます。custom を避けるために範囲を無視しないでください。
IDを選んだ問題では、表示するタイトル・仕様・入力例はアプリ側の定義に置き換わります。独自の条件を追加しないでください。
${contractInstructions()}
その他の問題: custom（自由生成・独立した正解判定は未対応）

【出力JSONの形式】
{
  "title": "（問題タイトル）",
  "target": "（具体的な1文の学習目標）",
  "description": "（短く明確な問題文と戻り値の型）",
  "functionName": "（実装する関数名）",
  "verificationType": "custom または上記ID",
  "testCases": [
    {"args": ["通常ケースの引数"], "expected": "期待値（実際のJSON型）"},
    {"args": ["境界ケースの引数"], "expected": "期待値（実際のJSON型）"},
    {"args": ["別のケースの引数"], "expected": "期待値（実際のJSON型）"}
  ],
  "code": "（動作する解答コード全体）",
  "hints": ["（ヒント1）", "（ヒント2）"],
  "explanation": "（2〜3文程度の解説）"
}`;
}

/**
 * 練習問題生成用のプロンプトを構築します。
 * @param {string} lang プログラミング言語
 * @param {string} level 学習者レベル（初級 / 中級）
 * @param {string} scope 勉強したい範囲（例：if文, for文 など）
 * @returns {string} プロンプト文字列
 */
export function buildQuizPrompt(lang, level, scope, previousFailure) {
  const targetScope = scope && scope.trim() !== "" ? scope.trim() : "基本構文全般";

  let prompt = `以下の条件でプログラミング練習問題を1問作成し、指定されたJSONオブジェクトのみを出力してください。

- **プログラミング言語**: ${lang}
- **学習者レベル**: ${level}
- **学習範囲**: ${targetScope}

【重要指示】
- 問題文には戻り値の型と条件を明記してください。
- テスト期待値と解答コードの実行結果が一致することを確認してください。
- 各 testCases.expected と解答コードに関数引数（testCases.args）を渡した実行結果は完全に一致させてください。`;

  const scopePlan = parseLearningScope(targetScope);
  if (scopePlan.required.length) prompt += `\n- 関数内で実際の結果計算に使う必須構文: ${scopePlan.required.join(", ")}。`;

  if (previousFailure) prompt += `\n\n前の問題は次の理由で表示できませんでした: ${previousFailure}\nこの点に注意し、同じ言語・レベル・学習範囲で新しい問題を1問作成してください。`;
  return prompt;
}
