// 型・文字列内の空白を保持し、オブジェクトのキー順だけを無視する。
export function compareOutputs(actual, expected) {
  if (actual === expected) return true;
  if (actual === null || expected === null || typeof actual !== typeof expected) return false;
  if (Array.isArray(actual) || Array.isArray(expected)) {
    return Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length && actual.every((v, i) => compareOutputs(v, expected[i]));
  }
  if (typeof actual === "object") {
    const keys = Object.keys(actual).sort();
    return compareOutputs(keys, Object.keys(expected).sort()) && keys.every(k => compareOutputs(actual[k], expected[k]));
  }
  return false;
}
