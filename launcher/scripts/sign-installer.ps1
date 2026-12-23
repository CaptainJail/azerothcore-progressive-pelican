param(
    [Parameter(Mandatory = $true)]
    [string]$InstallerPath
)

if (-not (Test-Path -LiteralPath $InstallerPath)) {
    throw "No existe el instalador: $InstallerPath"
}

$signtool = (Get-Command signtool.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
if (-not $signtool) {
    $signtool = Get-ChildItem -LiteralPath "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -File -Filter 'signtool.exe' -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\' } |
        Sort-Object FullName -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}

if (-not $signtool) {
    Write-Warning 'No se encontró signtool.exe. Instala Windows SDK Signing Tools para firmar instaladores.'
    exit 0
}

if ($env:FORJA_SIGN_CERT_THUMBPRINT) {
    & $signtool sign /sha1 $env:FORJA_SIGN_CERT_THUMBPRINT /fd SHA256 /tr 'http://timestamp.digicert.com' /td SHA256 $InstallerPath
    if ($LASTEXITCODE -ne 0) { throw 'signtool falló al firmar con el certificado del almacén.' }
    Write-Host 'Instalador firmado con Authenticode.'
} elseif ($env:FORJA_SIGN_PFX) {
    $password = $env:FORJA_SIGN_PFX_PASSWORD
    & $signtool sign /f $env:FORJA_SIGN_PFX /p $password /fd SHA256 /tr 'http://timestamp.digicert.com' /td SHA256 $InstallerPath
    if ($LASTEXITCODE -ne 0) { throw 'signtool falló al firmar con el PFX.' }
    Write-Host 'Instalador firmado con Authenticode.'
} else {
    Write-Warning 'Sin certificado Authenticode configurado. Define FORJA_SIGN_CERT_THUMBPRINT o FORJA_SIGN_PFX; el instalador sigue sin firmar para SmartScreen.'
}
