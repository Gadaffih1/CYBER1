#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Installs and hardens the GADSA Cyber Timer Windows Workstation Agent on Windows 10/11.
    REQUIRES WINDOWS TESTING: Run in an elevated PowerShell prompt on target Windows 10/11 PCs.
#>
param(
    [Parameter(Mandatory=$true)][string]$EnrollmentConfigPath,
    [string]$InstallRoot = "C:\Program Files\GADSA\CyberTimer",
    [string]$CustomerUsername = "GadsaCustomer"
)

$ErrorActionPreference = "Stop"

Write-Host "[1/6] Creating installation directories and locking down ProgramData ACLs..."
New-Item -ItemType Directory -Force -Path $InstallRoot | Out-Null
New-Item -ItemType Directory -Force -Path "C:\ProgramData\GADSA\CyberTimer" | Out-Null
Copy-Item -Force $EnrollmentConfigPath "C:\ProgramData\GADSA\CyberTimer\appsettings.json"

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

Write-Host "[6/6] Installation & validation complete. Verify workstation appears ONLINE in your GADSA Portal."
