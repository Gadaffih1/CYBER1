using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace GADSA.CyberTimer.Security;

public sealed record SignedCommandEnvelope(
    string CommandId,
    string TenantId,
    string WorkstationId,
    string DeviceUid,
    string CommandType,
    Dictionary<string, object?> Payload,
    string IssuedAt,
    string ExpiresAt,
    string Nonce,
    string Signature);

/// <summary>
/// Authenticates cloud commands using HMAC-SHA256, tenant/device binding,
/// timestamp expiry enforcement, anti-replay nonce tracking, and Windows DPAPI secret storage.
/// </summary>
public sealed class CommandAuthenticator
{
    private readonly string _expectedTenantId;
    private readonly string _expectedDeviceUid;
    private readonly byte[] _hmacSecretBytes;
    private readonly ConcurrentDictionary<string, DateTimeOffset> _consumedNonces = new();

    public CommandAuthenticator(string tenantId, string deviceUid, string hmacSecret)
    {
        _expectedTenantId = tenantId;
        _expectedDeviceUid = deviceUid;
        _hmacSecretBytes = Encoding.UTF8.GetBytes(hmacSecret);
    }

    public (bool Valid, string? Reason) ValidateCommand(SignedCommandEnvelope envelope)
    {
        if (!string.Equals(envelope.TenantId, _expectedTenantId, StringComparison.Ordinal))
            return (false, "Tenant identity mismatch.");

        if (!string.Equals(envelope.DeviceUid, _expectedDeviceUid, StringComparison.Ordinal))
            return (false, "Device UID mismatch.");

        if (!DateTimeOffset.TryParse(envelope.ExpiresAt, out var expiresAt) || expiresAt < DateTimeOffset.UtcNow)
            return (false, "Command expired before execution.");

        PruneNonces();
        if (!_consumedNonces.TryAdd(envelope.Nonce, expiresAt))
            return (false, "Replay detected: command nonce already processed.");

        var canonical = string.Join('|',
            envelope.CommandId,
            envelope.TenantId,
            envelope.DeviceUid,
            envelope.CommandType,
            envelope.IssuedAt,
            envelope.ExpiresAt,
            envelope.Nonce,
            JsonSerializer.Serialize(envelope.Payload ?? new Dictionary<string, object?>()));

        using var hmac = new HMACSHA256(_hmacSecretBytes);
        var expectedBytes = Encoding.UTF8.GetBytes(
            Convert.ToHexString(hmac.ComputeHash(Encoding.UTF8.GetBytes(canonical))).ToLowerInvariant());
        var providedBytes = Encoding.UTF8.GetBytes(envelope.Signature.ToLowerInvariant());

        if (!CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes))
            return (false, "HMAC-SHA256 signature verification failed.");

        return (true, null);
    }

    // REQUIRES WINDOWS TESTING: DPAPI LocalMachine scope protects device HMAC secret at rest on Windows 10/11.
    public static byte[] ProtectSecretForMachine(string plainSecret)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Windows DPAPI requires Windows 10 or Windows 11.");

        var raw = Encoding.UTF8.GetBytes(plainSecret);
        return ProtectedData.Protect(raw, optionalEntropy: null, DataProtectionScope.LocalMachine);
    }

    // REQUIRES WINDOWS TESTING: Unprotects DPAPI LocalMachine secret under Windows Service account.
    public static string UnprotectSecretForMachine(byte[] protectedBytes)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Windows DPAPI requires Windows 10 or Windows 11.");

        var raw = ProtectedData.Unprotect(protectedBytes, optionalEntropy: null, DataProtectionScope.LocalMachine);
        return Encoding.UTF8.GetString(raw);
    }

    private void PruneNonces()
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var pair in _consumedNonces)
        {
            if (pair.Value <= now)
                _consumedNonces.TryRemove(pair.Key, out _);
        }
    }
}
