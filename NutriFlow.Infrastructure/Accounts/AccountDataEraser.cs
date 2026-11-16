using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Infrastructure.Accounts;

// foreign keys to the user are Restrict, so the order is spelled out here and runs in one transaction.
// Shared products the user added stay in the catalog without an author; personal versions go with the account
public sealed class AccountDataEraser
{
    private readonly NutriFlowDbContext _dbContext;

    public AccountDataEraser(NutriFlowDbContext dbContext)
    {
        ArgumentNullException.ThrowIfNull(dbContext);

        _dbContext = dbContext;
    }

    // returns the label photo files to delete once the rows are gone; null when there is no such user
    public async Task<IReadOnlyList<string>?> DeleteAsync(Guid userId, CancellationToken cancellationToken = default)
    {
        await using IDbContextTransaction transaction =
            await _dbContext.Database.BeginTransactionAsync(cancellationToken);

        // the same order as the writers: a confirmation locks its calculation and only then touches the user,
        // a change of an entry locks the entry and then adds its adjustment. taking the user first would deadlock
        // with a confirmation, and leaving entries unlocked would let a first adjustment slip in before they go
        await _dbContext.Database
            .SqlQuery<Guid>($"""SELECT "Id" AS "Value" FROM "MealSessions" WHERE "UserId" = {userId} FOR UPDATE""")
            .ToListAsync(cancellationToken);
        await _dbContext.Database
            .SqlQuery<int>($"""
                SELECT e."Id" AS "Value" FROM "MealEntries" e
                JOIN "MealSessions" s ON s."Id" = e."MealSessionId"
                WHERE s."UserId" = {userId}
                FOR UPDATE OF e
                """)
            .ToListAsync(cancellationToken);

        // a row inserted for this user takes a key share lock on it, so the lock makes such inserts wait
        // instead of slipping in between the deletes below and the delete of the user
        List<Guid> locked = await _dbContext.Database
            .SqlQuery<Guid>($"""SELECT "Id" AS "Value" FROM "Users" WHERE "Id" = {userId} FOR UPDATE""")
            .ToListAsync(cancellationToken);

        if (locked.Count == 0)
        {
            return null;
        }

        await _dbContext.MealEntryAdjustments
            .Where(adjustment => adjustment.MealEntry.MealSession.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.SavedDishes
            .Where(dish => dish.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.MealEntries
            .Where(entry => entry.MealSession.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.MealSessions
            .Where(session => session.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.DailyGoals
            .Where(goal => goal.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.ProductAliases
            .Where(alias => alias.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.UserProducts
            .Where(link => link.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.ProductReports
            .Where(report => report.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.ProductDisagreements
            .Where(disagreement => disagreement.UserId == userId)
            .ExecuteUpdateAsync(setters => setters.SetProperty(disagreement => disagreement.UserId, (Guid?)null),
                cancellationToken);
        await _dbContext.Products
            .Where(product => product.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        // the label photo is deleted with the account, so a shared product read from it keeps no link to the file
        await _dbContext.Products
            .Where(product => product.CreatedByUserId == userId)
            .ExecuteUpdateAsync(setters => setters
                    .SetProperty(product => product.CreatedByUserId, (Guid?)null)
                    .SetProperty(
                        product => product.SourceReference,
                        product => product.SourceKind == NutritionSourceKind.LabelPhoto
                            ? ProductCatalog.PrivatePhotoReference
                            : product.SourceReference),
                cancellationToken);

        List<string> photoFiles = await _dbContext.LabelPhotos
            .Where(photo => photo.UserId == userId)
            .Select(photo => photo.FileName)
            .ToListAsync(cancellationToken);
        await _dbContext.LabelPhotos
            .Where(photo => photo.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.UserSettings
            .Where(settings => settings.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.UserAiKeys
            .Where(key => key.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        await _dbContext.AiUsage
            .Where(usage => usage.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);

        // claims, logins and tokens follow the user by the cascade Identity configures
        await _dbContext.Users
            .Where(user => user.Id == userId)
            .ExecuteDeleteAsync(cancellationToken);

        await transaction.CommitAsync(cancellationToken);
        return photoFiles;
    }
}
