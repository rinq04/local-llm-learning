/**
 * main.js
 * アプリケーションの初期化、状態管理、サービスとUIの仲介を担当するエントリーポイント
 */

import { getSavedLanguage, saveLanguage } from "./storage.js";
import { 
  getExplainSystemPrompt, 
  buildExplainPrompt, 
} from "./prompts.js";
import { 
  isPromptAPISupported, 
  checkAvailability, 
  createSession, 
  promptStreaming, 
  destroySession 
} from "./ai/prompt-api-service.js";
import { generateAIQuizUntilValid } from "./ai/quiz-generation.js";
import { executeMockStreaming } from "./ai/mock-ai-service.js";
import { 
  verificationSummary 
} from "./ai/quiz-verifier.js";
import { UIManager, escapeHTML } from "./ui.js";

// アプリケーションのグローバル状態
const state = {
  currentLang: "python", // 選択言語
  isMock: false,         // モックモードで動いているか
  activeSession: null    // 保持しているPrompt APIセッション
};

// 実行管理用のAbortController（多重実行や割り込みの防止）
let currentAbortController = null;

// UIマネージャのインスタンス
let ui = null;

/**
 * 最後に選択されていた言語に対応する日本語表示名を取得します
 */
function getLanguageLabel(langValue) {
  const select = document.getElementById("lang-select");
  if (!select) return "Python";
  const option = select.querySelector(`option[value="${langValue}"]`);
  return option ? option.text.split(" ")[0] : "Python";
}

/**
 * Prompt APIの利用可能性を検知し、状態をUIに反映します。
 */
async function detectAIStatus() {
  ui.updateStatus("checking");

  const supported = isPromptAPISupported();
  if (!supported) {
    state.isMock = true;
    ui.updateStatus("unavailable");
    return;
  }

  const availability = await checkAvailability();
  if (availability === "available") {
    state.isMock = false;
    ui.updateStatus("available");
  } else if (availability === "downloadable") {
    state.isMock = false;
    ui.updateStatus("downloadable");
  } else {
    state.isMock = true;
    ui.updateStatus("unavailable");
  }
}

/**
 * モデルのダウンロードを開始します
 */
async function handleDownloadModel() {
  try {
    ui.updateStatus("downloading", 0);

    // 既存セッションの破棄
    if (state.activeSession) {
      destroySession(state.activeSession);
      state.activeSession = null;
    }

    // セッションの新規作成（ダウンロード開始）
    state.activeSession = await createSession((percent) => {
      ui.updateStatus("downloading", percent);
    });

    // 完了
    state.isMock = false;
    ui.updateStatus("available");
    ui.showAlert("explain", "success", "ローカルLLMのセットアップが完了しました！");
    ui.showAlert("quiz", "success", "ローカルLLMのセットアップが完了しました！");
  } catch (error) {
    console.error("LanguageModel.create() failed during manual download:", error);
    state.isMock = true;
    ui.updateStatus("error");

    const descEl = document.getElementById("modal-status-desc");
    if (descEl) {
      descEl.innerHTML = `<span style="color: var(--status-error); font-weight: bold;">ダウンロード失敗: ${escapeHTML(error.message)}</span><br>詳細なエラーは開発者ツールのConsoleを確認してください。`;
    }
    ui.showAlert("explain", "danger", `LLM初期化エラー：${error.message}`);
    ui.showAlert("quiz", "danger", `LLM初期化エラー：${error.message}`);
  }
}

/**
 * コード解説を実行します
 */
