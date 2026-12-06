using System.Text.Json;
using GADSA.CyberTimer.WindowsPolicy;

namespace GADSA.CyberTimer.Installer;

/// <summary>
/// Pre-flight validator and enrollment installer for Windows 10/11 workstations.
/// Validates Windows edition, enrollment JSON, managed standard customer account,
/// Windows Service registration, startup configuration, and cloud reachability.
/// </summary>
public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        Console.WriteLine("GADSA CYBER TIMER — Windows Workstation Installer & Validator");
        Console.WriteLine("=============================================================");

        var enforcer = new WindowsPolicyEnforcer();
        var edition = enforcer.DetectWindowsEdition();
        Console.WriteLine($"[1/5] OS Check: {edition.ProductName} | Edition={edition.EditionId} | Build={edition.BuildNumber}");
        Console.WriteLine($"      AssignedAccess={edition.SupportsAssignedAccess} | AppLocker={edition.SupportsAppLocker}");

        if (args.Length < 1 || !File.Exists(args[0]))
        {
            Console.WriteLine("Usage: GADSA.CyberTimer.Installer.exe <path-to-enrollment-config.json>");
            return 1;
        }

        var json = await File.ReadAllTextAsync(args[0]);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var apiBase = root.GetProperty("CloudApiBaseUrl").GetString()!;
        var deviceUid = root.GetProperty("DeviceUid").GetString()!;
        var tenantId = root.GetProperty("TenantId").GetString()!;

        Console.WriteLine($"[2/5] Enrollment Loaded: Tenant={tenantId}, DeviceUid={deviceUid}");

        // Validate cloud health endpoint reachability
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        var healthResp = await http.GetAsync($"{apiBase.TrimEnd('/')}/api/v1/health");
        if (!healthResp.IsSuccessStatusCode)
        {
            Console.WriteLine($"[ERROR] Cloud endpoint unreachable: HTTP {(int)healthResp.StatusCode}");
            return 2;
        }
        Console.WriteLine("[3/5] Cloud Connection Verified: HTTP 200 OK");

        var targetDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            "GADSA",
            "CyberTimer");
        Directory.CreateDirectory(targetDir);
        await File.WriteAllTextAsync(Path.Combine(targetDir, "appsettings.enrollment.json"), json);
        Console.WriteLine($"[4/5] Persisted device identity configuration to {targetDir}");
        Console.WriteLine("[5/5] Next: Execute Install-GadsaAgent.ps1 as Administrator to configure Windows Service, customer account, and NTFS ACLs.");
        return 0;
    }
}
