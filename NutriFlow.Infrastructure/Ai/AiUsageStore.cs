using Microsoft.EntityFrameworkCore;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Infrastructure.Ai;

// daily counters of the shared ai key. Spending is one statement that checks and increments together, so parallel
// requests of one user queue on the row lock and the last attempt goes to exactly one of them
public sealed class AiUsageStore
{
    private readonly NutriFlowDbContext _dbContext;
    private readonly Guid _ownerId;

    public AiUsageStore(NutriFlowDbContext dbContext, Guid ownerId)
    {
        ArgumentNullException.ThrowIfNull(dbContext);

        if (ownerId == Guid.Empty)
        {
            throw new ArgumentException("An owner ID cannot be empty.", nameof(ownerId));
        }

        _dbContext = dbContext;
        _ownerId = ownerId;
    }

    // the count after spending one attempt, or null when the limit of the day is already reached
    public async Task<int?> TryConsumeAsync(DateOnly day, AiUsageKind kind, int limit, CancellationToken cancellationToken = default)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(limit);

        // the insert takes the first attempt of the day; a conflicting row is updated only below the limit, and
        // an update skipped by its WHERE returns no row. A second request waits for the first one's row lock and
        // then checks the condition against the committed count
        List<int> counts = await _dbContext.Database
            .SqlQuery<int>($"""
                INSERT INTO "AiUsage" ("UserId", "Day", "Kind", "Count")
                SELECT {_ownerId}, {day}, {(int)kind}, 1
                WHERE {limit} > 0
                ON CONFLICT ("UserId", "Day", "Kind") DO UPDATE
                SET "Count" = "AiUsage"."Count" + 1
                WHERE "AiUsage"."Count" < {limit}
                RETURNING "Count" AS "Value"
                """)
            .ToListAsync(cancellationToken);

        return counts.Count == 0 ? null : counts[0];
    }

    // gives an attempt back when the provider failed, so a failure does not cost the user anything
    public Task RefundAsync(DateOnly day, AiUsageKind kind, CancellationToken cancellationToken = default)
    {
        return _dbContext.Database.ExecuteSqlInterpolatedAsync(
            $"""
            UPDATE "AiUsage" SET "Count" = "Count" - 1
            WHERE "UserId" = {_ownerId} AND "Day" = {day} AND "Kind" = {(int)kind} AND "Count" > 0
            """,
            cancellationToken);
    }

    public async Task<IReadOnlyDictionary<AiUsageKind, int>> GetAsync(DateOnly day, CancellationToken cancellationToken = default)
    {
        return await _dbContext.AiUsage
            .AsNoTracking()
            .Where(usage => usage.UserId == _ownerId && usage.Day == day)
            .ToDictionaryAsync(usage => usage.Kind, usage => usage.Count, cancellationToken);
    }
}
