#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Autonomously enrolls, installs, and hardens the GADSA Cyber Timer Windows Workstation Agent on Windows 10/11.
    REQUIRES WINDOWS TESTING: Run in an elevated PowerShell prompt on target Windows 10/11 PCs.
    Supports either -InstallCode + -ServerUrl (autonomous tenant enrollment) or -EnrollmentConfigPath.
#>
param(
    [string]$InstallCode,
    [string]$ServerUrl,
    [string]$ComputerName = $env:COMPUTERNAME,
    [int]$ComputerNumber = 0,
    [string]$EnrollmentConfigPath,
    [string]$InstallRoot = "C:\Program Files\GADSA\CyberTimer",
    [string]$CustomerUsername = "GadsaCustomer"
)

$ErrorActionPreference = "Stop"

Write-Host "GADSA CYBER TIMER — Autonomous Windows 10/11 Workstation Installer"
Write-Host "=================================================================="

New-Item -ItemType Directory -Force -Path $InstallRoot | Out-Null
New-Item -ItemType Directory -Force -Path "C:\ProgramData\GADSA\CyberTimer" | Out-Null

$targetConfig = "C:\ProgramData\GADSA\CyberTimer\appsettings.json"

if (-not [string]::IsNullOrWhiteSpace($InstallCode)) {
    if ([string]::IsNullOrWhiteSpace($ServerUrl)) {
        throw "-ServerUrl is required when enrolling with -InstallCode."
    }
    Write-Host "[1/6] Enrolling workstation '$ComputerName' autonomously using business installation code..."
    $osCaption = (Get-CimInstance Win32_OperatingSystem).Caption
    $payload = @{
        installCode  = $InstallCode.Trim()
        computerName = $ComputerName
        hostname     = $env:COMPUTERNAME
        osVersion    = $osCaption
        agentVersion = "1.4.0-win"
    }
    if ($ComputerNumber -gt 0) {
        $payload["computerNumber"] = $ComputerNumber
    }
    $endpoint = "$($ServerUrl.TrimEnd('/'))/api/v1/agent/enroll"
    $response = Invoke-RestMethod -Uri $endpoint -Method Post -ContentType "application/json" -Body ($payload | ConvertTo-Json -Depth 5)
    if (-not $response.enrollmentConfig) {
        throw "Enrollment failed: server did not return enrollmentConfig."
    }
    $response.enrollmentConfig | ConvertTo-Json -Depth 8 | Set-Content -Path $targetConfig -Encoding UTF8
    Write-Host "      Workstation bound to Tenant=$($response.workstation.tenantId), Branch=$($response.workstation.branchId), DeviceUid=$($response.workstation.deviceUid)."
}
elseif (-not [string]::IsNullOrWhiteSpace($EnrollmentConfigPath) -and (Test-Path $EnrollmentConfigPath)) {
    Write-Host "[1/6] Copying pre-downloaded enrollment configuration..."
    Copy-Item -Force $EnrollmentConfigPath $targetConfig
}
else {
    throw "Provide either -InstallCode and -ServerUrl, OR -EnrollmentConfigPath."
}

# Lock ProgramData so standard customer account cannot read HMAC secrets or SQLite state
icacls "C:\ProgramData\GADSA\CyberTimer" /inheritance:r /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F" | Out-Null

Write-Host "[2/6] Provisioning managed standard (non-admin) Windows customer account..."
if (-not (Get-LocalUser -Name $CustomerUsername -ErrorAction SilentlyContinue)) {
    $pwd = ConvertTo-SecureString ([Guid]::NewGuid().ToString() + "Aa1!") -AsPlainText -Force
    New-LocalUser -Name $CustomerUsername -Password $pwd -FullName "GADSA Cyber Customer" -AccountNeverExpires -PasswordNeverExpires | Out-Null
    Add-LocalGroupMember -Group "Users" -Member $CustomerUsername
}

Write-Host "[3/6] Registering GadsaCyberTimerAgent Windows Service with automatic startup & failure recovery..."
$serviceBin = Join-Path $InstallRoot "GADSA.CyberTimer.AgentService.exe"
if (Get-Service -Name "GadsaCyberTimerAgent" -ErrorAction SilentlyContinue) {
    sc.exe stop GadsaCyberTimerAgent | Out-Null
    sc.exe delete GadsaCyberTimerAgent | Out-Null
}
sc.exe create GadsaCyberTimerAgent binPath= "`"$serviceBin`"" start= auto DisplayName= "GADSA Cyber Timer Workstation Agent" | Out-Null
sc.exe failure GadsaCyberTimerAgent reset= 86400 actions= restart/5000/restart/10000/restart/30000 | Out-Null

Write-Host "[4/6] Configuring CustomerShell startup under managed customer profile..."
$shellExe = Join-Path $InstallRoot "GADSA.CyberTimer.CustomerShell.exe"
Set-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run" -Name "GadsaCustomerShell" -Value "`"$shellExe`""

Write-Host "[5/6] Starting Windows Service..."
Start-Service -Name "GadsaCyberTimerAgent"

Write-Host "[6/6] Autonomous installation complete. Workstation is now active in your Business Owner and Attendant portals."
