#Requires -Version 7.2

# Proves that a copy can bring the service back after the server is lost, on this computer:
#   1. stack A starts on new volumes; a person registers, saves a personal Groq key, uploads a label photo, records a meal
#   2. the copy runs into a local S3-compatible storage (SeaweedFS), stack A is deleted together with its volumes
#   3. stack B starts on new volumes, the restore service fills it from the storage
#   4. the same sign-in cookie still works, the diary and the photo are back, the personal key is still readable
# Needs Docker Desktop and Node. Mailpit comes from compose.dev.yml (ports 1025 and 8025); the real Groq is replaced by
# scripts/restore-test/fake-groq.mjs. Everything it creates is removed at the end.
param(
    [int]$HttpPort = 18188,
    [int]$HttpsPort = 18189,
    # leave the stacks and the storage running after the check, to look at them
    [switch]$KeepStacks
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$testDirectory = Join-Path $PSScriptRoot 'restore-test'
$work = Join-Path ([System.IO.Path]::GetTempPath()) "nutriflow-restore-$([guid]::NewGuid().ToString('N'))"
$suffix = [guid]::NewGuid().ToString('N').Substring(0, 8)
$projectA = "nutriflow-rt-a-$suffix"
$projectB = "nutriflow-rt-b-$suffix"
$email = "restore-$suffix@nutriflow.test"
$password = "restore passphrase $suffix"
$personalKey = "good-personal-key-$suffix-0123456789"
$base = "http://localhost:$HttpPort/"
$fakeGroq = $null
$cookie = $null
$failures = [System.Collections.Generic.List[string]]::new()

function Assert-That {
    param([string]$Name, [bool]$Condition, [string]$Detail = '')

    if ($Condition) { Write-Host "ok    $Name" }
    else { Write-Host "FAIL  $Name $Detail"; $failures.Add($Name) }
}

function New-Secret { [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N').Substring(0, 8) }

function Invoke-Compose {
    param([string]$Project, [string[]]$Arguments)

    docker compose --project-name $Project --project-directory $root --env-file (Join-Path $work 'stack.env') `
        -f (Join-Path $root 'compose.yml') -f (Join-Path $testDirectory 'compose.fake-groq.yml') @Arguments
    if ($LASTEXITCODE -ne 0) { throw "docker compose $($Arguments -join ' ') failed ($LASTEXITCODE)" }
}

function Invoke-Api {
    param([string]$Method, [string]$Path, $Body = $null, [byte[]]$Photo = $null)

    $arguments = @{
        Uri = [Uri]::new($base + $Path); Method = $Method; SkipHttpErrorCheck = $true; MaximumRedirection = 0
        Headers = @{ 'X-NutriFlow-Client' = 'restore-test' }
    }
    if ($null -ne $script:cookie) { $arguments.Headers.Cookie = $script:cookie }
    if ($null -ne $Body) { $arguments.Body = (ConvertTo-Json $Body -Depth 6 -Compress); $arguments.ContentType = 'application/json' }
    if ($null -ne $Photo) {
        $content = [System.Net.Http.MultipartFormDataContent]::new()
        $part = [System.Net.Http.ByteArrayContent]::new($Photo)
        $part.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::new('image/png')
        $content.Add($part, 'photo', 'label.png')
        $arguments.Body = $content
    }
    $response = Invoke-WebRequest @arguments
    $setCookie = $null
    if ($response.Headers.TryGetValue('Set-Cookie', [ref]$setCookie)) {
        foreach ($value in $setCookie) { if ($value -match '^(NutriFlow\.Auth=[^;]+)') { $script:cookie = $Matches[1] } }
    }
    $json = $null
    if ($response.Content -is [string] -and $response.Content -match '^\s*[\{\[]') {
        $json = $response.Content | ConvertFrom-Json
    }
    $bytes = $response.Content
    if ($bytes -is [string]) { $bytes = [System.Text.Encoding]::UTF8.GetBytes($bytes) }
    [pscustomobject]@{ Status = [int]$response.StatusCode; Json = $json; Bytes = [byte[]]$bytes }
}

function Read-ConfirmationLink {
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    while ($timer.Elapsed.TotalSeconds -lt 40) {
        $list = Invoke-RestMethod -Uri 'http://localhost:8025/api/v1/messages'
        $message = @($list.messages | Where-Object { ($_.To | ForEach-Object Address) -contains $email }) | Select-Object -First 1
        if ($null -ne $message) {
            $body = Invoke-RestMethod -Uri "http://localhost:8025/api/v1/message/$($message.ID)"
            if ($body.Text -notmatch 'confirm-email\?user=([0-9a-f-]{36})&token=([A-Za-z0-9_-]+)') { throw 'The email has no confirmation link.' }
            return @{ userId = $Matches[1]; token = $Matches[2] }
        }
        Start-Sleep -Milliseconds 500
    }
    throw "No confirmation email reached $email."
}

function Wait-Healthy {
    param([string]$Project)

    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    while ($timer.Elapsed.TotalSeconds -lt 180) {
        $status = docker inspect --format '{{.State.Health.Status}}' "$Project-api-1" 2>$null
        if ($status -eq 'healthy') { return }
        Start-Sleep -Seconds 3
    }
    throw "The API of $Project did not become healthy."
}

function Remove-Everything {
    foreach ($project in @($projectA, $projectB)) {
        docker compose --project-name $project --project-directory $root --env-file (Join-Path $work 'stack.env') `
            -f (Join-Path $root 'compose.yml') -f (Join-Path $testDirectory 'compose.fake-groq.yml') --profile restore down --volumes --remove-orphans 2>&1 | Out-Null
    }
    docker compose -f (Join-Path $testDirectory 'compose.s3.yml') down --volumes 2>&1 | Out-Null
    if ($null -ne $fakeGroq -and -not $fakeGroq.HasExited) { Stop-Process -Id $fakeGroq.Id -Force }
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
}

[System.IO.Directory]::CreateDirectory($work) | Out-Null
try {
    @"
SITE_ADDRESS=http://localhost
PUBLIC_URL=$base
POSTGRES_PASSWORD=$(New-Secret)
DB_PASSWORD=$(New-Secret)
ADMIN_EMAIL=$email
OPERATOR_NAME=Restore Test
OPERATOR_CONTACT=restore-test@nutriflow.test
OPERATOR_HOSTING_COUNTRY=Testland
AI_PROVIDER=Groq
GROQ_API_KEY=shared-key-for-the-test
EMAIL_FROM=NutriFlow <no-reply@example.com>
SMTP_HOST=host.docker.internal
SMTP_PORT=1025
SMTP_SECURITY=None
HTTP_PORT=$HttpPort
HTTPS_PORT=$HttpsPort
RESTIC_REPOSITORY=s3:http://host.docker.internal:18333/nutriflow-restore-test
RESTIC_PASSWORD=$(New-Secret)
S3_ACCESS_KEY=restoretestaccess
S3_SECRET_KEY=restoretestsecretkey0123456789
BACKUP_HOUR=24
BACKUP_PING_URL=http://host.docker.internal:18195/ping/backup
DISK_PING_URL=http://host.docker.internal:18195/ping/disk
"@ | Set-Content -LiteralPath (Join-Path $work 'stack.env') -Encoding utf8

    Write-Host '--- storage, mail and the stand-in for Groq'
    docker compose -f (Join-Path $testDirectory 'compose.s3.yml') up -d
    if ($LASTEXITCODE -ne 0) { throw 'The local S3 storage did not start.' }
    # a real provider needs a bucket made in its console, and restic does not make one reliably: so does this script
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    while ($true) {
        $code = curl.exe -sS -o NUL -w '%{http_code}' -X PUT --aws-sigv4 'aws:amz:us-east-1:s3' --user 'restoretestaccess:restoretestsecretkey0123456789' 'http://localhost:18333/nutriflow-restore-test' 2>$null
        if ($code -eq '200') { break }
        if ($timer.Elapsed.TotalSeconds -gt 60) { throw "The storage did not accept the bucket (last answer: $code)." }
        Start-Sleep -Seconds 2
    }
    docker compose -f (Join-Path $root 'compose.dev.yml') up -d mailpit
    if ($LASTEXITCODE -ne 0) { throw 'Mailpit did not start.' }
    $fakeGroq = Start-Process node -ArgumentList @((Join-Path $testDirectory 'fake-groq.mjs'), '18195') -PassThru -WindowStyle Hidden
    Start-Sleep -Seconds 2

    Write-Host '--- stack A on new volumes'
    Invoke-Compose $projectA @('up', '-d', '--build')
    Wait-Healthy $projectA
    $initOutput = docker compose --project-name $projectA --project-directory $root --env-file (Join-Path $work 'stack.env') `
        -f (Join-Path $root 'compose.yml') -f (Join-Path $testDirectory 'compose.fake-groq.yml') run --rm --no-deps backup init 2>&1
    Assert-That 'the repository is created by the init command' ($LASTEXITCODE -eq 0 -and ($initOutput -match 'created restic repository'))

    Assert-That 'registration' ((Invoke-Api POST 'api/auth/register' @{ email = $email; password = $password; acceptedPrivacyPolicy = $true }).Status -eq 202)
    $link = Read-ConfirmationLink
    Assert-That 'email confirmation' ((Invoke-Api POST 'api/auth/confirm-email' $link).Status -eq 204)
    $login = Invoke-Api POST 'api/auth/login' @{ email = $email; password = $password }
    Assert-That 'sign-in' ($login.Status -eq 200 -and $null -ne $cookie)
    $cookieBefore = $cookie

    $saved = Invoke-Api PUT 'api/account/groq-key' @{ key = $personalKey }
    Assert-That 'personal Groq key saved' ($saved.Status -eq 200)

    # a minimal PNG: the signature is what the server checks
    $png = [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A) + [byte[]](1..64)
    $analysis = Invoke-Api POST 'api/labels/analyze' -Photo $png
    Assert-That 'label photo saved' ($analysis.Status -eq 200) "status $($analysis.Status)"
    $photoName = ($analysis.Json.photoReference -replace '^label-photo:', '')

    $mealDate = '2026-11-16'
    $session = Invoke-Api POST 'api/meal-sessions' @{ purpose = 'Diary'; mealDate = $mealDate; messages = @('гречка 200 г') }
    Assert-That 'meal recorded by the personal key' ($session.Status -eq 201) "status $($session.Status)"
    $confirmed = Invoke-Api POST "api/meal-sessions/$($session.Json.id)/confirm" @{ previewToken = $session.Json.previewToken }
    Assert-That 'meal confirmed' ($confirmed.Status -eq 200)
    $dayBefore = Invoke-Api GET "api/daily-progress/$mealDate"
    $entriesBefore = @($dayBefore.Json.entries).Count
    $caloriesBefore = $dayBefore.Json.entries[0].nutrition.calories
    Assert-That 'the diary has the entry' ($entriesBefore -eq 1)
    $photoBefore = Invoke-Api GET "api/label-photos/$photoName"
    Assert-That 'the photo opens' ($photoBefore.Status -eq 200)

    Write-Host '--- the copy'
    $backupOutput = docker compose --project-name $projectA --project-directory $root --env-file (Join-Path $work 'stack.env') `
        -f (Join-Path $root 'compose.yml') -f (Join-Path $testDirectory 'compose.fake-groq.yml') exec -T backup backup.sh 2>&1
    $backupOutput | ForEach-Object { Write-Host "      $_" }
    Assert-That 'the copy finished' ($LASTEXITCODE -eq 0 -and ($backupOutput | Select-Object -Last 1) -match 'done')

    $listing = docker compose --project-name $projectA --project-directory $root --env-file (Join-Path $work 'stack.env') `
        -f (Join-Path $root 'compose.yml') -f (Join-Path $testDirectory 'compose.fake-groq.yml') exec -T backup restic ls latest 2>&1
    Assert-That 'the repository holds the dump, the photos and the keys' (
        ($listing -match '/backups/latest\.dump') -and ($listing -match '/data/label-photos/') -and ($listing -match '/data/dp-keys/'))
    $localFiles = docker compose --project-name $projectA --project-directory $root --env-file (Join-Path $work 'stack.env') `
        -f (Join-Path $root 'compose.yml') -f (Join-Path $testDirectory 'compose.fake-groq.yml') exec -T backup sh -c 'ls -A /backups; touch /data/dp-keys/probe 2>&1 || true' 2>&1
    Assert-That 'the local volume has no keys and the keys are read-only for the copy' ((-not ($localFiles -match 'key-')) -and ($localFiles -match 'Read-only file system'))

    Write-Host '--- the alarms'
    function Invoke-Backup {
        param([string[]]$Arguments)
        docker compose --project-name $projectA --project-directory $root --env-file (Join-Path $work 'stack.env') `
            -f (Join-Path $root 'compose.yml') -f (Join-Path $testDirectory 'compose.fake-groq.yml') exec -T @Arguments backup run.sh once 2>&1 | Out-Null
    }
    Invoke-Backup @()
    Invoke-Backup @('-e', 'RESTIC_PASSWORD=wrong-password')
    Invoke-Backup @('-e', 'DISK_ALERT_PERCENT=1')
    $pings = @(Invoke-RestMethod -Uri 'http://localhost:18195/__pings' | ForEach-Object { $_.path })
    Assert-That 'a good pass pings the copy and the disk as ok' (($pings -contains '/ping/backup') -and ($pings -contains '/ping/disk'))
    Assert-That 'a failed copy pings the failure address' ($pings -contains '/ping/backup/fail')
    Assert-That 'a full disk pings the failure address' ($pings -contains '/ping/disk/fail')

    Write-Host '--- the server is lost: stack A is deleted with its volumes'
    Invoke-Compose $projectA @('--profile', 'restore', 'down', '--volumes', '--remove-orphans')
    $cookie = $null
    $gone = docker volume ls --quiet --filter "name=$projectA"
    Assert-That 'no volume of stack A is left' ([string]::IsNullOrWhiteSpace(($gone | Out-String)))

    Write-Host '--- stack B on new volumes, restored from the storage'
    Invoke-Compose $projectB @('up', '-d', '--build', 'postgres')
    Invoke-Compose $projectB @('--profile', 'restore', 'run', '--rm', 'restore')
    Invoke-Compose $projectB @('up', '-d', '--build')
    Wait-Healthy $projectB

    $cookie = $cookieBefore
    $me = Invoke-Api GET 'api/auth/me'
    Assert-That 'the old sign-in cookie still works' ($me.Status -eq 200 -and $me.Json.email -eq $email) "status $($me.Status)"
    $dayAfter = Invoke-Api GET "api/daily-progress/$mealDate"
    Assert-That 'the diary entry is back' (@($dayAfter.Json.entries).Count -eq $entriesBefore -and $dayAfter.Json.entries[0].nutrition.calories -eq $caloriesBefore)
    $photoAfter = Invoke-Api GET "api/label-photos/$photoName"
    Assert-That 'the photo is back and identical' ($photoAfter.Status -eq 200 -and ([System.Linq.Enumerable]::SequenceEqual($photoAfter.Bytes, $photoBefore.Bytes)))
    $keyInfo = Invoke-Api GET 'api/account/groq-key'
    Assert-That 'the personal key is listed' ($keyInfo.Status -eq 200 -and $keyInfo.Json.last4 -eq $personalKey.Substring($personalKey.Length - 4))
    $again = Invoke-Api POST 'api/meal-sessions' @{ purpose = 'Diary'; mealDate = $mealDate; messages = @('гречка 100 г') }
    Assert-That 'the personal key decrypts and is used' ($again.Status -eq 201) "status $($again.Status)"
    $seen = Invoke-RestMethod -Uri 'http://localhost:18195/__seen'
    Assert-That 'Groq received the personal key, not the shared one' (@($seen | Where-Object { $_.path -like '*chat/completions' } | Select-Object -Last 1).key -eq $personalKey)

    $second = docker compose --project-name $projectB --project-directory $root --env-file (Join-Path $work 'stack.env') `
        -f (Join-Path $root 'compose.yml') -f (Join-Path $testDirectory 'compose.fake-groq.yml') --profile restore run --rm restore 2>&1
    Assert-That 'a second restore on a filled database is refused' ($LASTEXITCODE -ne 0 -and ($second -match 'already has'))
}
finally {
    if ($KeepStacks) { Write-Host "Stacks left running: $projectA, $projectB; work folder $work" }
    else { Remove-Everything }
}

if ($failures.Count -gt 0) {
    Write-Host "`n$($failures.Count) check(s) failed: $($failures -join '; ')"
    exit 1
}
Write-Host "`nRestore check passed."
