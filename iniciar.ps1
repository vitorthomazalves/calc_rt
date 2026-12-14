# Sobe a calculadora oficial da Receita (API Java, porta 8080) e a interface Web (porta 3000).
# Uso: clique duas vezes em iniciar.cmd, ou rode .\iniciar.ps1 no PowerShell.

$ErrorActionPreference = 'Stop'
$raiz = $PSScriptRoot
$calc = Join-Path $raiz 'calculadora'
$jdk = Join-Path $raiz 'jdk'
$java = Join-Path $jdk 'bin\java.exe'
$jar = Join-Path $calc 'target\api-regime-geral.jar'
$banco = Join-Path $calc 'calculadora\db\calculadora-pro.db'
$urlApi = 'http://localhost:8080/api/calculadora/dados-abertos/versao'

function Test-Api {
    try { Invoke-WebRequest $urlApi -UseBasicParsing -TimeoutSec 3 | Out-Null; return $true } catch { return $false }
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js não encontrado. Instale o Node 18 ou superior.' }

# Java 25: usa o JDK portátil em .\jdk se existir; senão, o Java do sistema.
if (Test-Path $java) {
    $env:JAVA_HOME = $jdk
    $env:PATH = "$jdk\bin;$env:PATH"
} else {
    $cmdJava = Get-Command java -ErrorAction SilentlyContinue
    if (-not $cmdJava) { throw 'Java 25 não encontrado. Instale o JDK 25 ou extraia um JDK 25 portátil na pasta .\jdk (ex.: Eclipse Temurin).' }
    $java = $cmdJava.Source
    $versao = (& $java -XshowSettings:properties -version 2>&1 | Select-String 'java.specification.version' | ForEach-Object { ($_ -split '=')[1].Trim() })
    if ([int]$versao -lt 25) { throw "A calculadora exige Java 25; o Java do sistema é $versao. Extraia um JDK 25 portátil na pasta .\jdk." }
}

# Baixa a calculadora oficial da Receita na primeira vez.
if (-not (Test-Path $calc)) {
    Write-Host 'Baixando a calculadora oficial da Receita (primeira vez)...' -ForegroundColor Cyan
    git clone --depth 1 https://github.com/ReceitaFederal/calculadora-rtc-regime-regular.git $calc
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao clonar a calculadora da Receita.' }
}

if (-not (Test-Path $banco)) {
    Write-Host 'Gerando o banco de dados da calculadora (primeira vez)...' -ForegroundColor Cyan
    New-Item -ItemType Directory -Force (Split-Path $banco) | Out-Null
    Push-Location $calc
    try { & .\mvnw.cmd flyway:migrate '-Dflyway.configFiles=flyway\flyway-pro.conf' --batch-mode --errors } finally { Pop-Location }
}

if (-not (Test-Path $jar)) {
    Write-Host 'Compilando a calculadora (primeira vez)...' -ForegroundColor Cyan
    Push-Location $calc
    try { & .\mvnw.cmd clean package -DskipTests --batch-mode } finally { Pop-Location }
}

if (Test-Api) {
    Write-Host 'API da calculadora já está no ar.' -ForegroundColor Green
} else {
    Write-Host 'Subindo a API da calculadora (porta 8080)...' -ForegroundColor Cyan
    $log = Join-Path $raiz 'calculadora-api.log'
    # O Java 25 no Windows cria um socket interno na pasta TEMP e, em alguns PCs, isso falha
    # ("Unable to establish loopback connection"). Por isso usamos uma pasta do próprio projeto.
    $tmp = Join-Path $raiz 'tmp'
    New-Item -ItemType Directory -Force $tmp | Out-Null
    Start-Process -FilePath $java -WorkingDirectory $calc -WindowStyle Hidden `
        -ArgumentList "`"-Djdk.net.unixdomain.tmpdir=$tmp`"", '-Dspring.profiles.active=offline', '-jar', "`"$jar`"" `
        -RedirectStandardOutput $log -RedirectStandardError "$log.err"
    Write-Host 'Aguardando a API responder (pode levar alguns minutos)...'
    $limite = (Get-Date).AddSeconds(600)
    while (-not (Test-Api)) {
        if ((Get-Date) -gt $limite) { throw "A API não respondeu em 10 minutos. Veja o log: $log" }
        Start-Sleep -Seconds 2
    }
    Write-Host 'API no ar.' -ForegroundColor Green
}

Write-Host 'Abrindo a interface em http://localhost:3000 (feche esta janela para parar a interface).' -ForegroundColor Green
Start-Process 'http://localhost:3000'
node (Join-Path $raiz 'server.mjs')
