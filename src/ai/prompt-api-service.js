/**
 * prompt-api-service.js
 * Chrome Prompt API (Gemini Nano) との接続・制御を行うモジュール
 */

/**
 * Prompt APIがブラウザでサポートされているか確認します。
 * @returns {boolean} サポートされている場合 true
 */
export function isPromptAPISupported() {
  return (
    typeof window.LanguageModel !== "undefined" ||
    (typeof window.ai !== "undefined" &&
      (typeof window.ai.languageModel !== "undefined" ||
        typeof window.ai.assistant !== "undefined"))
  );
}

/**
 * Chrome Prompt APIの共通オプション定義
 */
export const languageModelOptions = {
  expectedInputs: [
    { type: "text", languages: ["en", "ja"] }
  ],
  expectedOutputs: [
    { type: "text", languages: ["ja"] }
  ]
};

/**
 * ローカルLLMの現在の利用可能性状態を取得します。
 * @returns {Promise<string>} "available" (利用可能), "downloadable" (ダウンロードが必要), "unavailable" (非対応環境)
 */
export async function checkAvailability() {
  if (!isPromptAPISupported()) {
    return "unavailable";
  }

  try {
    // 1. window.LanguageModel (最優先・最新仕様)
    if (typeof window.LanguageModel !== "undefined" && typeof window.LanguageModel.availability === "function") {
      const status = await window.LanguageModel.availability(languageModelOptions);
      if (status === "available" || status === "downloadable" || status === "unavailable") {
        return status;
      }
    }

    // 2. window.ai.languageModel
    const api = window.ai && window.ai.languageModel;
    if (api && typeof api.availability === "function") {
      const status = await api.availability(languageModelOptions);
      if (status === "available" || status === "downloadable" || status === "unavailable") {
        return status;
      }
    }

    // 3. 古いAPI（capabilities）用のフォールバック
    const capsApi = window.LanguageModel || (window.ai && (window.ai.languageModel || window.ai.assistant));
    if (capsApi && typeof capsApi.capabilities === "function") {
      const capabilities = await capsApi.capabilities();
      const available = capabilities.available;

      if (available === "readily") {
        return "available";
      } else if (available === "after-download") {
        return "downloadable";
      }
    }

    return "unavailable";
  } catch (error) {
    console.error("Chrome AI availabilityの確認エラー:", error);
    return "unavailable";
  }
}

/**
 * AIセッションを作成します。
 * システムプロンプトの設定（initialPrompts の system ロールおよび systemPrompt）に対応しています。
 * ダウンロードが必要な場合は、onDownloadProgress コールバックに進行状況を通知します。
 * @param {Object|Function} [optionsOrProgress] オプションオブジェクト ({ systemPrompt, onDownloadProgress }) またはダウンロード進捗コールバック
 * @returns {Promise<Object>} 作成されたセッションオブジェクト
 */
export async function createSession(optionsOrProgress) {
  if (!isPromptAPISupported()) {
    throw new Error("このブラウザはPrompt APIに対応していません。");
  }

  let onDownloadProgress = null;
  let systemPrompt = "";
  let responseConstraint = null;

  if (typeof optionsOrProgress === "function") {
    onDownloadProgress = optionsOrProgress;
  } else if (optionsOrProgress && typeof optionsOrProgress === "object") {
    onDownloadProgress = optionsOrProgress.onDownloadProgress;
    systemPrompt = optionsOrProgress.systemPrompt || "";
    responseConstraint = optionsOrProgress.responseConstraint || null;
  }

  const api = window.LanguageModel || (window.ai && (window.ai.languageModel || window.ai.assistant));
  const baseConfig = {
    ...languageModelOptions
  };

  // ダウンロード進捗を監視するための設定
  if (onDownloadProgress) {
    baseConfig.monitor = (m) => {
      m.addEventListener("downloadprogress", (event) => {
        const percent = Math.round(event.loaded * 100);
        onDownloadProgress(percent);
      });
    };
  }

  // Chrome Prompt APIの仕様差分（initialPrompts system role / systemPrompt / responseConstraint）に対応するための試行設定群
  const configsToTry = [];
  const trimmedSystemPrompt = systemPrompt ? systemPrompt.trim() : "";

  // responseConstraint が指定されている場合、優先して拘束付き設定を試行
  if (responseConstraint) {
    if (trimmedSystemPrompt) {
      configsToTry.push({
        config: {
          ...baseConfig,
          initialPrompts: [{ role: "system", content: trimmedSystemPrompt }],
          systemPrompt: trimmedSystemPrompt,
          responseConstraint
        },
        hasSystem: true
      });
      configsToTry.push({
        config: {
          ...baseConfig,
          systemPrompt: trimmedSystemPrompt,
          responseConstraint
        },
        hasSystem: true
      });
    }
    configsToTry.push({
      config: {
        ...baseConfig,
        responseConstraint
      },
      hasSystem: false
    });
  }

  if (trimmedSystemPrompt) {
    // 試行: 最新仕様 (initialPrompts systemロール) かつ systemPrompt も渡す
    configsToTry.push({
      config: {
        ...baseConfig,
        initialPrompts: [{ role: "system", content: trimmedSystemPrompt }],
        systemPrompt: trimmedSystemPrompt
      },
      hasSystem: true
    });

    // 試行: initialPrompts (systemロール) のみ
    configsToTry.push({
      config: {
        ...baseConfig,
        initialPrompts: [{ role: "system", content: trimmedSystemPrompt }]
      },
      hasSystem: true
    });

    // 試行: systemPrompt プロパティのみ
    configsToTry.push({
      config: {
        ...baseConfig,
        systemPrompt: trimmedSystemPrompt
      },
      hasSystem: true
    });
  }

  // 最終フォールバック: システムプロンプト・拘束なし
  configsToTry.push({
    config: baseConfig,
    hasSystem: false
  });

  let session = null;
  let lastError = null;

  for (const item of configsToTry) {
    try {
      session = await api.create(item.config);
      if (session) {
        session.__hasSystemPrompt = item.hasSystem;
        break;
      }
    } catch (err) {
      lastError = err;
      // 次の構成を試行
    }
  }

  if (!session) {
    console.error("LanguageModel.create() failed across all configurations:", lastError);
    throw lastError || new Error("AIセッションの作成に失敗しました。");
  }

  return session;
}

