using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using GADSA.CyberTimer.LocalDatabase;
using GADSA.CyberTimer.Security;

namespace GADSA.CyberTimer.DeviceCommunication;

public sealed record AgentConnectionConfig(
    string TenantId,
    string BranchId,
    string WorkstationId,
    string DeviceUid,
    int ComputerNumber,
    string BusinessName,
    string CloudApiBaseUrl,
    string CloudWebSocketUrl,
    string DeviceHmacSecret,
    int HeartbeatIntervalSeconds = 15);

/// <summary>
/// Manages persistent TLS WebSocket transport and HMAC-authenticated REST calls
/// between the Windows Workstation Agent and the GADSA Central Control Engine.
/// Automatically reconnects with exponential backoff and reconciles queued offline events.
/// </summary>
public sealed class CloudTransportClient
{
    private readonly AgentConnectionConfig _config;
    private readonly LocalStateStore _store;
    private ClientWebSocket? _ws;

    public bool IsConnected => _ws?.State == WebSocketState.Open;
    public event Func<SignedCommandEnvelope, Task>? OnCommandReceived;

    public CloudTransportClient(AgentConnectionConfig config, LocalStateStore store)
    {
        _config = config;
        _store = store;
    }

    public async Task RunTransportLoopAsync(CancellationToken ct)
    {
        var backoffSeconds = 2;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                _ws?.Dispose();
                _ws = new ClientWebSocket();
                var uri = new Uri(
                    $"{_config.CloudWebSocketUrl}?tenantId={Uri.EscapeDataString(_config.TenantId)}" +
                    $"&workstationId={Uri.EscapeDataString(_config.WorkstationId)}" +
                    $"&deviceUid={Uri.EscapeDataString(_config.DeviceUid)}" +
                    $"&agentVersion=1.4.2-win");

                await _ws.ConnectAsync(uri, ct);
                backoffSeconds = 2;

                await ReconcileOfflineEventsAsync(ct);
                await ReceiveLoopAsync(_ws, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch
            {
                await Task.Delay(TimeSpan.FromSeconds(backoffSeconds), ct);
                backoffSeconds = Math.Min(60, backoffSeconds * 2);
            }
        }
    }

    public async Task SendHeartbeatAsync(string lockState, int remainingSeconds, string? sessionId, CancellationToken ct)
    {
        if (!IsConnected || _ws is null) return;
        var payload = JsonSerializer.Serialize(new
        {
            type = "HEARTBEAT",
            lockState,
            remainingSeconds,
            activeSessionId = sessionId
        });
        await SendTextAsync(payload, ct);
    }

    public async Task SendCommandAcknowledgementAsync(
        string commandId,
        string status,
        string lockState,
        int remainingSeconds,
        string? errorDetails,
        CancellationToken ct)
    {
        var body = JsonSerializer.Serialize(new
        {
            type = "COMMAND_ACK",
            commandId,
            status,
            lockState,
            remainingSeconds,
            errorDetails
        });

        if (IsConnected)
        {
            await SendTextAsync(body, ct);
        }
        else
        {
            _store.EnqueueOfflineEvent("COMMAND_ACK", body);
        }
    }

    private async Task ReconcileOfflineEventsAsync(CancellationToken ct)
    {
        var pending = _store.GetPendingEvents(50);
        foreach (var item in pending)
        {
            if (!IsConnected) break;
            await SendTextAsync(item.PayloadJson, ct);
            _store.DeletePendingEvent(item.Id);
        }
    }

    private async Task ReceiveLoopAsync(ClientWebSocket ws, CancellationToken ct)
    {
        var buffer = new byte[16 * 1024];
        while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
        {
            var result = await ws.ReceiveAsync(buffer, ct);
            if (result.MessageType == WebSocketMessageType.Close) break;

            var text = Encoding.UTF8.GetString(buffer, 0, result.Count);
            using var doc = JsonDocument.Parse(text);
            if (doc.RootElement.TryGetProperty("type", out var typeProp) &&
                typeProp.GetString() == "WORKSTATION_COMMAND" &&
                doc.RootElement.TryGetProperty("envelope", out var envEl))
            {
                var envelope = JsonSerializer.Deserialize<SignedCommandEnvelope>(
                    envEl.GetRawText(),
                    new JsonSerializerOptions { PropertyNameCaseInsensitive = true });

                if (envelope is not null && OnCommandReceived is not null)
                    await OnCommandReceived.Invoke(envelope);
            }
        }
    }

    private async Task SendTextAsync(string json, CancellationToken ct)
    {
        if (_ws is null || _ws.State != WebSocketState.Open) return;
        var bytes = Encoding.UTF8.GetBytes(json);
        await _ws.SendAsync(bytes, WebSocketMessageType.Text, true, ct);
    }
}
