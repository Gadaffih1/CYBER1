using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using GADSA.CyberTimer.DeviceCommunication;
using GADSA.CyberTimer.LocalDatabase;
using GADSA.CyberTimer.Security;
using GADSA.CyberTimer.SessionEngine;
using GADSA.CyberTimer.WindowsPolicy;

namespace GADSA.CyberTimer.AgentService;

/// <summary>
/// Core background Windows Worker Service enforcing paid sessions, real-time countdowns,
/// HMAC command authentication, idempotency, Windows policy rules, and IPC with CustomerShell.
/// </summary>
public sealed class AgentWorkerService : BackgroundService
{
    private const string ShellPipeName = "GADSA_CYBERTIMER_SHELL_IPC";
    private readonly ILogger<AgentWorkerService> _logger;
    private readonly LocalStateStore _store;
    private readonly SessionEnforcer _sessionEngine;
    private readonly WindowsPolicyEnforcer _policyEnforcer;
    private readonly AgentConnectionConfig _config;
    private readonly CommandAuthenticator _authenticator;
    private readonly CloudTransportClient _transport;

    public AgentWorkerService(ILogger<AgentWorkerService> logger, IConfiguration configuration)
    {
        _logger = logger;
        var dataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            "GADSA",
            "CyberTimer");

        _config = configuration.GetSection("GadsaAgent").Get<AgentConnectionConfig>()
            ?? new AgentConnectionConfig(
                TenantId: "unprovisioned",
                BranchId: "unprovisioned",
                WorkstationId: "unprovisioned",
                DeviceUid: Environment.MachineName,
                ComputerNumber: 1,
                BusinessName: "GADSA Cyber Timer",
                CloudApiBaseUrl: "https://localhost:3000",
                CloudWebSocketUrl: "wss://localhost:3000/ws/agent",
                DeviceHmacSecret: "PROVISION_VIA_INSTALLER");

        _store = new LocalStateStore(Path.Combine(dataDir, "agent_state.db"));
        _sessionEngine = new SessionEnforcer(_store);
        _policyEnforcer = new WindowsPolicyEnforcer();
        _authenticator = new CommandAuthenticator(_config.TenantId, _config.DeviceUid, _config.DeviceHmacSecret);
        _transport = new CloudTransportClient(_config, _store);

        _transport.OnCommandReceived += HandleSignedCommandAsync;
        _sessionEngine.OnSessionExpired += async sessionId =>
        {
            _logger.LogInformation("Session {SessionId} expired. Locking workstation and restoring CustomerShell.", sessionId);
            await NotifyCustomerShellAsync("LOCK", 0, "Session time expired. Please contact the attendant.");
        };
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var edition = _policyEnforcer.DetectWindowsEdition();
        _logger.LogInformation("GADSA Agent starting on {Product} ({Edition}, Build {Build})",
            edition.ProductName, edition.EditionId, edition.BuildNumber);

        var transportTask = _transport.RunTransportLoopAsync(stoppingToken);
        var heartbeatCounter = 0;

        while (!stoppingToken.IsCancellationRequested)
        {
            _sessionEngine.Tick();
            heartbeatCounter++;

            if (heartbeatCounter >= _config.HeartbeatIntervalSeconds)
            {
                heartbeatCounter = 0;
                await _transport.SendHeartbeatAsync(
                    _sessionEngine.LockState.ToString(),
                    _sessionEngine.CurrentSession?.RemainingSeconds ?? 0,
                    _sessionEngine.CurrentSession?.SessionId,
                    stoppingToken);
            }

            await Task.Delay(1000, stoppingToken);
        }

