using Microsoft.Data.Sqlite;

namespace GADSA.CyberTimer.LocalDatabase;

public sealed record LocalDeviceIdentity(
    string TenantId,
    string BranchId,
    string WorkstationId,
    string DeviceUid,
    int ComputerNumber,
    string BusinessName);

public sealed record ActiveSessionRecord(
    string SessionId,
    string CustomerName,
    int AllocatedSeconds,
    int RemainingSeconds,
    DateTimeOffset ExpiresAtUtc,
    bool IsPaused,
    DateTimeOffset LastValidServerTimeUtc);

public sealed record PendingSyncEvent(long Id, string EventType, string PayloadJson, string CreatedAtUtc);

/// <summary>
/// Local SQLite database persisted under C:\ProgramData\GADSA\CyberTimer\agent_state.db
/// with NTFS ACL lockdown (SYSTEM + Administrators only).
/// Persists device identity, active authorised session, monotonic expiry, last valid server time,
/// pending offline sync events, acknowledged commands (idempotency), and policy configuration.
/// </summary>
public sealed class LocalStateStore
{
    private readonly string _connectionString;

    public LocalStateStore(string dbPath)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(dbPath)!);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = dbPath,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Shared
        }.ToString();
        InitializeSchema();
    }

    private void InitializeSchema()
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS device_identity (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                tenant_id TEXT NOT NULL,
                branch_id TEXT NOT NULL,
                workstation_id TEXT NOT NULL,
                device_uid TEXT NOT NULL,
                computer_number INTEGER NOT NULL,
                business_name TEXT NOT NULL,
                last_server_time_utc TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS current_session (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                session_id TEXT NOT NULL,
                customer_name TEXT NOT NULL,
                allocated_seconds INTEGER NOT NULL,
                remaining_seconds INTEGER NOT NULL,
                expires_at_utc TEXT NOT NULL,
                is_paused INTEGER NOT NULL DEFAULT 0,
                last_server_time_utc TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS acknowledged_commands (
                command_id TEXT PRIMARY KEY,
                command_type TEXT NOT NULL,
                status TEXT NOT NULL,
                acknowledged_at_utc TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS pending_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_type TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at_utc TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS local_policies (
                policy_key TEXT PRIMARY KEY,
                policy_json TEXT NOT NULL,
                updated_at_utc TEXT NOT NULL
            );
            """;
        cmd.ExecuteNonQuery();
    }

    public bool IsCommandAlreadyExecuted(string commandId)
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT COUNT(1) FROM acknowledged_commands WHERE command_id = $id";
        cmd.Parameters.AddWithValue("$id", commandId);
        return Convert.ToInt32(cmd.ExecuteScalar()) > 0;
    }

    public void RecordAcknowledgedCommand(string commandId, string commandType, string status)
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT OR REPLACE INTO acknowledged_commands (command_id, command_type, status, acknowledged_at_utc)
            VALUES ($id, $type, $status, $at)
            """;
        cmd.Parameters.AddWithValue("$id", commandId);
        cmd.Parameters.AddWithValue("$type", commandType);
        cmd.Parameters.AddWithValue("$status", status);
        cmd.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToString("O"));
        cmd.ExecuteNonQuery();
    }

    public void SaveCurrentSession(ActiveSessionRecord session)
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT OR REPLACE INTO current_session
            (id, session_id, customer_name, allocated_seconds, remaining_seconds, expires_at_utc, is_paused, last_server_time_utc)
            VALUES (1, $sid, $cust, $alloc, $rem, $exp, $paused, $srv)
            """;
        cmd.Parameters.AddWithValue("$sid", session.SessionId);
        cmd.Parameters.AddWithValue("$cust", session.CustomerName);
        cmd.Parameters.AddWithValue("$alloc", session.AllocatedSeconds);
        cmd.Parameters.AddWithValue("$rem", session.RemainingSeconds);
        cmd.Parameters.AddWithValue("$exp", session.ExpiresAtUtc.ToString("O"));
        cmd.Parameters.AddWithValue("$paused", session.IsPaused ? 1 : 0);
        cmd.Parameters.AddWithValue("$srv", session.LastValidServerTimeUtc.ToString("O"));
        cmd.ExecuteNonQuery();
    }

    public ActiveSessionRecord? LoadCurrentSession()
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT session_id, customer_name, allocated_seconds, remaining_seconds, expires_at_utc, is_paused, last_server_time_utc FROM current_session WHERE id = 1";
        using var reader = cmd.ExecuteReader();
        if (!reader.Read()) return null;

        return new ActiveSessionRecord(
            reader.GetString(0),
            reader.GetString(1),
            reader.GetInt32(2),
            reader.GetInt32(3),
            DateTimeOffset.Parse(reader.GetString(4)),
            reader.GetInt32(5) == 1,
            DateTimeOffset.Parse(reader.GetString(6)));
    }

    public void ClearCurrentSession()
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM current_session WHERE id = 1";
        cmd.ExecuteNonQuery();
    }

    public void EnqueueOfflineEvent(string eventType, string payloadJson)
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "INSERT INTO pending_events (event_type, payload_json, created_at_utc) VALUES ($t, $p, $at)";
        cmd.Parameters.AddWithValue("$t", eventType);
        cmd.Parameters.AddWithValue("$p", payloadJson);
        cmd.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToString("O"));
        cmd.ExecuteNonQuery();
    }

    public List<PendingSyncEvent> GetPendingEvents(int maxCount = 50)
    {
        var list = new List<PendingSyncEvent>();
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT id, event_type, payload_json, created_at_utc FROM pending_events ORDER BY id ASC LIMIT $lim";
        cmd.Parameters.AddWithValue("$lim", maxCount);
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new PendingSyncEvent(reader.GetInt64(0), reader.GetString(1), reader.GetString(2), reader.GetString(3)));
        }
        return list;
    }

    public void DeletePendingEvent(long id)
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM pending_events WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.ExecuteNonQuery();
    }
}
