# Para a API da calculadora (o java.exe do JDK portátil desta pasta) e a interface Web.
$jdk = Join-Path $PSScriptRoot 'jdk\bin\java.exe'
Get-Process java -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $jdk } | Stop-Process -Force -Confirm:$false
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine -like '*calculadora-rtc-web*server.mjs*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false }
Write-Host 'Calculadora parada.'
