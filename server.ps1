# 公開するフォルダ
$root = $PSScriptRoot # このスクリプトがあるフォルダ
# $root = (Get-Location).Path
$rootFull = [IO.Path]::GetFullPath($root).TrimEnd('\')

# HTTPリスナーを作成してポート8000で待ち受ける
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:8000/")
$listener.Start()
Start-Process "http://localhost:8000/"
Write-Host "Serving $root at http://localhost:8000/  (Ctrl+C to stop)"

# レスポンスを返す共通関数
function Send-Response($ctx, [byte[]]$bytes, $type, $status = 200) {
  $ctx.Response.StatusCode = $status
  $ctx.Response.ContentType = $type
  $ctx.Response.ContentLength64 = $bytes.Length
  $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  $ctx.Response.Close()
}

# 拡張子からContent-Typeを決める
function Get-MimeType($file) {
  switch ([IO.Path]::GetExtension($file).ToLower()) {
    '.html' { 'text/html; charset=utf-8' }
    '.htm'  { 'text/html; charset=utf-8' }
    '.css'  { 'text/css; charset=utf-8' }
    '.js'   { 'application/javascript; charset=utf-8' }
    '.json' { 'application/json; charset=utf-8' }
    '.txt'  { 'text/plain; charset=utf-8' }
    '.png'  { 'image/png' }
    '.jpg'  { 'image/jpeg' }
    '.gif'  { 'image/gif' }
    '.svg'  { 'image/svg+xml' }
    '.ico'  { 'image/x-icon' }
    '.pdf'  { 'application/pdf' }
    default { 'application/octet-stream' }
  }
}

# フォルダ一覧のHTMLを作る
function Get-IndexHtml($dir, $urlPath) {
  $enc = [System.Net.WebUtility]
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append("<!DOCTYPE html><html><head><meta charset='utf-8'>")
  [void]$sb.Append("<title>Index of $($enc::HtmlEncode($urlPath))</title>")
  [void]$sb.Append("<style>body{font-family:sans-serif;margin:2em}td{padding:2px 16px 2px 0}</style></head><body>")
  [void]$sb.Append("<h1>Index of $($enc::HtmlEncode($urlPath))</h1><table>")
  if ($urlPath -ne '/') {
    [void]$sb.Append("<tr><td><a href='../'>../</a></td><td></td><td></td></tr>")
  }
  $items = Get-ChildItem -LiteralPath $dir | Sort-Object @{Expression={ -not $_.PSIsContainer }}, Name
  foreach ($item in $items) {
    $href = [uri]::EscapeDataString($item.Name)
    $label = $enc::HtmlEncode($item.Name)
    if ($item.PSIsContainer) {
      $href += '/'; $label += '/'; $size = ''
    } else {
      $size = '{0:N0} bytes' -f $item.Length
    }
    $date = $item.LastWriteTime.ToString('yyyy-MM-dd HH:mm')
    [void]$sb.Append("<tr><td><a href='$href'>$label</a></td><td>$date</td><td align='right'>$size</td></tr>")
  }
  [void]$sb.Append("</table></body></html>")
  return $sb.ToString()
}

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    try {
      $urlPath = $ctx.Request.Url.LocalPath
      $target = [IO.Path]::GetFullPath((Join-Path $root $urlPath.TrimStart('/')))

      # 公開フォルダの外へ出るアクセス（..など）を拒否
      $inside = ($target.TrimEnd('\') -eq $rootFull) -or
                $target.StartsWith($rootFull + '\', [StringComparison]::OrdinalIgnoreCase)
      if (-not $inside) {
        Send-Response $ctx ([Text.Encoding]::UTF8.GetBytes('403 Forbidden')) 'text/plain' 403
        continue
      }

      if (Test-Path -LiteralPath $target -PathType Container) {
        # 末尾に / が無ければ付けてリダイレクト（相対リンクを正しく動かすため）
        if (-not $urlPath.EndsWith('/')) {
          $ctx.Response.Redirect($ctx.Request.RawUrl.Split('?')[0] + '/')
          $ctx.Response.Close()
          continue
        }
        $index = Join-Path $target 'index.html'
        if (Test-Path -LiteralPath $index -PathType Leaf) {
          # index.html があればそれを表示
          $bytes = [IO.File]::ReadAllBytes($index)
          Send-Response $ctx $bytes (Get-MimeType $index)
        } else {
          # 無ければフォルダ一覧を表示
          $html = Get-IndexHtml $target $urlPath
          Send-Response $ctx ([Text.Encoding]::UTF8.GetBytes($html)) 'text/html; charset=utf-8'
        }
      }
      elseif (Test-Path -LiteralPath $target -PathType Leaf) {
        $bytes = [IO.File]::ReadAllBytes($target)
        Send-Response $ctx $bytes (Get-MimeType $target)
      }
      else {
        Send-Response $ctx ([Text.Encoding]::UTF8.GetBytes('404 Not Found')) 'text/plain' 404
      }
    }
    catch {
      # 1リクエストのエラーでサーバー全体が止まらないようにする
      Write-Host "Error: $($_.Exception.Message)"
      try { $ctx.Response.Abort() } catch {}
    }
  }
}
finally { $listener.Stop() }