        await transportTask;
    }

    private async Task HandleSignedCommandAsync(SignedCommandEnvelope envelope)
    {
        // 1. Idempotency check
        if (_store.IsCommandAlreadyExecuted(envelope.CommandId))
        {
            _logger.LogWarning("Duplicate command {CommandId} ignored.", envelope.CommandId);
            return;
        }

        // 2. Cryptographic HMAC-SHA256, tenant-binding, expiry, and anti-replay check
        var (valid, reason) = _authenticator.ValidateCommand(envelope);
        if (!valid)
        {
            _logger.LogWarning("Rejected command {CommandId}: {Reason}", envelope.CommandId, reason);
            await _transport.SendCommandAcknowledgementAsync(
                envelope.CommandId, "Failed", _sessionEngine.LockState.ToString(),
                _sessionEngine.CurrentSession?.RemainingSeconds ?? 0, reason, CancellationToken.None);
            return;
        }

        await _transport.SendCommandAcknowledgementAsync(
            envelope.CommandId, "Executing", _sessionEngine.LockState.ToString(),
            _sessionEngine.CurrentSession?.RemainingSeconds ?? 0, null, CancellationToken.None);

        try
        {
            switch (envelope.CommandType)
            {
                case "START_SESSION":
                case "UNLOCK":
                    var seconds = ReadIntPayload(envelope.Payload, "allocatedSeconds", 3600);
                    var customer = ReadStringPayload(envelope.Payload, "customerName", "Customer");
                    _sessionEngine.StartAuthorisedSession(envelope.CommandId, customer, seconds, DateTimeOffset.UtcNow);
                    await NotifyCustomerShellAsync("UNLOCK", seconds, $"Active session for {customer}");
                    break;

                case "LOCK":
                case "END_SESSION":
                    _sessionEngine.ForceLock(envelope.CommandType);
                    await NotifyCustomerShellAsync("LOCK", 0, "Workstation locked. Contact the attendant to begin.");
                    break;

                case "ADD_TIME":
                    var addSec = ReadIntPayload(envelope.Payload, "deltaSeconds", 900);
                    _sessionEngine.AdjustTime(addSec, isCloudAuthenticated: true);
                    break;

                case "DEDUCT_TIME":
                    var subSec = ReadIntPayload(envelope.Payload, "deltaSeconds", 300);
                    _sessionEngine.AdjustTime(-Math.Abs(subSec), isCloudAuthenticated: true);
                    break;

                case "PAUSE_TIMER":
                    _sessionEngine.PauseTimer();
                    await NotifyCustomerShellAsync("LOCK", _sessionEngine.CurrentSession?.RemainingSeconds ?? 0, "Session paused by attendant.");
                    break;

                case "RESUME_TIMER":
                    _sessionEngine.ResumeTimer();
                    await NotifyCustomerShellAsync("UNLOCK", _sessionEngine.CurrentSession?.RemainingSeconds ?? 0, "Session resumed.");
                    break;

                case "SUSPEND":
                    _sessionEngine.SuspendWorkstation();
                    await NotifyCustomerShellAsync("LOCK", 0, "Workstation administratively suspended.");
                    break;

                case "REINSTATE":
                    _sessionEngine.ReinstateWorkstation();
                    break;

                case "CLOSE_APPLICATION":
                    var procName = ReadStringPayload(envelope.Payload, "target", "");
                    if (!string.IsNullOrWhiteSpace(procName))
                        _policyEnforcer.CloseDisallowedApplication(procName);
                    break;

                case "DISABLE_INTERNET":
                    _policyEnforcer.SetCustomerInternetAccess(false, new Uri(_config.CloudApiBaseUrl).Host);
                    break;

                case "RESTORE_INTERNET":
                    _policyEnforcer.SetCustomerInternetAccess(true, new Uri(_config.CloudApiBaseUrl).Host);
                    break;

                case "MAINTENANCE_MODE":
                    _sessionEngine.ForceLock("MAINTENANCE_MODE");
                    await NotifyCustomerShellAsync("LOCK", 0, "Workstation in Maintenance Mode.");
                    break;

                case "RESTART":
                    _store.RecordAcknowledgedCommand(envelope.CommandId, envelope.CommandType, "Succeeded");
                    await _transport.SendCommandAcknowledgementAsync(
                        envelope.CommandId, "Succeeded", "LOCKED", 0, null, CancellationToken.None);
                    _policyEnforcer.RestartWorkstation();
                    return;

                case "SHUTDOWN":
                    _store.RecordAcknowledgedCommand(envelope.CommandId, envelope.CommandType, "Succeeded");
                    await _transport.SendCommandAcknowledgementAsync(
                        envelope.CommandId, "Succeeded", "LOCKED", 0, null, CancellationToken.None);
                    _policyEnforcer.ShutdownWorkstation();
                    return;
            }

            _store.RecordAcknowledgedCommand(envelope.CommandId, envelope.CommandType, "Succeeded");
            await _transport.SendCommandAcknowledgementAsync(
                envelope.CommandId,
                "Succeeded",
                _sessionEngine.LockState.ToString(),
                _sessionEngine.CurrentSession?.RemainingSeconds ?? 0,
                null,
                CancellationToken.None);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Command {CommandId} failed.", envelope.CommandId);
            await _transport.SendCommandAcknowledgementAsync(
                envelope.CommandId, "Failed", _sessionEngine.LockState.ToString(),
                _sessionEngine.CurrentSession?.RemainingSeconds ?? 0, ex.Message, CancellationToken.None);
        }
    }

    // REQUIRES WINDOWS TESTING: Named pipe IPC signaling the interactive CustomerShell desktop process.
    private static async Task NotifyCustomerShellAsync(string action, int remainingSeconds, string banner)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", ShellPipeName, PipeDirection.Out);
            await client.ConnectAsync(1500);
            var msg = JsonSerializer.Serialize(new { action, remainingSeconds, banner });
            var bytes = Encoding.UTF8.GetBytes(msg);
            await client.WriteAsync(bytes);
        }
        catch
        {
            // Shell reconnects and polls state if desktop session is transitioning
        }
    }

    private static int ReadIntPayload(Dictionary<string, object?> payload, string key, int fallback)
    {
        if (payload.TryGetValue(key, out var val) && val is JsonElement el && el.TryGetInt32(out var num))
            return num;
        return fallback;
    }

    private static string ReadStringPayload(Dictionary<string, object?> payload, string key, string fallback)
    {
        if (payload.TryGetValue(key, out var val) && val is JsonElement el && el.ValueKind == JsonValueKind.String)
            return el.GetString() ?? fallback;
        return fallback;
    }
}
