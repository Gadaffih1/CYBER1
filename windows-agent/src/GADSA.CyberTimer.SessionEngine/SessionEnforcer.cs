using System.Diagnostics;
using GADSA.CyberTimer.LocalDatabase;

namespace GADSA.CyberTimer.SessionEngine;

public enum WorkstationLockState
{
    LOCKED,
    UNLOCKED,
    PAUSED,
    SUSPENDED,
    MAINTENANCE
}

/// <summary>
/// Monotonic session timer engine.
/// Uses Stopwatch ticks (immune to Windows wall-clock rollbacks) and SQLite persistence
/// so authorised sessions continue during temporary internet failure and ALWAYS lock upon expiry.
/// Offline mode NEVER permits new sessions or unauthorised time extensions.
/// </summary>
public sealed class SessionEnforcer
{
    private readonly LocalStateStore _store;
    private readonly object _gate = new();
    private readonly Stopwatch _monotonicClock = Stopwatch.StartNew();
    private long _lastTickElapsedSeconds;

    public WorkstationLockState LockState { get; private set; } = WorkstationLockState.LOCKED;
    public ActiveSessionRecord? CurrentSession { get; private set; }

    public event Action<string>? OnSessionExpired;

    public SessionEnforcer(LocalStateStore store)
    {
        _store = store;
        RecoverPersistedSession();
    }

    /// <summary>
    /// Safely recovers after Windows restarts or service recovery.
    /// If a previously authorised session still has valid time remaining, restores it;
    /// otherwise locks the workstation immediately.
    /// </summary>
    private void RecoverPersistedSession()
    {
        var saved = _store.LoadCurrentSession();
        if (saved is null || saved.RemainingSeconds <= 0 || saved.ExpiresAtUtc <= DateTimeOffset.UtcNow)
        {
            _store.ClearCurrentSession();
            LockState = WorkstationLockState.LOCKED;
            CurrentSession = null;
            return;
        }

        CurrentSession = saved;
        LockState = saved.IsPaused ? WorkstationLockState.PAUSED : WorkstationLockState.UNLOCKED;
    }

    public void StartAuthorisedSession(string sessionId, string customerName, int durationSeconds, DateTimeOffset serverTimeUtc)
    {
        lock (_gate)
        {
            if (LockState == WorkstationLockState.SUSPENDED)
                throw new InvalidOperationException("Cannot start session: workstation is administratively suspended.");

            var record = new ActiveSessionRecord(
                sessionId,
                customerName,
                durationSeconds,
                durationSeconds,
                serverTimeUtc.AddSeconds(durationSeconds),
                IsPaused: false,
                LastValidServerTimeUtc: serverTimeUtc);

            CurrentSession = record;
            LockState = WorkstationLockState.UNLOCKED;
            _lastTickElapsedSeconds = (long)_monotonicClock.Elapsed.TotalSeconds;
            _store.SaveCurrentSession(record);
        }
    }

    public void AdjustTime(int deltaSeconds, bool isCloudAuthenticated)
    {
        if (!isCloudAuthenticated)
            throw new UnauthorizedAccessException("Offline mode prohibits unauthorised time extensions.");

        lock (_gate)
        {
            if (CurrentSession is null) return;
            var updatedRemaining = Math.Max(0, CurrentSession.RemainingSeconds + deltaSeconds);
            CurrentSession = CurrentSession with
            {
                RemainingSeconds = updatedRemaining,
                ExpiresAtUtc = CurrentSession.ExpiresAtUtc.AddSeconds(deltaSeconds)
            };
            _store.SaveCurrentSession(CurrentSession);

            if (updatedRemaining == 0)
            {
                ForceLock("TIME_DEDUCTED_TO_ZERO");
            }
        }
    }

    public void PauseTimer()
    {
        lock (_gate)
        {
            if (CurrentSession is null) return;
            CurrentSession = CurrentSession with { IsPaused = true };
            LockState = WorkstationLockState.PAUSED;
            _store.SaveCurrentSession(CurrentSession);
        }
    }

    public void ResumeTimer()
    {
        lock (_gate)
        {
            if (CurrentSession is null || LockState == WorkstationLockState.SUSPENDED) return;
            CurrentSession = CurrentSession with { IsPaused = false };
            LockState = WorkstationLockState.UNLOCKED;
            _lastTickElapsedSeconds = (long)_monotonicClock.Elapsed.TotalSeconds;
            _store.SaveCurrentSession(CurrentSession);
        }
    }

    public void SuspendWorkstation()
    {
        lock (_gate)
        {
            LockState = WorkstationLockState.SUSPENDED;
            if (CurrentSession is not null)
            {
                CurrentSession = CurrentSession with { IsPaused = true };
                _store.SaveCurrentSession(CurrentSession);
            }
        }
    }

    public void ReinstateWorkstation()
    {
        lock (_gate)
        {
            LockState = CurrentSession is { RemainingSeconds: > 0 }
                ? WorkstationLockState.UNLOCKED
                : WorkstationLockState.LOCKED;
        }
    }

    public void ForceLock(string reason)
    {
        string? expiredSessionId = null;
        lock (_gate)
        {
            expiredSessionId = CurrentSession?.SessionId;
            CurrentSession = null;
            LockState = WorkstationLockState.LOCKED;
            _store.ClearCurrentSession();
            _store.EnqueueOfflineEvent("SESSION_LOCKED", $"{{\"reason\":\"{reason}\",\"sessionId\":\"{expiredSessionId}\"}}");
        }

        if (expiredSessionId is not null)
            OnSessionExpired?.Invoke(expiredSessionId);
    }

    public void Tick()
    {
        string? expiredId = null;
        lock (_gate)
        {
            var nowElapsed = (long)_monotonicClock.Elapsed.TotalSeconds;
            var delta = Math.Max(0, (int)(nowElapsed - _lastTickElapsedSeconds));
            _lastTickElapsedSeconds = nowElapsed;

            if (LockState != WorkstationLockState.UNLOCKED || CurrentSession is null || CurrentSession.IsPaused || delta == 0)
                return;

            var nextRemaining = Math.Max(0, CurrentSession.RemainingSeconds - delta);
            CurrentSession = CurrentSession with { RemainingSeconds = nextRemaining };

            if (nextRemaining % 10 == 0 || nextRemaining == 0)
                _store.SaveCurrentSession(CurrentSession);

            if (nextRemaining == 0)
            {
                expiredId = CurrentSession.SessionId;
                CurrentSession = null;
                LockState = WorkstationLockState.LOCKED;
                _store.ClearCurrentSession();
                _store.EnqueueOfflineEvent("SESSION_EXPIRED", $"{{\"sessionId\":\"{expiredId}\"}}");
            }
        }

        if (expiredId is not null)
            OnSessionExpired?.Invoke(expiredId);
    }
}
