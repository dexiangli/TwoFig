@echo off
cd /d "%~dp0"
echo TwoFig - http://127.0.0.1:8789/ - Keep this window open while editing.
powershell.exe -NoProfile -Command "$nodes=@((Get-Command node.exe -ErrorAction SilentlyContinue).Source); $nodes+=@(Get-AppxPackage 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' }); foreach($node in $nodes){ if($node -and (Test-Path -LiteralPath $node) -and [int](& $node -p 'parseInt(process.versions.node)') -ge 24){ if($env:TWOFIG_NO_BROWSER){ & $node serve.mjs }else{ & $node serve.mjs --open }; exit $LASTEXITCODE } }; Write-Error 'TwoFig requires Node.js 24+'; exit 1"
if errorlevel 1 pause
