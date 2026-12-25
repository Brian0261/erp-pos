param(
    [Parameter(Mandatory = $true)]
    [string] $WebJar
)

$ErrorActionPreference = 'Stop'
$webArtifact = (Resolve-Path -LiteralPath $WebJar).Path
$backend = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$work = Join-Path $backend ('target/credential-maintenance-' + [guid]::NewGuid().ToString('N'))
$bundle = Join-Path $work 'bundle'
$classes = Join-Path $work 'classes'
New-Item -ItemType Directory -Path $classes, (Join-Path $bundle 'lib') | Out-Null

function Assert-Exit {
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo construir el ejecutor de mantenimiento.' }
}

Push-Location -LiteralPath $work
try {
    $listing = @(& jar tf $webArtifact)
    Assert-Exit
    $deps = @($listing | Where-Object { $_ -match '^BOOT-INF/lib/(bcprov-jdk18on|spring-security-crypto|commons-logging|postgresql)-[\w.-]+\.jar$' })
    if ($deps.Count -ne 4) { throw 'Dependencias de mantenimiento inesperadas.' }
    $shared = @($listing | Where-Object {
        $_ -match '^BOOT-INF/classes/(security/password-blocklist\.(sha256|LICENSE)|com/erppos/backend/erp/security/(application/password/PasswordPolicy|infrastructure/credential/MixedPasswordEncoder)(\$[^/]+)?\.class)$'
    })
    if ($shared.Count -ne 8) { throw 'Clases compartidas de mantenimiento inesperadas.' }
    & jar xf $webArtifact @deps @shared
    Assert-Exit
    foreach ($dep in $deps) { Copy-Item -LiteralPath $dep -Destination (Join-Path $bundle 'lib') }
    $libraryFiles = @($deps | ForEach-Object { Split-Path -Leaf $_ })
    $compileClasspath = (Join-Path $work 'BOOT-INF/classes') + [IO.Path]::PathSeparator + (Join-Path $bundle 'lib/*')
    & javac --release 17 -encoding UTF-8 -classpath $compileClasspath -d $classes (Join-Path $PSScriptRoot 'src/CredentialMaintenance.java')
    Assert-Exit
    Copy-Item -LiteralPath 'BOOT-INF/classes/com', 'BOOT-INF/classes/security' -Destination $classes -Recurse
    $entries = @('Manifest-Version: 1.0', 'Main-Class: CredentialMaintenance',
        ('Class-Path: lib/' + $libraryFiles[0]))
    $entries += @($libraryFiles | Select-Object -Skip 1 | ForEach-Object { '  lib/' + $_ })
    $entries += ''
    $manifest = Join-Path $work 'maintenance.mf'
    [IO.File]::WriteAllLines($manifest, $entries, [Text.UTF8Encoding]::new($false))
    & jar cfm (Join-Path $bundle 'credential-maintenance.jar') $manifest -C $classes .
    Assert-Exit
    Write-Output $bundle
} finally {
    Pop-Location
}
