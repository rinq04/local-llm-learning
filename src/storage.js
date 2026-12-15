/**
 * storage.js
 * 選択されたプログラミング言語などの状態をlocalStorageに保持・復元するモジュール
 */

const STORAGE_KEY = "local_llm_tutor_lang";

/**
 * 最後に選択した言語を取得します。
 * 保存されていない場合はデフォルト値（"python"）を返します。
 * @returns {string} 言語名
 */
export function getSavedLanguage() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return ["python", "php", "javascript"].includes(saved) ? saved : "python";
  } catch (error) {
    console.error("localStorageの読み込みに失敗しました:", error);
    return "python";
  }
}

/**
 * 選択した言語をlocalStorageに保存します。
 * @param {string} lang 言語名
 */
export function saveLanguage(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch (error) {
    console.error("localStorageへの保存に失敗しました:", error);
  }
}
