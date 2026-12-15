/**
 * ui.js
 * 画面表示の制御、DOM操作、インタラクション、Markdownパースなどを担当するモジュール
 */

import { createMultipleChoice, formatValue } from "./ai/multiple-choice.js";
import { formatQuizToMarkdown } from "./ai/quiz-verifier.js";

// HTMLエスケープ処理（XSS対策、危険な生成コードやHTMLタグの無効化）
export function escapeHTML(str) {
  if (!str) return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * AIのMarkdown出力を安全なHTML要素だけに制限する。
 * 入力HTMLは不活性なtemplateに読み込み、許可要素を新規作成する。
 * 属性は一切引き継がず、リンクや画像など外部通信を伴う要素も作らない。
 */
const SAFE_MARKDOWN_TAGS = new Set([
  "p", "div", "span", "h1", "h2", "h3", "h4", "h5", "h6", "br", "hr",
  "strong", "b", "em", "i", "del", "s", "blockquote", "pre", "code",
  "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "th", "td"
]);
const DROP_MARKDOWN_TAGS = new Set([
  "script", "style", "iframe", "object", "embed", "template", "noscript",
  "link", "meta", "base", "img", "video", "audio", "source", "form", "input"
]);

export function sanitizeHTML(html) {
  const template = document.createElement("template");
  template.innerHTML = String(html ?? "");
  const result = document.createDocumentFragment();
  // 反復処理で深い入れ子でも再帰呼び出しを避ける。
  const stack = Array.from(template.content.childNodes, node => [node, result]).reverse();
  while (stack.length) {
    const [node, parent] = stack.pop();
    if (node.nodeType === Node.TEXT_NODE) {
      parent.appendChild(document.createTextNode(node.data));
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
    const tag = node.localName;
    if (DROP_MARKDOWN_TAGS.has(tag)) continue;
    let target = parent;
    if (SAFE_MARKDOWN_TAGS.has(tag)) {
      target = document.createElement(tag);
      parent.appendChild(target);
    }
    for (let i = node.childNodes.length - 1; i >= 0; i--) {
      stack.push([node.childNodes[i], target]);
    }
  }
  return result;
}

function renderMarkdown(element, text) {
  if (typeof window.marked?.parse === "function") {
    try {
      element.replaceChildren(sanitizeHTML(window.marked.parse(text)));
      return;
    } catch (error) {
      console.warn("Markdown rendering failed:", error);
    }
  }
  const pre = document.createElement("pre");
  pre.textContent = text;
  element.replaceChildren(pre);
}

/**
 * クイズレスポンスの文字列を [PROBLEM] [HINT] [ANSWER] セクションに分割します。
 * @param {string} text 
 * @returns {Object} { problem, hint, answer }
 */
export function parseQuizResponse(text) {
  const problemTag = "[PROBLEM]";
  const hintTag = "[HINT]";
  const answerTag = "[ANSWER]";

  const problemIndex = text.indexOf(problemTag);
  const hintIndex = text.indexOf(hintTag);
  const answerIndex = text.indexOf(answerTag);

  let problem = "";
  let hint = "";
  let answer = "";

  if (problemIndex !== -1) {
    const start = problemIndex + problemTag.length;
    const end = hintIndex !== -1 ? hintIndex : (answerIndex !== -1 ? answerIndex : text.length);
    problem = text.substring(start, end).trim();
  }

  if (hintIndex !== -1) {
    const start = hintIndex + hintTag.length;
    const end = answerIndex !== -1 ? answerIndex : text.length;
    hint = text.substring(start, end).trim();
  }

  if (answerIndex !== -1) {
    const start = answerIndex + answerTag.length;
    answer = text.substring(start).trim();
  }

  // タグが適切に出力されなかった場合のフォールバック
  if (problemIndex === -1 && hintIndex === -1 && answerIndex === -1) {
    // 全体を問題文として扱う
    problem = text;
  }

  return { problem, hint, answer };
}

/**
 * クイズレスポンスの出力フォーマットとタグ整合性を静的に検証します。
 * （※安全のためAIコードのeval実行は行わず、フォーマット構造をチェックします）
 * @param {string} text 
 * @returns {Object} { isValid, errors }
 */
export function validateQuizFormat(text) {
  const errors = [];
  if (!text) {
    return { isValid: false, errors: ["応答テキストが空です。"] };
  }

  const pIdx = text.indexOf("[PROBLEM]");
  const hIdx = text.indexOf("[HINT]");
  const aIdx = text.indexOf("[ANSWER]");

  if (pIdx === -1) errors.push("[PROBLEM] タグが見つかりません。");
  if (hIdx === -1) errors.push("[HINT] タグが見つかりません。");
  if (aIdx === -1) errors.push("[ANSWER] タグが見つかりません。");

  if (pIdx !== -1 && hIdx !== -1 && pIdx > hIdx) {
    errors.push("タグの順序が不正です（[PROBLEM] が [HINT] より後に出現しています）。");
  }
  if (hIdx !== -1 && aIdx !== -1 && hIdx > aIdx) {
    errors.push("タグの順序が不正です（[HINT] が [ANSWER] より後に出現しています）。");
  }

  return {
    isValid: errors.length === 0,
    errors
  };
}

/**
 * UIクラス
 */
export class UIManager {
  constructor(state, handlers) {
    this.state = state;
    this.handlers = handlers; // { onExecuteExplain, onExecuteQuiz, onLangChange, onCheckStatus }

    // DOM要素のキャッシュ
    this.dom = {
      // 画面セクション
      menuScreen: document.getElementById("menu-screen"),
      explainScreen: document.getElementById("explain-screen"),
      quizScreen: document.getElementById("quiz-screen"),
      
      // メインメニュー
      langSelect: document.getElementById("lang-select"),
      btnToQuiz: document.getElementById("btn-to-quiz"),
      btnToExplain: document.getElementById("btn-to-explain"),
      
      // 利用可否ステータス
      statusBtn: document.getElementById("status-btn"),
      statusDot: document.getElementById("status-dot"),
      statusText: document.getElementById("status-text"),
      statusModal: document.getElementById("status-modal"),
      modalCloseBtn: document.getElementById("modal-close-btn"),
      modalStatusDesc: document.getElementById("modal-status-desc"),
      btnDownloadModel: document.getElementById("btn-download-model"),
      
      // バナー
      mockBanner: document.getElementById("mock-banner"),
      aiNotice: document.getElementById("ai-notice"),
      
      // 解説画面
      explainCodeInput: document.getElementById("explain-code-input"),
      explainDemandInput: document.getElementById("explain-demand-input"),
      explainCharCount1: document.getElementById("explain-char-count-1"),
      explainCharCount2: document.getElementById("explain-char-count-2"),
      btnExplainSubmit: document.getElementById("btn-explain-submit"),
      btnExplainClear: document.getElementById("btn-explain-clear"),
      explainResultArea: document.getElementById("explain-result-area"),
      explainOutput: document.getElementById("explain-output"),
      btnExplainCopy: document.getElementById("btn-explain-copy"),
      btnExplainRegen: document.getElementById("btn-explain-regen"),
      btnExplainBack: document.getElementById("btn-explain-back"),
      explainAlertArea: document.getElementById("explain-alert-area"),
      
      // 練習問題画面
      quizLevelSelect: document.getElementById("quiz-level-select"),
      quizScopeInput: document.getElementById("quiz-scope-input"),
      quizCharCount1: document.getElementById("quiz-char-count-1"),
      btnQuizSubmit: document.getElementById("btn-quiz-submit"),
      btnQuizCancel: document.getElementById("btn-quiz-cancel"),
      btnQuizClear: document.getElementById("btn-quiz-clear"),
      quizResultArea: document.getElementById("quiz-result-area"),
      quizProblemOutput: document.getElementById("quiz-problem-output"),
      quizChoices: document.getElementById("quiz-choices"),
      quizChoiceOptions: document.getElementById("quiz-choice-options"),
      quizChoiceFeedback: document.getElementById("quiz-choice-feedback"),
      quizHintPart: document.getElementById("quiz-hint-part"),
      quizHintOutput: document.getElementById("quiz-hint-output"),
      btnShowHint: document.getElementById("btn-show-hint"),
      quizAnswerPart: document.getElementById("quiz-answer-part"),
      quizAnswerOutput: document.getElementById("quiz-answer-output"),
      btnShowAnswer: document.getElementById("btn-show-answer"),
      btnQuizCopyProblem: document.getElementById("btn-quiz-copy-problem"),
      btnQuizCopyHint: document.getElementById("btn-quiz-copy-hint"),
      btnQuizCopyAnswer: document.getElementById("btn-quiz-copy-answer"),
      btnQuizCopy: document.getElementById("btn-quiz-copy"),
      btnQuizRegen: document.getElementById("btn-quiz-regen"),
      btnQuizBack: document.getElementById("btn-quiz-back"),
      quizAlertArea: document.getElementById("quiz-alert-area"),
      
      // 動的表示テキスト
      currentLangTexts: document.querySelectorAll(".current-lang-text")
    };

    this.initEvents();
  }

  /**
   * 画面を切り替えます。
   * @param {string} screenId "menu", "explain", "quiz"
   */
  switchScreen(screenId) {
    this.dom.menuScreen.classList.remove("active");
    this.dom.explainScreen.classList.remove("active");
    this.dom.quizScreen.classList.remove("active");

    if (screenId === "menu") {
      this.dom.menuScreen.classList.add("active");
    } else if (screenId === "explain") {
      this.dom.explainScreen.classList.add("active");
      this.dom.explainCodeInput.focus();
    } else if (screenId === "quiz") {
      this.dom.quizScreen.classList.add("active");
    }
  }

  /**
   * 選択言語の表示ラベルを更新します。
   */
  updateLanguageDisplay(langName) {
    this.dom.currentLangTexts.forEach(el => {
      el.textContent = langName;
    });
  }

  /**
   * 利用可否ステータス表示を更新します。
   * @param {string} status "checking" | "available" | "downloadable" | "downloading" | "unavailable" | "error" | "mock"
   * @param {number} [progress] ダウンロードの進捗率 (%)
   */
  updateStatus(status, progress = 0) {
    // ドットのクラスリセット
    this.dom.statusDot.className = "status-dot";
    
    // UI用のCSSクラスマッピング
    let dotClass = "checking";
    if (status === "available") dotClass = "ready";
    else if (status === "downloadable") dotClass = "download-required";
    else if (status === "downloading") dotClass = "downloading";
    else if (status === "unavailable") dotClass = "unsupported";
    else if (status === "error") dotClass = "error";
    else if (status === "mock") dotClass = "mock";
    
    this.dom.statusDot.classList.add(dotClass);

    let statusText = "確認中";
    let modalDesc = "Chrome内蔵のローカルLLM Prompt APIの利用可否を確認しています。";

    // ダウンロードボタンの表示状態リセット
    this.dom.btnDownloadModel.style.display = "none";

    switch (status) {
      case "checking":
        statusText = "確認中";
        modalDesc = "Chrome内蔵のローカルLLM Prompt APIの利用可否を確認しています。";
        break;
      case "downloadable":
        statusText = "ダウンロードが必要";
        modalDesc = "ローカルLLM（Gemini Nano）のモデルデータが端末にありません。以下の「モデルをダウンロードする」ボタンを押すとダウンロードを開始します。(数GB程度のダウンロードが発生します)";
        this.dom.btnDownloadModel.style.display = "block";
        this.dom.btnDownloadModel.disabled = false;
        this.dom.btnDownloadModel.textContent = "モデルをダウンロードする";
        break;
      case "downloading":
        statusText = `ダウンロード中（${progress}%）`;
        modalDesc = `ローカルLLM（Gemini Nano）をバックグラウンドでダウンロードしています... 現在 ${progress}% 完了。`;
        this.dom.btnDownloadModel.style.display = "block";
        this.dom.btnDownloadModel.disabled = true;
        this.dom.btnDownloadModel.textContent = `ダウンロード中 (${progress}%)`;
        break;
      case "available":
        statusText = "利用可能";
        modalDesc = "Chrome内蔵のローカルLLM (Gemini Nano) が利用可能です。AIの推論は端末内で実行されます。初回のモデルや外部ライブラリの取得には通信が必要です。";
        break;
      case "unavailable":
        statusText = "この環境では利用できません";
        modalDesc = "お使いのブラウザや端末はChrome Prompt APIをサポートしていません。Chromeのバージョン確認、または設定（chrome://flags で Optimization Guide On-Device Model などを有効化）が必要です。<br>練習問題は生成できません。コード解説のみ模擬回答で動作します。";
        break;
      case "error":
        statusText = "エラー";
        modalDesc = "モデル初期化中にエラーが発生しました。設定やメモリ不足が原因の可能性があります。<br>練習問題は生成できません。コード解説のみ模擬回答で動作します。";
        break;
      case "mock":
        statusText = "モックAIモード";
        modalDesc = "現在は「モックAIモード」で動作しています。Prompt API非対応環境でも、入力内容に擬似的に応じた内容を出力します。";
        break;
    }

    this.dom.statusText.textContent = statusText;
    this.dom.modalStatusDesc.innerHTML = modalDesc;
    this.dom.aiNotice.textContent = this.state.isMock
      ? "現在この環境ではAIを利用できないため、練習問題は生成できません。コード解説のみ模擬回答を表示します。AIによる問題・解答・解説には誤りが含まれる可能性があります。"
      : "このAIはChrome内蔵の軽量言語モデル「Gemini Nano」を使用するため、生成する問題・解答・解説に誤りが含まれる可能性があります。自動検証も正確性を完全に保証するものではありません。";

    // モックモードであればバナーを出す
    if (this.state.isMock) {
      this.dom.mockBanner.style.display = "flex";
    } else {
      this.dom.mockBanner.style.display = "none";
    }
  }

  /**
   * アラート（成功/エラーメッセージ）を表示します。
   * @param {string} screen "explain" | "quiz"
   * @param {string} type "success" | "danger" | "warning"
   * @param {string} message メッセージテキスト
   */
  showAlert(screen, type, message) {
    const alertArea = screen === "explain" ? this.dom.explainAlertArea : this.dom.quizAlertArea;
    alertArea.innerHTML = `
      <div class="alert alert-${type}">
        <span>${type === 'success' ? '✅' : '⚠️'}</span>
        <div>${escapeHTML(message)}</div>
      </div>
    `;
    // 5秒後に自動消去
    setTimeout(() => {
      alertArea.innerHTML = "";
    }, 5000);
  }

  /**
   * 結果表示部分にテキストをレンダリングします（Markdownパース対応）
   * @param {string} screen "explain" | "quiz"
   * @param {string} text マークダウンテキスト
   */
  renderResult(screen, text) {
    if (screen === "explain") {
      renderMarkdown(this.dom.explainOutput, text);
    } else if (screen === "quiz") {
      // 練習問題は PROBLEM, HINT, ANSWER に分割する
      const { problem, hint, answer } = parseQuizResponse(text);

      // 問題文の表示
      renderMarkdown(this.dom.quizProblemOutput, problem || "問題を作成中...");

      // ヒントの格納
      if (hint) {
        this.dom.quizHintPart.classList.remove("hidden-part");
        renderMarkdown(this.dom.quizHintOutput, hint);
      } else {
        this.dom.quizHintPart.classList.add("hidden-part");
      }

      // 解答の格納
      if (answer) {
        this.dom.quizAnswerPart.classList.remove("hidden-part");
        renderMarkdown(this.dom.quizAnswerOutput, answer);
      } else {
        this.dom.quizAnswerPart.classList.add("hidden-part");
      }
    }
  }

  /**
   * 検証後の問題だけを四択として出題する。
   */
  renderQuiz(verification, language) {
    const question = createMultipleChoice(verification.data);
    this.currentQuestion = question;
    this.renderResult("quiz", formatQuizToMarkdown(verification.data, verification, question, language));
    this.dom.quizChoiceOptions.replaceChildren();
    this.dom.quizChoiceFeedback.textContent = "";
    this.dom.quizChoiceFeedback.className = "";
    this.choiceCopyText = question.choices.map((choice, index) => `${"ABCD"[index]}. ${formatValue(choice.value, language)}`).join("\n");
    question.choices.forEach((choice, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "quiz-choice";
      button.textContent = `${"ABCD"[index]}. ${formatValue(choice.value, language)}`;
      button.addEventListener("click", () => this.revealQuizAnswer(index));
      this.dom.quizChoiceOptions.append(button);
    });
    this.dom.quizChoices.hidden = false;
  }

  revealQuizAnswer(selectedIndex = null) {
    if (!this.currentQuestion) return;
    const { correctIndex } = this.currentQuestion;
    const answered = selectedIndex !== null;
    this.dom.quizChoiceOptions.querySelectorAll("button").forEach((button, index) => {
      button.disabled = true;
      button.classList.toggle("correct", index === correctIndex);
      button.classList.toggle("incorrect", index === selectedIndex && index !== correctIndex);
    });
    this.dom.quizChoiceFeedback.textContent = answered
      ? selectedIndex === correctIndex ? "正解です！" : `不正解です。正解は${"ABCD"[correctIndex]}です。解説を確認しましょう。`
      : `正解は${"ABCD"[correctIndex]}です。`;
    this.dom.quizChoiceFeedback.className = answered && selectedIndex !== correctIndex ? "incorrect" : "correct";
    this.dom.quizAnswerOutput.style.display = "block";
    this.dom.btnShowAnswer.style.display = "none";
    if (this.dom.btnQuizCopyAnswer) this.dom.btnQuizCopyAnswer.style.display = "inline-flex";
  }

  resetChoices() {
    this.currentQuestion = null;
    this.choiceCopyText = "";
    this.dom.quizChoices.hidden = true;
    this.dom.quizChoiceOptions.replaceChildren();
    this.dom.quizChoiceFeedback.textContent = "";
  }

  /**
   * 生成状態（ローディング表示）を切り替えます
   * @param {string} screen "explain" | "quiz"
   * @param {boolean} isLoading 生成中かどうか
   * @param {string} [loadingText] ローディング文言
   */
  setLoading(screen, isLoading, loadingText = "ローカルLLMが考え中...") {
    if (screen === "explain") {
      this.dom.btnExplainSubmit.disabled = isLoading;
      this.dom.btnExplainClear.disabled = isLoading;
      this.dom.btnExplainRegen.disabled = isLoading;
      this.dom.btnExplainBack.disabled = isLoading;

      if (isLoading) {
        this.dom.explainResultArea.style.display = "block";
        this.dom.explainOutput.innerHTML = `
          <div class="loader-container">
            <div class="spinner"></div>
            <div>${escapeHTML(loadingText)}</div>
            <div class="loader-progress" id="explain-download-progress" style="display: none;"></div>
          </div>
        `;
      }
    } else if (screen === "quiz") {
      this.dom.quizLevelSelect.disabled = isLoading;
      this.dom.quizScopeInput.disabled = isLoading;
      this.dom.btnQuizSubmit.disabled = isLoading;
      this.dom.btnQuizCancel.hidden = !isLoading;
      this.dom.btnQuizClear.disabled = isLoading;
      this.dom.btnQuizRegen.disabled = isLoading;
      this.dom.btnQuizBack.disabled = isLoading;

      if (isLoading) {
        this.resetChoices();
        this.dom.quizResultArea.style.display = "block";
        this.dom.quizProblemOutput.innerHTML = `
          <div class="loader-container">
            <div class="spinner"></div>
            <div>${escapeHTML(loadingText)}</div>
            <div class="loader-progress" id="quiz-download-progress" style="display: none;"></div>
          </div>
        `;
        // ヒントや解答は隠す
        this.dom.quizHintPart.classList.add("hidden-part");
        this.dom.quizHintOutput.style.display = "none";
        this.dom.btnShowHint.style.display = "inline-flex";
        if (this.dom.btnQuizCopyHint) this.dom.btnQuizCopyHint.style.display = "none";
        
        this.dom.quizAnswerPart.classList.add("hidden-part");
        this.dom.quizAnswerOutput.style.display = "none";
        this.dom.btnShowAnswer.style.display = "inline-flex";
        if (this.dom.btnQuizCopyAnswer) this.dom.btnQuizCopyAnswer.style.display = "none";
      } else if (this.dom.quizProblemOutput.querySelector(".loader-container")) {
        this.dom.quizProblemOutput.textContent = "問題の生成・検証を完了できませんでした。画面上部のメッセージを確認してください。";
      }
    }
  }

  /**
   * ダウンロード中進捗表示を更新します
   * @param {string} screen "explain" | "quiz"
   * @param {number} percent 進捗率 (%)
   */
  updateDownloadProgress(screen, percent) {
    const progressId = screen === "explain" ? "explain-download-progress" : "quiz-download-progress";
    const el = document.getElementById(progressId);
    if (el) {
      el.style.display = "block";
      if (percent >= 0) {
        el.textContent = `モデルデータをダウンロードしています: ${percent}%`;
      } else {
        el.textContent = "モデルデータをダウンロードしています...";
      }
    }
  }

  /**
   * イベントハンドラ設定
   */
  initEvents() {
    // 言語選択変更
    this.dom.langSelect.addEventListener("change", (e) => {
      const selectedLang = e.target.value;
      this.state.currentLang = selectedLang;
      this.resetChoices();
      // 別言語の結果を、新しい言語の検証結果として表示しない。
      this.dom.quizResultArea.style.display = "none";
      this.dom.quizProblemOutput.textContent = "";
      this.dom.quizHintOutput.textContent = "";
      this.dom.quizAnswerOutput.textContent = "";
      this.dom.quizAlertArea.textContent = "";
      
      // UI上の言語名表示を更新
      const optionText = e.target.options[e.target.selectedIndex].text.split(" ")[0];
      this.updateLanguageDisplay(optionText);
      
      if (this.handlers.onLangChange) {
        this.handlers.onLangChange(selectedLang);
      }
    });

    // 画面遷移ボタン（メニュー -> 各画面）
    this.dom.btnToExplain.addEventListener("click", () => this.switchScreen("explain"));
    this.dom.btnToQuiz.addEventListener("click", () => this.switchScreen("quiz"));

    // 戻るボタン（各画面 -> メニュー）
    this.dom.btnExplainBack.addEventListener("click", () => this.switchScreen("menu"));
    this.dom.btnQuizBack.addEventListener("click", () => this.switchScreen("menu"));

    // 利用可否モーダル開閉
    this.dom.statusBtn.addEventListener("click", () => {
      this.dom.statusModal.classList.add("active");
      if (this.handlers.onCheckStatus) {
        this.handlers.onCheckStatus();
      }
    });
    this.dom.modalCloseBtn.addEventListener("click", () => {
      this.dom.statusModal.classList.remove("active");
    });
    
    // ダウンロードボタンのクリック
    this.dom.btnDownloadModel.addEventListener("click", () => {
      if (this.handlers.onDownloadModel) {
        this.handlers.onDownloadModel();
      }
    });

    // モーダルの外側をクリックして閉じる
    window.addEventListener("click", (e) => {
      if (e.target === this.dom.statusModal) {
        this.dom.statusModal.classList.remove("active");
      }
    });

    // キーボード（Escape）でモーダルを閉じる
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.dom.statusModal.classList.contains("active")) {
        this.dom.statusModal.classList.remove("active");
      }
    });

    // --- 入力文字数制限カウンタの設定 ---
    const setupCharLimit = (textarea, counterEl, limit) => {
      textarea.addEventListener("input", () => {
        const len = textarea.value.length;
        counterEl.textContent = `${len} / ${limit}文字`;
        if (len > limit) {
          counterEl.style.color = "var(--status-error)";
        } else {
          counterEl.style.color = "var(--text-muted)";
        }
      });
    };

    setupCharLimit(this.dom.explainCodeInput, this.dom.explainCharCount1, 5000);
    setupCharLimit(this.dom.explainDemandInput, this.dom.explainCharCount2, 1000);
    setupCharLimit(this.dom.quizScopeInput, this.dom.quizCharCount1, 200);

    // --- 解説機能のボタンイベント ---
    this.dom.btnExplainClear.addEventListener("click", () => {
      this.dom.explainCodeInput.value = "";
      this.dom.explainDemandInput.value = "";
      this.dom.explainCharCount1.textContent = "0 / 5000文字";
      this.dom.explainCharCount2.textContent = "0 / 1000文字";
      this.dom.explainResultArea.style.display = "none";
      this.dom.explainOutput.innerHTML = "";
    });

    this.dom.btnExplainSubmit.addEventListener("click", () => {
      const code = this.dom.explainCodeInput.value.trim();
      const demand = this.dom.explainDemandInput.value.trim();

      if (!code) {
        this.showAlert("explain", "danger", "エラー：コードを入力してください。");
        return;
      }
      if (code.length > 5000) {
        this.showAlert("explain", "danger", "エラー：コード文字数が5000文字を超えています。");
        return;
      }
      if (demand.length > 1000) {
        this.showAlert("explain", "danger", "エラー：要望文字数が1000文字を超えています。");
        return;
      }

      this.handlers.onExecuteExplain(code, demand);
    });

    this.dom.btnExplainRegen.addEventListener("click", () => {
      const code = this.dom.explainCodeInput.value.trim();
      const demand = this.dom.explainDemandInput.value.trim();
      if (code) {
        this.handlers.onExecuteExplain(code, demand);
      }
    });

    this.dom.btnExplainCopy.addEventListener("click", () => {
      const text = this.dom.explainOutput.innerText;
      if (text) {
        navigator.clipboard.writeText(text)
          .then(() => this.showAlert("explain", "success", "解説をクリップボードにコピーしました！"))
          .catch(() => this.showAlert("explain", "danger", "コピーに失敗しました。"));
      }
    });

    // --- 練習問題機能のボタンイベント ---
    this.dom.btnQuizCancel.addEventListener("click", () => this.handlers.onCancelQuiz());
    this.dom.btnQuizClear.addEventListener("click", () => {
      this.resetChoices();
      this.dom.quizScopeInput.value = "";
      this.dom.quizCharCount1.textContent = "0 / 200文字";
      this.dom.quizResultArea.style.display = "none";
      this.dom.quizProblemOutput.innerHTML = "";
      this.dom.quizHintPart.classList.add("hidden-part");
      this.dom.quizAnswerPart.classList.add("hidden-part");
      this.dom.quizHintOutput.style.display = "none";
      this.dom.quizAnswerOutput.style.display = "none";
      this.dom.btnShowHint.style.display = "inline-flex";
      this.dom.btnShowAnswer.style.display = "inline-flex";
      if (this.dom.btnQuizCopyHint) this.dom.btnQuizCopyHint.style.display = "none";
      if (this.dom.btnQuizCopyAnswer) this.dom.btnQuizCopyAnswer.style.display = "none";
    });

    this.dom.btnQuizSubmit.addEventListener("click", () => {
      const level = this.dom.quizLevelSelect.value;
      const scope = this.dom.quizScopeInput.value.trim();

      if (scope.length > 200) {
        this.showAlert("quiz", "danger", "エラー：範囲の文字数が200文字を超えています。");
        return;
      }

      this.handlers.onExecuteQuiz(level, scope);
    });

    this.dom.btnQuizRegen.addEventListener("click", () => {
      const level = this.dom.quizLevelSelect.value;
      const scope = this.dom.quizScopeInput.value.trim();
      this.handlers.onExecuteQuiz(level, scope);
    });

    // 独立コピー：問題文のみコピー
    if (this.dom.btnQuizCopyProblem) {
      this.dom.btnQuizCopyProblem.addEventListener("click", () => {
        const text = `${this.dom.quizProblemOutput.innerText}\n\n${this.choiceCopyText || ""}`;
        if (text) {
          navigator.clipboard.writeText(text)
            .then(() => this.showAlert("quiz", "success", "問題文をクリップボードにコピーしました！"))
            .catch(() => this.showAlert("quiz", "danger", "コピーに失敗しました。"));
        }
      });
    }

    // 独立コピー：ヒントのみコピー
    if (this.dom.btnQuizCopyHint) {
      this.dom.btnQuizCopyHint.addEventListener("click", () => {
        const text = this.dom.quizHintOutput.innerText;
        if (text) {
          navigator.clipboard.writeText(text)
            .then(() => this.showAlert("quiz", "success", "ヒントをクリップボードにコピーしました！"))
            .catch(() => this.showAlert("quiz", "danger", "コピーに失敗しました。"));
        }
      });
    }

    // 独立コピー：解答と解説のみコピー
    if (this.dom.btnQuizCopyAnswer) {
      this.dom.btnQuizCopyAnswer.addEventListener("click", () => {
        const text = this.dom.quizAnswerOutput.innerText;
        if (text) {
          navigator.clipboard.writeText(text)
            .then(() => this.showAlert("quiz", "success", "解答と解説をクリップボードにコピーしました！"))
            .catch(() => this.showAlert("quiz", "danger", "コピーに失敗しました。"));
        }
      });
    }

    // 全体をまとめてコピー
    this.dom.btnQuizCopy.addEventListener("click", () => {
      const problem = `${this.dom.quizProblemOutput.innerText}\n\n${this.choiceCopyText || ""}`;
      const hint = this.dom.quizHintPart.classList.contains("hidden-part") ? "" : `\n\n【ヒント】\n${this.dom.quizHintOutput.innerText}`;
      const answer = this.dom.quizAnswerPart.classList.contains("hidden-part") ? "" : `\n\n【解答・解説】\n${this.dom.quizAnswerOutput.innerText}`;
      const text = `${problem}${hint}${answer}`;

      if (text) {
        navigator.clipboard.writeText(text)
          .then(() => this.showAlert("quiz", "success", "問題・ヒント・解答全体をコピーしました！"))
          .catch(() => this.showAlert("quiz", "danger", "コピーに失敗しました。"));
      }
    });

    // 段階的表示の制御
    this.dom.btnShowHint.addEventListener("click", () => {
      this.dom.quizHintOutput.style.display = "block";
      this.dom.btnShowHint.style.display = "none";
      if (this.dom.btnQuizCopyHint) this.dom.btnQuizCopyHint.style.display = "inline-flex";
    });

    this.dom.btnShowAnswer.addEventListener("click", () => {
      this.revealQuizAnswer();
    });
  }
}
