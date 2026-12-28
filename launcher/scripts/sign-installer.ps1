param(
    [Parameter(Mandatory = $true)]
    [string]$InstallerPath
)

if (-not (Test-Path -LiteralPath $InstallerPath)) {
    throw "No existe el instalador: $InstallerPath"
}

if (-not $env:FORJA_SIGN_CERT_THUMBPRINT -and -not $env:FORJA_SIGN_PFX) {
    Write-Warning 'Sin certificado Authenticode configurado. Define FORJA_SIGN_CERT_THUMBPRINT o FORJA_SIGN_PFX; el instalador sigue sin firmar para SmartScreen.'
    exit 0
}

if ($env:FORJA_SIGN_PFX -and -not $env:FORJA_SIGN_PFX_PASSWORD) {
    throw 'Define FORJA_SIGN_PFX_PASSWORD para el PFX (mejor vía variable de entorno, no como argumento).'
}

$signtool = (Get-Command signtool.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
if (-not $signtool) {
    $signtool = Get-ChildItem -LiteralPath "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -File -Filter 'signtool.exe' -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\' } |
        Sort-Object FullName -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}

if (-not $signtool) {
    Write-Error 'No se encontró signtool.exe. Instala Windows SDK Signing Tools para firmar instaladores.'
    exit 1
}

function Invoke-Sign([string]$thumbprint) {
    & $signtool sign /sha1 $thumbprint /fd SHA256 /tr 'http://timestamp.digicert.com' /td SHA256 $InstallerPath
    if ($LASTEXITCODE -ne 0) { throw 'signtool falló al firmar el instalador.' }
}

if ($env:FORJA_SIGN_CERT_THUMBPRINT) {
    Invoke-Sign $env:FORJA_SIGN_CERT_THUMBPRINT
} else {
    # El PFX se importa temporalmente al almacén del usuario para no pasar la contraseña por la línea de comandos.
    $secure = ConvertTo-SecureString $env:FORJA_SIGN_PFX_PASSWORD -AsPlainText -Force
    $imported = Import-PfxCertificate -FilePath $env:FORJA_SIGN_PFX -CertStoreLocation 'Cert:\CurrentUser\My' -Password $secure
    try {
        Invoke-Sign $imported.Thumbprint
    } finally {
        Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($imported.Thumbprint)" -Force -ErrorAction SilentlyContinue
    }
}
Write-Host 'Instalador firmado con Authenticode.'
