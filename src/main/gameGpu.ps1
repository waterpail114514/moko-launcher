$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Get-GameGpus {
    $devices = foreach ($card in Get-CimInstance Win32_VideoController) {
        if ($card.ConfigManagerErrorCode -eq 0 -and $card.PNPDeviceID -match '^PCI\\VEN_([0-9A-F]{4})&DEV_([0-9A-F]{4})&SUBSYS_([0-9A-F]{8})') {
            $id = (1..3 | ForEach-Object { [Convert]::ToUInt32($Matches[$_], 16).ToString('X') }) -join '&'
            [PSCustomObject]@{ id = $id; name = $card.Name }
        }
    }
    # Windows uses the PCI tuple as its key, so identical tuples are ambiguous.
    $devices | Group-Object id | Where-Object Count -eq 1 | ForEach-Object { $_.Group[0] }
}

if ($env:MOKO_GPU_ACTION -eq 'list') {
    ConvertTo-Json -InputObject @(Get-GameGpus) -Compress
    return
}

$user = [Microsoft.Win32.Registry]::CurrentUser
$rulesPath = 'Software\Microsoft\DirectX\UserGpuPreferences'
$savedPath = "Software\Moko Launcher\GameGpu\$env:MOKO_GPU_PROFILE"
$gpuToken = '^(GpuPreference|SpecificAdapter)='

if ($env:MOKO_GPU_ACTION -eq 'reset') {
    $saved = $user.OpenSubKey($savedPath, $true)
    if (!$saved) { return }
    $rules = $user.OpenSubKey($rulesPath, $true)
    foreach ($exe in $saved.GetValueNames()) {
        $backup = $saved.GetValue($exe) | ConvertFrom-Json
        if (!$rules) { $saved.DeleteValue($exe); continue }
        $tokens = @([string]($rules.GetValue($exe)) -split ';' -ne '')
        $current = ($tokens -match $gpuToken) -join ';'
        if ($current -eq $backup.applied -or ($backup.priorApplied -and $current -eq $backup.priorApplied)) {
            $restored = (@($tokens -notmatch $gpuToken) + @($backup.previous) -ne '') -join ';'
            if ($restored) { $rules.SetValue($exe, "$restored;") }
            else { $rules.DeleteValue($exe, $false) }
        }
        $saved.DeleteValue($exe)
    }
    return
}

$id = $env:MOKO_GPU_ID
$choice = switch ($id) {
    'high-performance' { 'GpuPreference=2' }
    'power-saving' { 'GpuPreference=1' }
    default {
        if ($id -notin @(Get-GameGpus | ForEach-Object id)) { 'missing' }
        else { "SpecificAdapter=$id;GpuPreference=1073741824" }
    }
}
if ($choice -eq 'missing') { Write-Output 'missing'; return }
$exe = $env:MOKO_GPU_JAVA
$rules = $user.CreateSubKey($rulesPath)
$tokens = @([string]($rules.GetValue($exe)) -split ';' -ne '')
$previous = ($tokens -match $gpuToken) -join ';'
if ($previous -eq $choice) { return }
$saved = $user.CreateSubKey($savedPath)
$backup = $saved.GetValue($exe)
$priorApplied = $null
if ($backup) {
    $backup = $backup | ConvertFrom-Json
    if ($previous -eq $backup.applied -or ($backup.priorApplied -and $previous -eq $backup.priorApplied)) {
        $priorApplied = $previous
        $previous = $backup.previous
    }
}
$record = @{ previous = $previous; applied = $choice; priorApplied = $priorApplied }
$saved.SetValue($exe, ($record | ConvertTo-Json -Compress))
$updated = (@($tokens -notmatch $gpuToken) + $choice) -join ';'
$rules.SetValue($exe, "$updated;")
if ($priorApplied) {
    $record.Remove('priorApplied')
    $saved.SetValue($exe, ($record | ConvertTo-Json -Compress))
}
