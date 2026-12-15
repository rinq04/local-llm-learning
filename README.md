# LocalLLMLearning

Chrome 内蔵のローカル LLM（Gemini Nano）を活用したプログラミング学習支援 Web アプリです。外部の生成 AI API や API キーを使用せず、初心者向けの問題生成・コード解説を実現することを目的としています。

## スクリーンショット

![ホーム画面](docs/screenshots/home.png)

![練習問題の設定画面](docs/screenshots/quiz-settings.png)

![コード解説の模擬表示](docs/screenshots/mock-explanation.png)

画像はアプリの HTML・CSS・JavaScript を Chromium で描画したものです。撮影環境では Gemini Nano が利用できないため、非対応ステータスと模擬解説が表示されています。外部フォントは取得せず、Markdown パーサーは撮影用のローカル版を使用しました。

## 主な機能

- **練習問題の生成**：Python・JavaScript・PHP の初級／中級向けに、指定した学習範囲に応じた四択問題を生成。ヒント・解答・解説を段階的に表示します。
- **コード解説**：入力したコードの概要、重要な処理、改善点などを日本語で説明します。
- **問題の自動検証**：生成結果の形式を確認し、Python の対応問題では実行結果や独立した正解判定、学習範囲を検査します。不合格の場合は再生成し、中断も可能です。
- **モックモード**：Prompt API 非対応環境ではコード解説の模擬表示のみ利用できます。練習問題は生成しません。

## 使用技術

| 技術 | 用途 |
| --- | --- |
| HTML / CSS / JavaScript (ES Modules) | UI・アプリケーション処理 |
| Chrome Prompt API / Gemini Nano | 端末内での AI 推論 |
| marked.js（CDN） | Markdown の表示 |
| Pyodide 0.26.4 / Web Worker | Python 解答コードの実行・検証 |
| Python 3 / Vite 5 / PowerShell | ローカル開発サーバー（選択式） |
| Node.js / CPython | 回帰テスト |

## 起動方法

リポジトリをクローンするか、GitHub の **Code → Download ZIP** から取得・展開してください。以下はすべてプロジェクトのルートディレクトリで実行します。

### A. Python（Node.js 不要）

Python 3 が必要です。Windows では次を実行します。

```sh
python server.py
```

macOS / Linux では、環境に応じて `python3 server.py` を実行してください。

Chrome で <http://127.0.0.1:5173/> を開きます。終了は `Ctrl+C` です。

### B. Node.js / Vite

Node.js 22 など、Vite 5 に対応する Node.js を用意してください。

```sh
npm install
npm run dev
```

表示されたローカル URL を Chrome で開いてください。ビルドは `npm run build`、ビルド結果の確認は `npm run preview` です。

### C. Windows（PowerShell）

`start-server.bat` を実行すると、同梱の PowerShell サーバーを起動して <http://localhost:8000/> を開きます。内容を確認した信頼できるファイルだけを実行してください。

## AI の動作環境

Chrome の Prompt API と Gemini Nano に対応する PC が必要です。対応状況は Chrome のバージョン・OS・ハードウェア・モデルの取得状況によって異なります。画面右上のステータスから確認できます。

- [Chrome 公式: Prompt API](https://developer.chrome.com/docs/ai/prompt-api)
- [Chrome 公式: Built-in AI](https://developer.chrome.com/docs/ai/built-in)

モデルの初回取得、marked.js・Google Fonts・Pyodide の取得にはインターネット接続が必要です。AI 推論は端末内で行いますが、完全オフラインでの動作を保証するものではありません。外部の生成 AI API に入力コードを送信する処理は実装していません。

## 問題生成と検証

1. 言語・レベル・学習範囲をもとに Prompt API へ問題生成を依頼する。
2. 構造化された結果を解析し、問題の形式をチェックする。
3. Python の対応問題では Pyodide を用いてコードを実行し、期待値や学習範囲を確認する。
4. 不合格の問題は再生成し、利用者が停止できるようにする。
5. テスト入力・期待値から重複しない選択肢を作り、正解位置をシャッフルする。

独立した正解判定は `count_char_v1`（文字の出現回数）、`parity_v1`（偶奇）、`sum_list_v1`（合計）、`max_list_v1`（最大値）に対応します。自由形式の問題は AI 由来の期待値との照合に限られ、PHP・JavaScript の実行検証は未対応です。検証状況を画面に表示します。

Python の学習範囲は AST を用いた構文の存在確認・実行確認・構文除去による結果の変化で検査します。対象は `for`、`while`、`if`、関数およびその組み合わせです。詳細は [検証仕様](docs/verification.md) を参照してください。

## ディレクトリ構成

```text
LocalLLMLearning/
├── .gitignore
├── index.html
├── package.json
├── README.md
├── server.py
├── server.ps1
├── start-server.bat
├── docs/
│   ├── screenshots/
│   └── verification.md
├── src/
│   ├── main.js             # 初期化・状態管理
│   ├── ui.js               # UI・Markdown 表示
│   ├── styles.css          # スタイル
│   ├── prompts.js          # AI プロンプト
│   ├── storage.js          # 言語設定の保存
│   └── ai/                 # AI 接続・問題生成・検証・実行
└── tests/                  # 回帰テスト・ブラウザ確認用テスト
```

## テスト

Node.js 22 と Python 3（3.8 以降）が必要です。テスト自体は npm パッケージの追加インストールなしで実行できます。

```sh
npm test
```

Python の実行ファイルを変更したい場合は、環境変数 `TEST_PYTHON` を設定してください。Markdown の安全な表示についてはローカルサーバー起動後に `/tests/browser-sanitizer.html` を Chrome で開いて確認できます。

## 制限事項・安全性

- Gemini Nano の生成内容や説明には誤りが含まれることがあります。有限のテストに合格しても全入力での正しさは保証されません。
- Python の検証は単純な関数に限定されます。クラス、任意の import、外部入出力などには対応していません。
- Web Worker と Python の構文制限は、悪意あるコードを完全に隔離するセキュリティ境界ではありません。信頼できないコードを実行する用途には使用しないでください。
- AI 生成 Markdown は許可した HTML 要素のみを再構築し、属性・外部画像・実行可能な要素を除外します。リンクは文字として表示されます。
- 本アプリはローカル利用を想定しています。公開サーバーへの設置には別途セキュリティ検討が必要です。

## ライセンス

現時点では明示的なオープンソースライセンスを付与していません。第三者ライブラリにはそれぞれのライセンスが適用されます。

## github pages

[ここをクリックすると、オンラインで見れます](https://rinq04.github.io/local-llm-learning/)

