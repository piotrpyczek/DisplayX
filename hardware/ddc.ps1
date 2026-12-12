param([string]$Payload, [switch]$Capabilities, [string]$MonitorIds)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -Path (Join-Path $PSScriptRoot 'Ddc.cs')

if ($Payload) {
    $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Payload))
    $requests = @((ConvertFrom-Json -InputObject $json))
    $result = [Ddc]::Apply([string[]]$requests.monitorId, [uint32[]]$requests.input)
} else {
    $ids = $null
    if ($MonitorIds) {
        $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($MonitorIds))
        $ids = [string[]](ConvertFrom-Json -InputObject $json)
    }
    $result = [Ddc]::Scan($Capabilities.IsPresent, $ids)
}
ConvertTo-Json -InputObject @($result) -Depth 5 -Compress
