import http.server
import socketserver
import os
import sys

# 開発用サーバーのポート番号
PORT = 5173

class SafeHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def list_directory(self, path):
        self.send_error(403, 'Directory listing disabled')
        return None

# Windows環境でのJavaScript (ES Modules) のMIMEタイプ問題を回避するための明示的定義
SafeHTTPRequestHandler.extensions_map.update({
    '.js': 'application/javascript',
    '.mjs': 'application/javascript',
    '.css': 'text/css',
    '.html': 'text/html',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.json': 'application/json'
})

def main():
    # スクリプトがあるディレクトリをカレントディレクトリに設定
    script_dir = os.path.dirname(os.path.abspath(__file__))
    os.chdir(script_dir)
    
    print("--------------------------------------------------")
    print("  ローカルLLM プログラミング学習支援 Webサーバー")
    print("--------------------------------------------------")
    print(f" サーバーを起動しています: http://localhost:{PORT}")
    print(" 停止するには Ctrl+C を押してください。")
    print("--------------------------------------------------")

    try:
        with socketserver.TCPServer(("127.0.0.1", PORT), SafeHTTPRequestHandler) as httpd:
            httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nサーバーを停止しました。")
        sys.exit(0)
    except Exception as e:
        print(f"\nエラーが発生しました: {e}")
        sys.exit(1)

if __name__ == "__main__":
    main()
