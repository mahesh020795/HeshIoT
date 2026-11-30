param(
    [ValidatePattern('^sha256:[0-9a-f]{64}$')]
    [Parameter(Mandatory)]
    [string]$ImageId
)
$ErrorActionPreference = 'Stop'
$docker = (Get-Command docker -ErrorAction Stop).Source
function D {
    & $docker @args
    if ($LASTEXITCODE -ne 0) { throw "Docker step failed: $($args[0]) ($LASTEXITCODE)" }
}
function Ready([string]$name) {
    for ($i = 0; $i -lt 20; $i++) {
        $status = D inspect --format '{{.State.Health.Status}}' $name
        if ($status -eq 'healthy') { return }
        Start-Sleep -Seconds 1
    }
    throw "Database $name was not healthy"
}
function Verify([string]$name) {
    $rows = D exec $name psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d closeout -c "SELECT id || ':' || (xpath('/device/text()', payload))[1]::text FROM device_samples ORDER BY id"
    if (($rows -join ',') -ne '1:SIM-01,2:SIM-02') { throw "Restored data did not match fixture" }
    $uid = (D exec $name cat /proc/1/status | Select-String '^Uid:' | ForEach-Object { ($_.Line -split '\s+')[1] })
    if ($uid -ne (D exec $name id -u postgres)) { throw "PostgreSQL did not run as postgres" }
}
$suffix = [guid]::NewGuid().ToString('N').Substring(0,10)
$source = "heshiot-closeout-source-$suffix"
$target = "heshiot-closeout-target-$suffix"
$dump = Join-Path ([System.IO.Path]::GetTempPath()) "heshiot-synthetic-$suffix.dump"
$base = 'postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d'
$targetImage = $ImageId
$owner = "io.hesh.iot.phase2-restore=$suffix"
$argsCommon = @('--network','none','--label',$owner,'-e','POSTGRES_PASSWORD=disposable-only','-e','POSTGRES_DB=closeout','--health-cmd','pg_isready -h 127.0.0.1 -U postgres -d closeout','--health-interval','1s','--health-retries','15')
$passed = $false
$cleanupFailed = $false
try {
    D run --pull never -d --name $source @argsCommon $base | Out-Null
    D run --pull never -d --name $target @argsCommon $targetImage | Out-Null
    Ready $source
    Ready $target
    D exec $source psql -Xq -v ON_ERROR_STOP=1 -U postgres -d closeout -c "CREATE TABLE device_samples (id INT PRIMARY KEY, payload XML NOT NULL); INSERT INTO device_samples VALUES (1, '<device>SIM-01</device>'), (2, '<device>SIM-02</device>');"
    D exec $source pg_dump --format=custom --file=/tmp/closeout.dump -U postgres -d closeout
    D cp "${source}:/tmp/closeout.dump" $dump
    D cp $dump "${target}:/tmp/closeout.dump"
    D exec $target pg_restore --exit-on-error -U postgres -d closeout /tmp/closeout.dump
    Verify $target
    D stop $target | Out-Null
    D start $target | Out-Null
    Ready $target
    Verify $target
    $passed = $true
} finally {
    foreach ($name in @($source, $target)) {
        try {
            $owned = D ps -aq --filter "name=^/$name$" --filter "label=$owner"
            if ($owned) { D rm -f -v $owned | Out-Null }
        } catch {
            $cleanupFailed = $true
            Write-Warning "Could not clean up temporary container $name; confirm its ownership label before removing it."
        }
    }
    try {
        if (Test-Path -LiteralPath $dump) { Remove-Item -LiteralPath $dump }
    } catch {
        $cleanupFailed = $true
        Write-Warning "Could not remove synthetic dump $dump."
    }
}
if ($cleanupFailed) { throw 'Restore completed but temporary cleanup failed.' }
if ($passed) { Write-Output 'PASS: old-image backup restored into a fresh candidate volume; data, XML parsing, non-root PostgreSQL and same-volume restart verified.' }
