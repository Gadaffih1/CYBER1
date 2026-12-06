using System.Net.Http.Json;
using System.Text.Json;
using GADSA.CyberTimer.WindowsPolicy;

namespace GADSA.CyberTimer.Installer;

/// <summary>
/// Autonomous pre-flight validator and enrollment installer for Windows 10/11 workstations.
/// Supports two tenant-owned deployment modes without Super Admin intervention:
///   1. --install-code <GCT-XXXX-XXXX-XXXX> --server-url <https://...> [--pc-name <name>] [--pc-number <n>]
///      Enrolls the workstation directly against POST /api/v1/agent/enroll, binding it automatically
///      to the tenantId and branchId attached to the business owner's installation code.
///   2. <path-to-enrollment-config.json> (or --enrollment-file <path>)
///      Installs using a pre-downloaded enrollment JSON configuration.
/// </summary>
public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        Console.WriteLine("GADSA CYBER TIMER — Autonomous Windows Workstation Installer & Validator");
        Console.WriteLine("========================================================================");

        var enforcer = new WindowsPolicyEnforcer();
        var edition = enforcer.DetectWindowsEdition();
        Console.WriteLine($"[1/5] OS Check: {edition.ProductName} | Edition={edition.EditionId} | Build={edition.BuildNumber}");
        Console.WriteLine($"      AssignedAccess={edition.SupportsAssignedAccess} | AppLocker={edition.SupportsAppLocker}");

        if (args.Length < 1)
        {
            PrintUsage();
            return 1;
        }

        string enrollmentJson;
        string apiBase;
        string deviceUid;
        string tenantId;

        var installCode = GetArgValue(args, "--install-code");
        var serverUrl = GetArgValue(args, "--server-url");
        var enrollmentFile = GetArgValue(args, "--enrollment-file") ?? (!args[0].StartsWith("--") ? args[0] : null);

        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };

        if (!string.IsNullOrWhiteSpace(installCode))
        {
            if (string.IsNullOrWhiteSpace(serverUrl))
            {
                Console.WriteLine("[ERROR] --server-url is required when using --install-code.");
                PrintUsage();
                return 1;
            }

            var pcName = GetArgValue(args, "--pc-name") ?? Environment.MachineName;
            var pcNumberRaw = GetArgValue(args, "--pc-number");
            int? pcNumber = int.TryParse(pcNumberRaw, out var parsedNum) && parsedNum > 0 ? parsedNum : null;

            apiBase = serverUrl.TrimEnd('/');
            Console.WriteLine($"[2/5] Enrolling workstation '{pcName}' autonomously with installation code...");

            var enrollPayload = new
            {
                installCode = installCode.Trim(),
                computerName = pcName,
                computerNumber = pcNumber,
                hostname = Environment.MachineName,
                osVersion = $"{edition.ProductName} ({edition.EditionId}, Build {edition.BuildNumber})",
                agentVersion = "1.4.0-win"
            };

            var enrollResp = await http.PostAsJsonAsync($"{apiBase}/api/v1/agent/enroll", enrollPayload);
            var enrollBody = await enrollResp.Content.ReadAsStringAsync();

            if (!enrollResp.IsSuccessStatusCode)
            {
                Console.WriteLine($"[ERROR] Autonomous enrollment failed (HTTP {(int)enrollResp.StatusCode}): {enrollBody}");
                return 2;
            }

            using var enrollDoc = JsonDocument.Parse(enrollBody);
            if (!enrollDoc.RootElement.TryGetProperty("enrollmentConfig", out var configEl))
            {
                Console.WriteLine("[ERROR] Server response did not contain enrollmentConfig.");
                return 2;
            }

            enrollmentJson = JsonSerializer.Serialize(configEl, new JsonSerializerOptions { WriteIndented = true });
            tenantId = configEl.GetProperty("TenantId").GetString() ?? "";
            deviceUid = configEl.GetProperty("DeviceUid").GetString() ?? "";
            Console.WriteLine($"      Enrolled successfully! Tenant={tenantId}, DeviceUid={deviceUid}");
        }
        else if (!string.IsNullOrWhiteSpace(enrollmentFile) && File.Exists(enrollmentFile))
        {
            enrollmentJson = await File.ReadAllTextAsync(enrollmentFile);
            using var doc = JsonDocument.Parse(enrollmentJson);
            var root = doc.RootElement;
            apiBase = root.GetProperty("CloudApiBaseUrl").GetString()!;
            deviceUid = root.GetProperty("DeviceUid").GetString()!;
            tenantId = root.GetProperty("TenantId").GetString()!;
            Console.WriteLine($"[2/5] Enrollment Loaded: Tenant={tenantId}, DeviceUid={deviceUid}");
        }
        else
        {
            PrintUsage();
            return 1;
        }

        // Validate server health endpoint reachability
        var healthResp = await http.GetAsync($"{apiBase.TrimEnd('/')}/api/v1/health");
        if (!healthResp.IsSuccessStatusCode)
        {
            Console.WriteLine($"[ERROR] Server health endpoint unreachable: HTTP {(int)healthResp.StatusCode}");
            return 3;
        }
        Console.WriteLine("[3/5] Server Connection Verified: HTTP 200 OK");

        var targetDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            "GADSA",
            "CyberTimer");
        Directory.CreateDirectory(targetDir);
        var targetFile = Path.Combine(targetDir, "appsettings.enrollment.json");
        await File.WriteAllTextAsync(targetFile, enrollmentJson);

        Console.WriteLine($"[4/5] Persisted device identity configuration to {targetFile}");
        Console.WriteLine("[5/5] Next: Execute Install-GadsaAgent.ps1 as Administrator to configure Windows Service, customer account, and NTFS ACLs.");
        return 0;
    }

    private static string? GetArgValue(string[] args, string flag)
    {
        for (var i = 0; i < args.Length - 1; i++)
        {
            if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase))
            {
                return args[i + 1];
            }
        }
        return null;
    }

    private static void PrintUsage()
    {
        Console.WriteLine("Usage:");
        Console.WriteLine("  Autonomous code enrollment:");
        Console.WriteLine("    GADSA.CyberTimer.Installer.exe --install-code <GCT-XXXX-XXXX-XXXX> --server-url <https://host> [--pc-name <PC-01>] [--pc-number <1>]");
        Console.WriteLine("  Pre-generated enrollment JSON:");
        Console.WriteLine("    GADSA.CyberTimer.Installer.exe <path-to-enrollment-config.json>");
    }
}
