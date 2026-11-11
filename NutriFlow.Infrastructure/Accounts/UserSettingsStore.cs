using Microsoft.EntityFrameworkCore;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Infrastructure.Accounts;

public sealed record StoredUserSettings(string? Theme, Guid? PendingMealSessionId);

// each setting is written on its own, so a theme change on one device does not undo
// the open calculation another device has just saved
public sealed class UserSettingsStore
{
    private readonly NutriFlowDbContext _dbContext;
    private readonly Guid _ownerId;

    public UserSettingsStore(NutriFlowDbContext dbContext, Guid ownerId)
    {
        ArgumentNullException.ThrowIfNull(dbContext);

        if (ownerId == Guid.Empty)
        {
            throw new ArgumentException("An owner ID cannot be empty.", nameof(ownerId));
        }

        _dbContext = dbContext;
        _ownerId = ownerId;
    }

    public async Task<StoredUserSettings> GetAsync(CancellationToken cancellationToken = default)
    {
        UserSettingsRecord? record = await _dbContext.UserSettings
            .AsNoTracking()
            .SingleOrDefaultAsync(settings => settings.UserId == _ownerId, cancellationToken);

        return record is null
            ? new StoredUserSettings(null, null)
            : new StoredUserSettings(record.Theme, record.PendingMealSessionId);
    }

    public Task SetThemeAsync(string? theme, CancellationToken cancellationToken = default)
    {
        DateTimeOffset now = DatabaseClock.UtcNow;
        return _dbContext.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT INTO "UserSettings" ("UserId", "Theme", "UpdatedAtUtc")
            VALUES ({_ownerId}, {theme}, {now})
            ON CONFLICT ("UserId") DO UPDATE
            SET "Theme" = EXCLUDED."Theme", "UpdatedAtUtc" = EXCLUDED."UpdatedAtUtc"
            """,
            cancellationToken);
    }

    public Task SetPendingMealSessionAsync(Guid? mealSessionId, CancellationToken cancellationToken = default)
    {
        DateTimeOffset now = DatabaseClock.UtcNow;
        return _dbContext.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT INTO "UserSettings" ("UserId", "PendingMealSessionId", "UpdatedAtUtc")
            VALUES ({_ownerId}, {mealSessionId}, {now})
            ON CONFLICT ("UserId") DO UPDATE
            SET "PendingMealSessionId" = EXCLUDED."PendingMealSessionId", "UpdatedAtUtc" = EXCLUDED."UpdatedAtUtc"
            """,
            cancellationToken);
    }
}