/**
 * 指定したセッションでプロンプトを実行し、最終的な完全応答文字列を非同期で返します。
 * （セッションの prompt メソッドが存在すればそれを使い、なければ promptStreaming を集約）
 * @param {Object} session AIセッションオブジェクト
 * @param {string} promptText 送信するプロンプト
 * @param {AbortSignal} [signal] 中断シグナル
 * @returns {Promise<string>} 生成された全文テキスト
 */
export async function executePrompt(session, promptText, signal) {
  if (!session) {
    throw new Error("有効なAIセッションが指定されていません。");
  }

  // session.prompt が直接利用可能な場合
  if (typeof session.prompt === "function") {
    try {
      const response = await session.prompt(promptText, { signal });
      return String(response);
    } catch (err) {
      if (err.name === "AbortError") throw err;
      // promptStreaming へフォールバック
    }
  }

  // promptStreaming による集約
  return new Promise((resolve, reject) => {
    promptStreaming(
      session,
      promptText,
      {
        onChunk: () => {},
        onComplete: (fullText) => resolve(fullText),
        onError: (err) => reject(err)
      },
      signal
    );
  });
}

/**
 * 指定したセッションでプロンプトを実行し、ストリーミングで結果を通知します。
 * @param {Object} session AIセッションオブジェクト
 * @param {string} promptText 送信するプロンプト
 * @param {Object} callbacks コールバック群
 * @param {Function} callbacks.onChunk 部分的なテキスト受信時のコールバック (累積テキスト)
 * @param {Function} callbacks.onComplete 完了時のコールバック (最終テキスト)
 * @param {Function} callbacks.onError エラー発生時のコールバック
 * @param {AbortSignal} [signal] 中断シグナル
 */
export async function promptStreaming(session, promptText, { onChunk, onComplete, onError }, signal) {
  try {
    if (!session || typeof session.promptStreaming !== "function") {
      throw new Error("有効なAIセッションが指定されていません。");
    }

    const stream = session.promptStreaming(promptText, { signal });
    let fullResponse = "";

    for await (const chunk of stream) {
      // チャンクの値がオブジェクトや文字列など、様々なAPI仕様に対応できるように変換
      let chunkText = "";
      if (typeof chunk === "string") {
        chunkText = chunk;
      } else if (chunk && typeof chunk === "object" && typeof chunk.text === "string") {
        chunkText = chunk.text;
      } else if (chunk && typeof chunk.toString === "function") {
        chunkText = chunk.toString();
      }

      // Chrome Prompt APIの一部バージョンでは累積テキストが返り、他のバージョンでは差分（delta）が返ります。
      if (chunkText.startsWith(fullResponse)) {
        // 累積テキストが返されている場合
        fullResponse = chunkText;
      } else {
        // 差分（delta）が返されている場合
        fullResponse += chunkText;
      }

      if (onChunk) {
        onChunk(fullResponse);
      }
    }

    if (onComplete) {
      onComplete(fullResponse);
    }
  } catch (error) {
    if (error.name === "AbortError") {
      console.log("AIの生成処理がユーザーによって中断されました。");
    } else {
      console.error("AIストリーミング生成中のエラー:", error);
      if (onError) {
        onError(error);
      }
    }
  }
}

/**
 * AIセッションをクローズし、メモリを解放します。
 * @param {Object} session セッションオブジェクト
 */
export function destroySession(session) {
  if (session) {
    try {
      if (typeof session.destroy === "function") {
        session.destroy();
      } else if (typeof session.close === "function") {
        session.close();
      }
    } catch (e) {
      console.warn("セッション解放時の警告:", e);
    }
  }
}
