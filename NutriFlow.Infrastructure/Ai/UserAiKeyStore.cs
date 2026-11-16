using Microsoft.EntityFrameworkCore;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Infrastructure.Ai;

public sealed record StoredUserAiKey(string EncryptedKey, string Last4, DateTimeOffset UpdatedAtUtc);

// the store only keeps what it is given: encryption happens before, with keys the database never sees
public sealed class UserAiKeyStore
{
    private readonly NutriFlowDbContext _dbContext;
    private readonly Guid _ownerId;

    public UserAiKeyStore(NutriFlowDbContext dbContext, Guid ownerId)
    {
        ArgumentNullException.ThrowIfNull(dbContext);

        if (ownerId == Guid.Empty)
        {
            throw new ArgumentException("An owner ID cannot be empty.", nameof(ownerId));
        }

        _dbContext = dbContext;
        _ownerId = ownerId;
    }

    public Guid OwnerId => _ownerId;

    public async Task<StoredUserAiKey?> FindAsync(CancellationToken cancellationToken = default)
    {
        UserAiKeyRecord? record = await _dbContext.UserAiKeys
            .AsNoTracking()
            .SingleOrDefaultAsync(key => key.UserId == _ownerId, cancellationToken);

        return record is null ? null : new StoredUserAiKey(record.EncryptedKey, record.Last4, record.UpdatedAtUtc);
    }

    public async Task<StoredUserAiKey> SetAsync(string encryptedKey, string last4, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(encryptedKey);
        ArgumentNullException.ThrowIfNull(last4);

        DateTimeOffset now = DatabaseClock.UtcNow;
        await _dbContext.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT INTO "UserAiKeys" ("UserId", "EncryptedKey", "Last4", "UpdatedAtUtc")
            VALUES ({_ownerId}, {encryptedKey}, {last4}, {now})
            ON CONFLICT ("UserId") DO UPDATE
            SET "EncryptedKey" = EXCLUDED."EncryptedKey", "Last4" = EXCLUDED."Last4", "UpdatedAtUtc" = EXCLUDED."UpdatedAtUtc"
            """,
            cancellationToken);
        return new StoredUserAiKey(encryptedKey, last4, now);
    }

    public async Task<bool> DeleteAsync(CancellationToken cancellationToken = default)
    {
        return await _dbContext.UserAiKeys
            .Where(key => key.UserId == _ownerId)
            .ExecuteDeleteAsync(cancellationToken) > 0;
    }
}
