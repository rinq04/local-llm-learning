/** ブラウザのPyodideと回帰テストのCPythonで共用する実際の実行・AST検査。 */
export const PYTHON_RUNNER = String.raw`
import ast, builtins, copy, json, sys

def run_suite(payload):
    try:
        tree = ast.parse(payload["code"], filename="<answer>")
        name = payload["functionName"]
        functions = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == name]
        if len(functions) != 1:
            return {"status": "failed", "reason": "対象の関数定義が一意に見つかりません。"}
        target = functions[0]

        # ネットワーク・ファイル・任意import等を使う問題は実行対象にしない。
        # これは学習用の制限であり、悪意あるコードに対するセキュリティ境界ではない。
        allowed = {k: getattr(builtins, k) for k in (
            "abs", "all", "any", "bool", "dict", "enumerate", "filter", "float", "int",
            "isinstance", "len", "list", "map", "max", "min", "range", "reversed",
            "round", "set", "sorted", "str", "sum", "tuple", "zip", "ValueError", "TypeError"
        )}
        forbidden = (ast.Import, ast.ImportFrom, ast.Global, ast.Nonlocal, ast.ClassDef,
                     ast.AsyncFunctionDef, ast.With, ast.AsyncWith)
        for n in ast.walk(tree):
            if isinstance(n, forbidden) or (isinstance(n, ast.Attribute) and n.attr.startswith("_")):
                return {"status": "unsupported", "reason": "実行環境が対応しない構文・属性（import、クラス等）を含みます。"}
            if isinstance(n, ast.Name) and (n.id.startswith("__") or n.id in ("eval", "exec", "open", "compile", "globals", "locals", "getattr", "setattr", "print", "input")):
                return {"status": "unsupported", "reason": "外部入出力や動的実行を含むため、実行確認を省略しました。"}
        # モジュール直下は関数定義だけに限定。デコレータ・デフォルト引数等も対象外。
        if any(not isinstance(n, ast.FunctionDef) for n in tree.body) or any(
            n.decorator_list or n.args.defaults or n.args.kw_defaults or
            n.returns or any(a.annotation for a in n.args.args + n.args.kwonlyargs + n.args.posonlyargs)
            for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)
        ):
            return {"status": "unsupported", "reason": "実行対象はデコレータ等を持たない単純な関数定義のみです。"}

        required = payload.get("required", [])
        # 別関数・入れ子関数・文字列・コメント中の構文を数えない。
        nodes = []
        def collect(node):
            nodes.append(node)
            for child in ast.iter_child_nodes(node):
                if not isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                    collect(child)
        for stmt in target.body:
            if not isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
                collect(stmt)
        kinds = {"for": ast.For, "while": ast.While, "if": ast.If}
        for requirement in required:
            if requirement in kinds and not any(isinstance(n, kinds[requirement]) for n in nodes):
                return {"status": "failed", "reason": requirement + " 文が対象関数内にありません（内包表記はfor文に含めません）。"}

        def execute(module, cases, trace=False):
            results, lines = [], set()
            compiled = compile(module, "<answer>", "exec")
            def tracer(frame, event, arg):
                if event == "line" and frame.f_code.co_filename == "<answer>" and frame.f_code.co_name == name:
                    lines.add(frame.f_lineno)
                return tracer
            for case in cases:
                namespace = {"__builtins__": dict(allowed)}
                try:
                    if trace:
                        sys.settrace(tracer)
                    exec(compiled, namespace)
                    value = namespace[name](*copy.deepcopy(case["args"]))
                    # JSONにできない値・NaN・無限大は未対応。型も保持する。
                    results.append({"ok": True, "value": json.loads(json.dumps(value, ensure_ascii=False, allow_nan=False)),
                                    "pythonType": type(value).__name__})
                except BaseException as error:
                    results.append({"ok": False, "error": type(error).__name__ + ": " + str(error)})
                finally:
                    sys.settrace(None)
            return results, lines

        results, lines = execute(tree, payload["cases"], trace=True)
        for requirement in required:
            if requirement not in kinds:
                continue
            matching = [n for n in nodes if isinstance(n, kinds[requirement])]
            if not any(n.lineno in lines for n in matching):
                return {"status": "failed", "reason": requirement + " 文がテスト中に実行されませんでした。"}

            # 飾りのループ等を検出する補助検査。対象構文を除いて結果が同じなら不合格。
            # テスト集合上の依存性チェックであり、意味的な正当性の証明ではない。
            mutant = copy.deepcopy(tree)
            mutant_target = next(n for n in mutant.body if isinstance(n, ast.FunctionDef) and n.name == name)
            class RemoveConstruct(ast.NodeTransformer):
                def visit(self, node):
                    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                        return node
                    if isinstance(node, kinds[requirement]):
                        return ast.copy_location(ast.Pass(), node)
                    return super().visit(node)
            mutant_target.body = [RemoveConstruct().visit(n) for n in mutant_target.body]
            ast.fix_missing_locations(mutant)
            changed, _ = execute(mutant, payload["cases"])
            if changed == results:
                return {"status": "failed", "reason": requirement + " 文を除いても全テスト結果が同じです。結果の計算に使ってください。"}
        return {"status": "completed", "results": results, "scopeChecked": required}
    except BaseException as error:
        return {"status": "failed", "reason": type(error).__name__ + ": " + str(error)}
`;
