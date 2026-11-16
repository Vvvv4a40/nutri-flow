using NutriFlow.Infrastructure.Ai;

namespace NutriFlow.Api.Services.Ai;

public sealed class AiQuotaExceededException(AiUsageKind kind, TimeSpan retryAfter)
    : Exception($"The daily limit of {kind} requests is used up.")
{
    public AiUsageKind Kind { get; } = kind;

    // until midnight of the limits' zone
    public TimeSpan RetryAfter { get; } = retryAfter;
}

public sealed record AiUsageItem(AiUsageKind Kind, int Used, int Limit);

// the daily limits of the shared key. An attempt is spent before the provider is called, so parallel requests cannot
// all pass on the last attempt, and given back when the provider fails, so a failure costs the user nothing.
// With their own key the user has no limit
public sealed class AiQuota(AiUsageStore usage, AiAccess access, AiQuotaSettings settings, TimeProvider time)
{
    public DateTimeOffset NextResetUtc => AiQuotaDay.NextResetUtc(time.GetUtcNow(), settings.TimeZoneInfo);

    public async Task<T> RunAsync<T>(AiUsageKind kind, Func<Task<T>> call, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(call);

        if (await access.GetPersonalKeyAsync(cancellationToken) is not null)
        {
            return await call();
        }

        DateTimeOffset now = time.GetUtcNow();
        DateOnly day = AiQuotaDay.Of(now, settings.TimeZoneInfo);
        if (await usage.TryConsumeAsync(day, kind, settings.LimitOf(kind), cancellationToken) is null)
        {
            throw new AiQuotaExceededException(kind, AiQuotaDay.NextResetUtc(now, settings.TimeZoneInfo) - now);
        }

        try
        {
            return await call();
        }
        // a failure of the provider gives the attempt back, the day it was spent on even if midnight passed meanwhile.
        // A request the user broke off keeps it: the provider may have done the work, and aborting must not be a way
        // to spend the shared key for free
        catch when (!cancellationToken.IsCancellationRequested)
        {
            await usage.RefundAsync(day, kind, CancellationToken.None);
            throw;
        }
    }

    public async Task<IReadOnlyList<AiUsageItem>> GetTodayAsync(CancellationToken cancellationToken)
    {
        DateOnly day = AiQuotaDay.Of(time.GetUtcNow(), settings.TimeZoneInfo);
        IReadOnlyDictionary<AiUsageKind, int> used = await usage.GetAsync(day, cancellationToken);
        return Enum.GetValues<AiUsageKind>()
            .Select(kind => new AiUsageItem(kind, used.GetValueOrDefault(kind), settings.LimitOf(kind)))
            .ToArray();
    }
}
