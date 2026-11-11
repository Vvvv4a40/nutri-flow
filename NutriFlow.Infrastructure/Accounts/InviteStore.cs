using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Infrastructure.Accounts;

public sealed record StoredInvite(
    int Id,
    string Code,
    int MaxUses,
    int UsedCount,
    DateTimeOffset? ExpiresAtUtc,
    string? Note,
    bool IsDisabled,
    DateTimeOffset CreatedAtUtc);

public sealed class InviteStore
{
    public const int CodeLength = 12;

    // no 0, O, 1, I or L: the code is read from a message and typed by hand
    private const string Alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

    private readonly NutriFlowDbContext _dbContext;

    public InviteStore(NutriFlowDbContext dbContext)
    {
        ArgumentNullException.ThrowIfNull(dbContext);

        _dbContext = dbContext;
    }

    public async Task<StoredInvite> CreateAsync(
        int maxUses,
        DateTimeOffset? expiresAtUtc,
        string? note,
        CancellationToken cancellationToken = default)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(maxUses, 1);

        InviteRecord record = new()
        {
            Code = RandomNumberGenerator.GetString(Alphabet, CodeLength),
            MaxUses = maxUses,
            ExpiresAtUtc = expiresAtUtc,
            Note = string.IsNullOrWhiteSpace(note) ? null : note.Trim(),
            CreatedAtUtc = DatabaseClock.UtcNow
        };
        _dbContext.Invites.Add(record);
        await _dbContext.SaveChangesAsync(cancellationToken);
        _dbContext.Entry(record).State = EntityState.Detached;

        return Map(record);
    }

    public async Task<IReadOnlyList<StoredInvite>> ListAsync(CancellationToken cancellationToken = default)
    {
        List<InviteRecord> records = await _dbContext.Invites
            .AsNoTracking()
            .OrderByDescending(invite => invite.CreatedAtUtc)
            .ThenByDescending(invite => invite.Id)
            .ToListAsync(cancellationToken);

        return records.Select(Map).ToList();
    }

    public async Task<bool> DisableAsync(int id, CancellationToken cancellationToken = default)
    {
        int updated = await _dbContext.Invites
            .Where(invite => invite.Id == id)
            .ExecuteUpdateAsync(
                setters => setters.SetProperty(invite => invite.IsDisabled, true),
                cancellationToken);

        return updated == 1;
    }

    // one conditional UPDATE: a parallel registration waits for the row lock and then sees the new count,
    // so the last use of a code goes to exactly one person
    public async Task<bool> TryConsumeAsync(string? code, CancellationToken cancellationToken = default)
    {
        string? normalized = NormalizeCode(code);

        if (normalized is null)
        {
            return false;
        }

        DateTimeOffset now = DatabaseClock.UtcNow;
        int updated = await _dbContext.Invites
            .Where(invite => invite.Code == normalized &&
                             !invite.IsDisabled &&
                             invite.UsedCount < invite.MaxUses &&
                             (invite.ExpiresAtUtc == null || invite.ExpiresAtUtc > now))
            .ExecuteUpdateAsync(
                setters => setters.SetProperty(invite => invite.UsedCount, invite => invite.UsedCount + 1),
                cancellationToken);

        return updated == 1;
    }

    // people copy codes with spaces, dashes and lower case letters
    public static string? NormalizeCode(string? code)
    {
        if (code is null)
        {
            return null;
        }

        string normalized = new(code
            .Where(character => character is not (' ' or '-' or '\t'))
            .Select(char.ToUpperInvariant)
            .ToArray());

        return normalized.Length == CodeLength && normalized.All(Alphabet.Contains)
            ? normalized
            : null;
    }

    private static StoredInvite Map(InviteRecord record)
    {
        return new StoredInvite(
            record.Id,
            record.Code,
            record.MaxUses,
            record.UsedCount,
            record.ExpiresAtUtc,
            record.Note,
            record.IsDisabled,
            record.CreatedAtUtc);
    }
}