async function handleExecuteExplain(code, demand) {
  // すでに動いている処理があれば中断する
  if (currentAbortController) {
    currentAbortController.abort();
  }
  currentAbortController = new AbortController();
  const signal = currentAbortController.signal;

  const langLabel = getLanguageLabel(state.currentLang);
  const systemPrompt = getExplainSystemPrompt();
  const promptText = buildExplainPrompt(langLabel, code, demand);

  ui.setLoading("explain", true, "ローカルLLMがコードを解析中...");

  // モックモードの場合
  if (state.isMock) {
    executeMockStreaming(
      "explain",
      { lang: langLabel, code, demand },
      {
        onChunk: (text) => {
          if (!signal.aborted) {
            ui.renderResult("explain", text);
          }
        },
        onComplete: (text) => {
          if (!signal.aborted) {
            ui.setLoading("explain", false);
            ui.showAlert("explain", "success", "解説が完了しました！（モックAI）");
          }
        },
        onError: (err) => {
          if (!signal.aborted) {
            ui.setLoading("explain", false);
            ui.showAlert("explain", "danger", `エラー：${err.message}`);
          }
        }
      },
      signal
    );
    return;
  }

  // 実機（Prompt API）モードの場合
  try {
    const availability = await checkAvailability();
    if (availability === "downloadable") {
      ui.showAlert("explain", "danger", "モデルのダウンロードが必要です。画面右上の「利用可否」メニューからダウンロードを実行してください。");
      ui.setLoading("explain", false);
      return;
    } else if (availability === "unavailable") {
      throw new Error("Prompt APIが利用できない状態です。");
    }

    // 会話履歴の混同やコンテキスト長の肥大化を防ぐため、既存セッションを破棄して専用セッションを新規作成
    if (state.activeSession) {
      destroySession(state.activeSession);
      state.activeSession = null;
    }

    state.activeSession = await createSession({ systemPrompt });

    // システムプロンプトがセッション生成時に登録されている場合はユーザープロンプトのみ送信
    const promptToSend = state.activeSession.__hasSystemPrompt
      ? promptText
      : `${systemPrompt}\n\n以下が指示と入力コードです。\n${promptText}`;

    // ストリーミング生成の開始
    await promptStreaming(
      state.activeSession,
      promptToSend,
      {
        onChunk: (text) => {
          if (!signal.aborted) {
            // 一時的にスピナーを取り払い、テキストを流し込む
            const outputEl = document.getElementById("explain-output");
            if (outputEl && outputEl.querySelector(".loader-container")) {
              outputEl.innerHTML = "";
            }
            ui.renderResult("explain", text);
          }
        },
        onComplete: (text) => {
          if (!signal.aborted) {
            ui.setLoading("explain", false);
            ui.showAlert("explain", "success", "解説の生成が完了しました！");
          }
        },
        onError: (err) => {
          if (!signal.aborted) {
            ui.setLoading("explain", false);
            ui.showAlert("explain", "danger", `生成エラー：${err.message}`);
            console.error("Prompt API Error Details:", err);
          }
        }
      },
      signal
    );

  } catch (error) {
    // セッション作成失敗時などは自動でモックにフォールバック
    console.warn("Prompt APIセッションの起動に失敗したため、モックモードへ移行します:", error);
    state.isMock = true;
    ui.updateStatus("error");
    ui.showAlert("explain", "danger", "Prompt APIの起動に失敗しました。モックAIモードで処理を継続します。");

    // モックでの再試行
    executeMockStreaming(
      "explain",
      { lang: langLabel, code, demand },
      {
        onChunk: (text) => {
          if (!signal.aborted) {
            ui.renderResult("explain", text);
          }
        },
        onComplete: (text) => {
          if (!signal.aborted) {
            ui.setLoading("explain", false);
          }
        },
        onError: (err) => {
          if (!signal.aborted) {
            ui.setLoading("explain", false);
          }
        }
      },
      signal
    );
  }
}

/** チェックに通るまで新しい問題を生成します。 */
async function handleExecuteQuiz(level, scope) {
  currentAbortController?.abort();
  currentAbortController = new AbortController();
  const signal = currentAbortController.signal;
  const language = state.currentLang;
  if (state.activeSession) {
    destroySession(state.activeSession);
    state.activeSession = null;
  }
  ui.setLoading("quiz", true, "AIが四択問題を生成中...");
  try {
    const result = await generateAIQuizUntilValid({
      language, label: getLanguageLabel(language), level, scope, signal,
      onAttempt: attempt => ui.setLoading("quiz", true, `AIが問題を生成中...（${attempt}問目）`),
      onChecking: attempt => ui.setLoading("quiz", true, `生成された問題をチェック中...（${attempt}問目）`),
      onRetry: attempt => ui.setLoading("quiz", true, `${attempt}問目はチェックに通らなかったため、新しい問題を作成します。「生成を中止」で止められます。`)
    });
    if (signal.aborted) return;
    ui.setLoading("quiz", false);
    ui.renderQuiz(result, language);
    console.info("問題のチェック結果:", verificationSummary(result), result);
    ui.showAlert("quiz", result.verifiedByExecution ? "success" : "warning",
      result.verifiedByExecution ? "四択問題を作成しました。答えを1つ選んでください。" : "四択問題を作成しました。この言語の実行結果は未検証です。");
  } catch (error) {
    if (signal.aborted) return;
    ui.setLoading("quiz", false);
    ui.showAlert("quiz", "danger", `${error.message} 設定を確認し、必要に応じてもう一度「実行」を押してください。`);
  }
}

// アプリの初期化開始
document.addEventListener("DOMContentLoaded", async () => {
  // 保存された設定の読み込み
  const savedLang = getSavedLanguage();
  state.currentLang = savedLang;

  // UI管理クラスの初期化
  ui = new UIManager(state, {
    onExecuteExplain: handleExecuteExplain,
    onExecuteQuiz: handleExecuteQuiz,
    onCancelQuiz: () => {
      currentAbortController?.abort();
      ui.setLoading("quiz", false);
      ui.dom.quizProblemOutput.textContent = "問題の生成を中止しました。";
    },
    onLangChange: (lang) => {
      saveLanguage(lang);
    },
    onCheckStatus: detectAIStatus,
    onDownloadModel: handleDownloadModel
  });

  // UI上の選択欄と言語ラベルを保存された値に同期
  const select = document.getElementById("lang-select");
  if (select) {
    select.value = savedLang;
    const optionText = select.options[select.selectedIndex].text.split(" ")[0];
    ui.updateLanguageDisplay(optionText);
  }

  // 初回表示画面をメニューに設定
  ui.switchScreen("menu");

  // AIステータスの検知開始
  await detectAIStatus();
});

// 画面終了時のクリーンアップ
window.addEventListener("beforeunload", () => {
  if (state.activeSession) {
    destroySession(state.activeSession);
  }
  if (currentAbortController) {
    currentAbortController.abort();
  }
});
