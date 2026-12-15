import { PYTHON_RUNNER } from "./python-runner-source.js";

// 初期化待ちとコード実行時間を分ける。結果を推測する代替エミュレータは使わない。
export const PYTHON_WORKER_SOURCE = `
let pyodide;
self.onmessage = async ({ data }) => {
  try {
    importScripts("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js");
    pyodide = await loadPyodide({ indexURL: "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/" });
    self.postMessage({ type: "ready" });
  } catch (error) {
    self.postMessage({ type: "unavailable", reason: "Python実行環境の読み込みに失敗しました: " + error.message });
    return;
  }
  try {
    pyodide.globals.set("payload_json", JSON.stringify(data));
    const source = ${JSON.stringify(PYTHON_RUNNER)} + '\\njson.dumps(run_suite(json.loads(payload_json)), ensure_ascii=False, allow_nan=False)';
    const result = await pyodide.runPythonAsync(source);
    self.postMessage({ type: "result", ...JSON.parse(result) });
  } catch (error) {
    self.postMessage({ type: "result", status: "failed", reason: error.message });
  }
};`;

export function runPythonSuite(payload, { signal, startupTimeoutMs = 45000, executionTimeoutMs = 3000 } = {}) {
  return new Promise(resolve => {
    let worker, url, timer, settled = false, ready = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker?.terminate();
      if (url) URL.revokeObjectURL(url);
      signal?.removeEventListener("abort", abort);
      resolve(result);
    };
    const abort = () => finish({ status: "aborted", reason: "検証を中断しました。" });
    if (signal?.aborted) return abort();
    try {
      url = URL.createObjectURL(new Blob([PYTHON_WORKER_SOURCE], { type: "application/javascript" }));
      worker = new Worker(url);
      signal?.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => finish({ status: "unavailable", reason: "Python実行環境の準備がタイムアウトしました。" }), startupTimeoutMs);
      worker.onmessage = ({ data }) => {
        if (settled) return;
        if (data.type === "ready") {
          ready = true;
          clearTimeout(timer);
          timer = setTimeout(() => finish({ status: "failed", reason: "解答コードの実行がタイムアウトしました。" }), executionTimeoutMs);
        } else if (data.type === "unavailable") {
          finish({ status: "unavailable", reason: data.reason });
        } else if (data.type === "result") {
          finish(data);
        }
      };
      worker.onerror = () => finish({ status: ready ? "failed" : "unavailable", reason: "Python Workerの起動・通信に失敗しました。" });
      worker.postMessage(payload);
    } catch (error) {
      finish({ status: "unavailable", reason: `Python Workerを利用できません: ${error.message}` });
    }
  });
}
