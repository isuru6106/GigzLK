$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
$fixture = Join-Path ([IO.Path]::GetTempPath()) ("gigzlk-completion-" + [guid]::NewGuid() + ".json")
$variables = @(
    'MEMBER3_COMPLETION_FIXTURE',
    'SPRING_DATASOURCE_URL',
    'SPRING_DATASOURCE_USERNAME',
    'SPRING_DATASOURCE_PASSWORD',
    'DATABASE_URL'
)
$previous = @{}
foreach ($name in $variables) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

try {
    $passwordEntry = Get-Content -LiteralPath "$repo/infrastructure/docker/.env" |
        Where-Object { $_ -match '^OPERATIONS_DB_PASSWORD=' } |
        Select-Object -First 1
    if (!$passwordEntry) { throw 'Operations test database password is missing from the local Docker .env' }

    $env:MEMBER3_COMPLETION_FIXTURE = $fixture
    $env:SPRING_DATASOURCE_URL = 'jdbc:postgresql://127.0.0.1:5433/gigzlk_operations_test'
    $env:SPRING_DATASOURCE_USERNAME = 'gigzlk_operations'
    $env:SPRING_DATASOURCE_PASSWORD = $passwordEntry.Substring('OPERATIONS_DB_PASSWORD='.Length)
    Push-Location -LiteralPath "$repo/services/operations"
    try {
        cmd.exe /d /c 'mvnw.cmd -B verify 2>&1'
        if ($LASTEXITCODE) { throw 'Operations verification failed' }
    } finally {
        Pop-Location
    }
    if (!(Test-Path -LiteralPath $fixture -PathType Leaf)) { throw 'Operations did not export the rehearsal fixture' }
    $env:SPRING_DATASOURCE_PASSWORD = $previous['SPRING_DATASOURCE_PASSWORD']

    $env:DATABASE_URL = $null
    Push-Location -LiteralPath "$repo/services/payment"
    try {
        $validateUrl = 'const url = new URL(process.env.DATABASE_URL); if (![ ''localhost'', ''127.0.0.1'' ].includes(url.hostname) || url.pathname !== ''/gigzlk_payment_test'') process.exit(2);'
        node --env-file=.env.test -e $validateUrl
        if ($LASTEXITCODE) { throw 'Payment rehearsal requires a local gigzlk_payment_test URL in .env.test' }
        cmd.exe /d /c 'node --env-file=.env.test --experimental-vm-modules ./node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testRegex payment[.]repository[.]integration-spec[.]ts$ 2>&1'
        if ($LASTEXITCODE) { throw 'Payment integration verification failed' }
    } finally {
        Pop-Location
    }
} finally {
    foreach ($name in $variables) {
        [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
    }
    if (Test-Path -LiteralPath $fixture -PathType Leaf) {
        Remove-Item -LiteralPath $fixture
    }
}