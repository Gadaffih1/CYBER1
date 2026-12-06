using System.Diagnostics;
using Microsoft.Win32;

namespace GADSA.CyberTimer.WindowsPolicy;

public sealed record WindowsEditionInfo(string ProductName, string EditionId, int BuildNumber, bool SupportsAppLocker, bool SupportsAssignedAccess);

/// <summary>
/// Enforces Windows-supported kiosk, firewall, USB, application, and account policies
/// for a managed standard Windows customer account.
/// PRIVACY GUARANTEE: Never performs keylogging, credential interception, or covert surveillance.
/// </summary>
public sealed class WindowsPolicyEnforcer
{
    // REQUIRES WINDOWS TESTING: Inspects HKLM Windows NT CurrentVersion to verify edition compatibility before applying policies.
    public WindowsEditionInfo DetectWindowsEdition()
    {
        if (!OperatingSystem.IsWindows())
            return new WindowsEditionInfo("Non-Windows Build Host", "UNKNOWN", 0, false, false);

        using var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
        var productName = key?.GetValue("ProductName")?.ToString() ?? "Windows";
        var editionId = key?.GetValue("EditionID")?.ToString() ?? "Core";
        var buildStr = key?.GetValue("CurrentBuildNumber")?.ToString() ?? "0";
        _ = int.TryParse(buildStr, out var buildNumber);

        // AppLocker requires Windows 10/11 Enterprise or Education; Pro/Enterprise support Assigned Access & GPO.
        var supportsAppLocker = editionId.Contains("Enterprise", StringComparison.OrdinalIgnoreCase)
                                || editionId.Contains("Education", StringComparison.OrdinalIgnoreCase);
        var supportsAssignedAccess = supportsAppLocker
                                     || editionId.Contains("Professional", StringComparison.OrdinalIgnoreCase);

        return new WindowsEditionInfo(productName, editionId, buildNumber, supportsAppLocker, supportsAssignedAccess);
    }

    // REQUIRES WINDOWS TESTING: Configures supported HKCU policies for the managed standard customer account
    // (Disables Task Manager, Control Panel Settings, and Registry Tools without unsafe Win32 API hooks).
    public void ApplyCustomerAccountPolicies(string customerUserSid, bool disableTaskMgr, bool disableSettings, bool disableSoftwareInstall)
    {
        if (!OperatingSystem.IsWindows()) return;

        using var systemKey = Registry.Users.CreateSubKey($@"{customerUserSid}\Software\Microsoft\Windows\CurrentVersion\Policies\System");
        systemKey?.SetValue("DisableTaskMgr", disableTaskMgr ? 1 : 0, RegistryValueKind.DWord);
        systemKey?.SetValue("DisableRegistryTools", disableSettings ? 1 : 0, RegistryValueKind.DWord);

        using var explorerKey = Registry.Users.CreateSubKey($@"{customerUserSid}\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer");
        explorerKey?.SetValue("NoControlPanel", disableSettings ? 1 : 0, RegistryValueKind.DWord);

        if (disableSoftwareInstall)
        {
            using var installerKey = Registry.LocalMachine.CreateSubKey(@"SOFTWARE\Policies\Microsoft\Windows\Installer");
            installerKey?.SetValue("DisableMSI", 2, RegistryValueKind.DWord);
        }
    }

    // REQUIRES WINDOWS TESTING: Enforces USB Mass Storage restriction via supported Windows USBSTOR driver Start value.
    public void SetUsbStorageBlocked(bool blocked)
    {
        if (!OperatingSystem.IsWindows()) return;
        using var key = Registry.LocalMachine.CreateSubKey(@"SYSTEM\CurrentControlSet\Services\USBSTOR");
        key?.SetValue("Start", blocked ? 4 : 3, RegistryValueKind.DWord);
    }

    // REQUIRES WINDOWS TESTING: Uses Windows Defender Firewall (netsh advfirewall) to block/restore customer internet access
    // while keeping the GADSA Agent cloud endpoint permitted.
    public void SetCustomerInternetAccess(bool allowInternet, string cloudHostIp)
    {
        if (!OperatingSystem.IsWindows()) return;
        if (!allowInternet)
        {
            RunProcess("netsh", $"advfirewall firewall add rule name=\"GADSA_Allow_Cloud\" dir=out action=allow remoteip={cloudHostIp}");
            RunProcess("netsh", "advfirewall firewall add rule name=\"GADSA_Block_Customer_Web\" dir=out action=block protocol=TCP remoteport=80,443");
        }
        else
        {
            RunProcess("netsh", "advfirewall firewall delete rule name=\"GADSA_Block_Customer_Web\"");
        }
    }

    // REQUIRES WINDOWS TESTING: Terminates disallowed customer processes cleanly without modifying OS kernel structures.
    public int CloseDisallowedApplication(string processName)
    {
        var sanitized = Path.GetFileNameWithoutExtension(processName);
        var closed = 0;
        foreach (var proc in Process.GetProcessesByName(sanitized))
        {
            try
            {
                proc.Kill(entireProcessTree: true);
                closed++;
            }
            catch
            {
                // Ignore protected system processes
            }
        }
        return closed;
    }

    // REQUIRES WINDOWS TESTING: Executes supported Windows restart/shutdown commands.
    public void RestartWorkstation() => RunProcess("shutdown.exe", "/r /t 5 /c \"GADSA Cyber Timer administrative restart\"");
    public void ShutdownWorkstation() => RunProcess("shutdown.exe", "/s /t 5 /c \"GADSA Cyber Timer administrative shutdown\"");

    private static void RunProcess(string fileName, string arguments)
    {
        if (!OperatingSystem.IsWindows()) return;
        using var proc = Process.Start(new ProcessStartInfo
        {
            FileName = fileName,
            Arguments = arguments,
            CreateNoWindow = true,
            UseShellExecute = false
        });
        proc?.WaitForExit(10_000);
    }
}
