#Requires -Version 7.2

# Checks a running NutriFlow stack from the outside: the local compose stack or the real server.
#   pwsh ./scripts/Test-Deployment.ps1 -BaseUrl https://app.example.com
#   pwsh ./scripts/Test-Deployment.ps1 -BaseUrl https://localhost:18443 -SkipCertificateCheck
# With NUTRIFLOW_CHECK_EMAIL and NUTRIFLOW_CHECK_PASSWORD set (an existing confirmed account) it also checks the
# sign-in cookie flags. It sends one failed sign-in per run at most and never prints the cookie value.
param(
    [Parameter(Mandatory)]
    [string]$BaseUrl,

    [switch]$SkipCertificateCheck,

    # port of the plain http listener, which must redirect to https (80 on the real server)
    [int]$HttpPort = 80,

    # ports that must not answer from outside; the host name is taken from BaseUrl
    [int[]]$ClosedPorts = @(5432, 8080, 5000)
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$base = [Uri]$BaseUrl
$isHttps = $base.Scheme -eq 'https'
$failures = [System.Collections.Generic.List[string]]::new()

function Get-Page {
    param([string]$Path, [hashtable]$Headers = @{}, [string]$Method = 'GET', [string]$Body)

    $arguments = @{
        Uri                = [Uri]::new($base, $Path)
        Method             = $Method
        Headers            = $Headers
        SkipHttpErrorCheck = $true
        MaximumRedirection = 0
        SkipCertificateCheck = $SkipCertificateCheck.IsPresent
    }

    if ($Body) {
        $arguments.Body = $Body
        $arguments.ContentType = 'application/json'
    }

    Invoke-WebRequest @arguments
}

function Assert-That {
    param([string]$Name, [bool]$Condition, [string]$Detail = '')

    if ($Condition) {
        Write-Host "ok    $Name"
    }
    else {
        Write-Host "FAIL  $Name $Detail"
        $failures.Add($Name)
    }
}

function Get-Header {
    param($Response, [string]$Name)

    $values = $null
    if ($Response.Headers.TryGetValue($Name, [ref]$values)) { return ($values -join ', ') }
    return $null
}

$page = Get-Page '/'
Assert-That 'client page opens' ($page.StatusCode -eq 200 -and $page.Headers['Content-Type'] -like 'text/html*')
Assert-That 'client page is never cached without revalidation' ((Get-Header $page 'Cache-Control') -match 'no-cache')
$csp = Get-Header $page 'Content-Security-Policy'
Assert-That 'CSP lets the barcode reader compile WebAssembly' ($csp -match "script-src 'self' 'wasm-unsafe-eval'")
Assert-That 'CSP keeps requests on this origin' ($csp -match "connect-src 'self'" -and $csp -notmatch 'unsafe-inline')
Assert-That 'nosniff' ((Get-Header $page 'X-Content-Type-Options') -eq 'nosniff')
Assert-That 'no Server header' (-not (Get-Header $page 'Server'))

if ($isHttps) {
    Assert-That 'HSTS' ((Get-Header $page 'Strict-Transport-Security') -match 'max-age=\d{6,}')

    # Invoke-WebRequest unpacks the body and hides the header, so ask with a client that does not
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.AutomaticDecompression = [System.Net.DecompressionMethods]::None
    if ($SkipCertificateCheck) { $handler.ServerCertificateCustomValidationCallback = [System.Net.Http.HttpClientHandler]::DangerousAcceptAnyServerCertificateValidator }
    $http = [System.Net.Http.HttpClient]::new($handler)
    try {
        $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Get, [Uri]::new($base, '/'))
        $request.Headers.AcceptEncoding.ParseAdd('gzip')
        $zipped = $http.Send($request)
        Assert-That 'index.html is compressed' ($zipped.Content.Headers.ContentEncoding -contains 'gzip')
    }
    finally {
        $http.Dispose()
    }

    # Invoke-WebRequest treats a redirect it may not follow as an error, so the redirect is read with a client that stops
    $stopper = [System.Net.Http.HttpClientHandler]::new()
    $stopper.AllowAutoRedirect = $false
    $plainClient = [System.Net.Http.HttpClient]::new($stopper)
    try {
        $plain = [UriBuilder]$base
        $plain.Scheme = 'http'
        $plain.Port = $HttpPort
        $redirect = $plainClient.Send([System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Get, $plain.Uri))
        Assert-That 'http redirects to https' ([int]$redirect.StatusCode -in 301, 302, 307, 308 -and "$($redirect.Headers.Location)" -like 'https://*') "(status $([int]$redirect.StatusCode))"
    }
    finally {
        $plainClient.Dispose()
    }
}

$worker = Get-Page '/service-worker.js'
Assert-That 'service worker opens' ($worker.StatusCode -eq 200 -and $worker.Headers['Content-Type'] -like '*javascript*')
Assert-That 'service worker is never cached without revalidation' ((Get-Header $worker 'Cache-Control') -match 'no-cache')

$manifest = Get-Page '/manifest.webmanifest'
Assert-That 'manifest opens' ($manifest.StatusCode -eq 200)

foreach ($missing in '/missing-check.png', '/icons/missing-check.png', '/assets/missing-check.js') {
    $response = Get-Page $missing
    Assert-That "$missing is 404, not the page" ($response.StatusCode -eq 404)
}

$app = Get-Page '/reset-password'
Assert-That 'client route opens without sign-in' ($app.StatusCode -eq 200 -and $app.Headers['Content-Type'] -like 'text/html*')

$api = Get-Page '/api/capabilities'
Assert-That 'api closed without sign-in' ($api.StatusCode -eq 401)
Assert-That 'api answers are not cached' ((Get-Header $api 'Cache-Control') -match 'no-store')
$ready = Get-Page '/health/ready'
Assert-That 'database is ready' ($ready.StatusCode -eq 200)

foreach ($port in $ClosedPorts) {
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $connect = $client.ConnectAsync($base.Host, $port)
        $open = $connect.Wait(3000) -and $client.Connected
    }
    catch {
        $open = $false
    }
    finally {
        $client.Dispose()
    }

    Assert-That "port $port is closed from outside" (-not $open)
}

if ($env:NUTRIFLOW_CHECK_EMAIL -and $env:NUTRIFLOW_CHECK_PASSWORD) {
    $body = @{ email = $env:NUTRIFLOW_CHECK_EMAIL; password = $env:NUTRIFLOW_CHECK_PASSWORD } | ConvertTo-Json
    $login = Get-Page '/api/auth/login' @{ 'X-NutriFlow-Client' = 'deployment-check' } 'POST' $body
    $cookie = Get-Header $login 'Set-Cookie'
    Assert-That 'sign-in works' ($login.StatusCode -eq 200)
    if ($cookie) {
        $flags = ($cookie -split ';' | Select-Object -Skip 1 | ForEach-Object { $_.Trim().ToLowerInvariant() })
        Assert-That 'cookie is Secure' ($flags -contains 'secure')
        Assert-That 'cookie is HttpOnly' ($flags -contains 'httponly')
        Assert-That 'cookie is SameSite=Lax' ($flags -contains 'samesite=lax')
    }
    else {
        Assert-That 'sign-in sets the cookie' $false
    }
}
else {
    Write-Host 'skip  cookie flags (NUTRIFLOW_CHECK_EMAIL and NUTRIFLOW_CHECK_PASSWORD are not set)'
}

if ($failures.Count -gt 0) {
    Write-Host "`n$($failures.Count) check(s) failed."
    exit 1
}

Write-Host "`nAll checks passed."
