
/**
 * mock-ai-service.js
 * Chrome Prompt APIが使えない環境向けの、疑似AIストリーミングエンジン
 */

/**
 * 渡されたテキストをタイピング風に少しずつ返すストリーミングのシミュレータ
 * @param {string} text 生成する全文
 * @param {Function} onChunk 逐次コールバック
 * @param {Function} onComplete 完了コールバック
 * @param {AbortSignal} [signal] 中断シグナル
 */
function simulateStreaming(text, onChunk, onComplete, signal) {
  let currentIndex = 0;
  const chunkSize = 8; // 1回につき8文字進む
  const intervalTime = 30; // 30ms間隔

  const intervalId = setInterval(() => {
    if (signal && signal.aborted) {
      clearInterval(intervalId);
      return;
    }

    currentIndex += chunkSize;
    if (currentIndex >= text.length) {
      currentIndex = text.length;
      clearInterval(intervalId);
      if (onChunk) onChunk(text);
      if (onComplete) onComplete(text);
    } else {
      if (onChunk) onChunk(text.substring(0, currentIndex));
    }
  }, intervalTime);
}

/**
 * コード解説用のモック解説文を生成します
 */
function generateMockExplanation(lang, code, demand) {
  const cleanCode = code ? code.trim() : "";
  const firstLine = cleanCode.split("\n")[0] || "コード";

  let response = `### 1. コードの目的
提供された **${lang}** のコード（\`${firstLine}\` など）は、指定されたデータや入力値を処理するためのプログラムです。
`;

  if (demand && demand.trim() !== "") {
    response += `
### 2. ご要望への回答
「${demand.trim()}」について：初学者向けに要点を整理して解説します。
`;
  }

  response += `
### ${demand ? "3" : "2"}. 重要な処理のポイント
1. **入力・初期化**: 変数や対象データを準備しています。
2. **処理の制御**: 条件分岐やループにより必要なロジックを実行しています。
3. **結果の反映**: 得られた計算結果の返却または出力を行っています。

### ${demand ? "4" : "3"}. 注意点・エラーの有無
- **構文・動作**: 明らかな構文エラーや致命的なバグは見当たりません。
- **留意点**: 入力データが空または予期せぬ型の場合の境界値の扱いに注意してください。
`;

  return response.trim();
}

/**
 * モックAIのストリーミングを実行します
 * @param {string} mode "explain"
 * @param {Object} params パラメータ（言語、コード、レベル、要望等）
 * @param {Object} callbacks コールバック群
 * @param {AbortSignal} [signal] 中断シグナル
 */
export function executeMockStreaming(mode, params, { onChunk, onComplete, onError }, signal) {
  try {
    let fullText = "";

    if (mode === "explain") {
      const { lang, code, demand } = params;
      fullText = generateMockExplanation(lang, code, demand);
    } else {
      throw new Error("不明なモードが指定されました。");
    }

    // ストリーミング開始
    simulateStreaming(fullText, onChunk, onComplete, signal);
  } catch (error) {
    console.error("モックAI生成中のエラー:", error);
    if (onError) onError(error);
  }
}
