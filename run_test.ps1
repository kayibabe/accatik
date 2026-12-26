set +m
node --import tsx --test src\App.dom.test.tsx > test.log 2>&1 &
PID=$!
Start-Sleep 120
if (Test-Path "test.log") {
  $lines = Get-Content "test.log" | Select-Object -Last 10
  Write-Output $lines
  Remove-Item "test.log" -Force
}
kill $PID 2>$null