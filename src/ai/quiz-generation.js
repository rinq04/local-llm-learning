import { checkAvailability, createSession, executePrompt, destroySession } from "./prompt-api-service.js";
import { getQuizSystemPrompt, buildQuizPrompt } from "../prompts.js";
import { verifyQuiz } from "./quiz-verifier.js";

export class QuizCheckError extends Error {}

// 1問につき生成・チェックを各1回行う。環境エラーと内容の不合格を区別する。
export async function generateAIQuiz({ language, label, level, scope, signal, onChecking, previousFailure }, services = {}) {
  const api = { checkAvailability, createSession, executePrompt, destroySession, verifyQuiz, ...services };
  if (!["python", "php", "javascript"].includes(language) || !["初級", "中級"].includes(level)) {
    throw new Error("対応する言語と学習レベルを選択してください。");
  }
  const ensureActive = () => { if (signal?.aborted) throw new DOMException("生成を中断しました。", "AbortError"); };
  ensureActive();
  const availability = await api.checkAvailability();
  ensureActive();
  if (availability !== "available") {
    throw new Error(availability === "downloadable"
      ? "AIモデルのダウンロードが必要です。画面右上の接続ステータスからダウンロードしてください。"
      : "この環境ではAIを利用できません。ChromeのPrompt APIとモデルの設定を確認してください。");
  }
  let session;
  let released = false;
  const release = () => {
    if (session && !released) { released = true; api.destroySession(session); }
  };
  try {
    const systemPrompt = getQuizSystemPrompt();
    session = await api.createSession({ systemPrompt, responseConstraint: { type: "json" } });
    ensureActive();
    signal?.addEventListener("abort", release, { once: true });
    const prompt = buildQuizPrompt(label, level, scope, previousFailure);
    const raw = await api.executePrompt(session, session.__hasSystemPrompt ? prompt : `${systemPrompt}\n\n${prompt}`, signal);
    ensureActive();
    onChecking?.();
    const result = await api.verifyQuiz(raw, language, { scope, signal });
    ensureActive();
    if (!result.isValid) throw new QuizCheckError(`問題のチェックに失敗しました: ${result.reason}`);
    if (language === "python" && !result.verifiedByExecution) {
      if (result.notes?.some(note => /対応しない構文|外部入出力|動的実行/.test(note))) {
        throw new QuizCheckError("実行環境で扱えないコードです。単純な関数を作成してください。");
      }
      throw new Error("Pythonの実行確認を完了できませんでした。通信状況や実行環境を確認してください。");
    }
    return result;
  } finally {
    signal?.removeEventListener("abort", release);
    release();
  }
}

function waitForRetry(signal, delayMs) {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(new DOMException("生成を中断しました。", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, delayMs);
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
  });
}

// 内容が不合格の場合だけ、新しいセッションで成功まで続ける。中止は常に優先する。
export async function generateAIQuizUntilValid(options, services = {}) {
  let attempt = 0, previousFailure;
  while (!options.signal?.aborted) {
    attempt++;
    options.onAttempt?.(attempt);
    try {
      return await generateAIQuiz({ ...options, previousFailure,
        onChecking: () => options.onChecking?.(attempt) }, services);
    } catch (error) {
      if (options.signal?.aborted || !(error instanceof QuizCheckError)) throw error;
      previousFailure = error.message;
      options.onRetry?.(attempt, previousFailure);
      await waitForRetry(options.signal, 500);
    }
  }
  throw new DOMException("生成を中断しました。", "AbortError");
}
