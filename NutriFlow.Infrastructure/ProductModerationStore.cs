using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Infrastructure;

public sealed record ModeratedProduct(
    int Id,
    string Name,
    string? Barcode,
    NutritionValues Nutrition,
    NutritionSourceKind SourceKind,
    DataQuality Quality,
    string SourceName,
    ProductStatus Status,
    int WrongNutritionReports,
    int NotFoodReports,
    int DuplicateReports,
    DateTimeOffset? LastReportAtUtc,
    int UserCount,
    DateTimeOffset CreatedAtUtc);

public sealed record ModeratedDisagreement(
    int Id,
    ModeratedProduct Product,
    string SubmittedName,
    NutritionValues Submitted,
    DateTimeOffset CreatedAtUtc);

// the administrator's view of the shared catalog: every status, reports and disagreements. Authors stay unnamed
public sealed class ProductModerationStore
{
    private const int MaximumListed = 200;

    private readonly NutriFlowDbContext _dbContext;

    public ProductModerationStore(NutriFlowDbContext dbContext)
    {
        ArgumentNullException.ThrowIfNull(dbContext);

        _dbContext = dbContext;
    }

    // hidden products and products with reports nobody decided on yet, the latest report first
    public async Task<IReadOnlyList<ModeratedProduct>> ListReportedAsync(CancellationToken cancellationToken = default)
    {
        IQueryable<ProductRecord> reported = Shared().Where(product =>
            product.Status == ProductStatus.Hidden ||
            (product.Status != ProductStatus.Deleted &&
             _dbContext.ProductReports.Any(report => report.ProductId == product.Id && report.ResolvedAtUtc == null)));

        return (await Project(reported).ToListAsync(cancellationToken))
            .OrderByDescending(product => product.LastReportAtUtc)
            .ThenByDescending(product => product.Id)
            .Take(MaximumListed)
            .ToArray();
    }

    public async Task<IReadOnlyList<ModeratedDisagreement>> ListDisagreementsAsync(
        CancellationToken cancellationToken = default)
    {
        var disagreements = await _dbContext.ProductDisagreements
            .AsNoTracking()
            .Where(disagreement => disagreement.ResolvedAtUtc == null)
            .OrderByDescending(disagreement => disagreement.Id)
            .Take(MaximumListed)
            .ToListAsync(cancellationToken);
        int[] productIds = disagreements.Select(disagreement => disagreement.ProductId).Distinct().ToArray();
        Dictionary<int, ModeratedProduct> products = (await Project(Shared()
                    .Where(product => productIds.Contains(product.Id)))
                .ToListAsync(cancellationToken))
            .ToDictionary(product => product.Id);

        return disagreements
            .Where(disagreement => products.ContainsKey(disagreement.ProductId))
            .Select(disagreement => new ModeratedDisagreement(
                disagreement.Id,
                products[disagreement.ProductId],
                disagreement.Name,
                new NutritionValues(disagreement.Calories, disagreement.ProteinGrams, disagreement.FatGrams,
                    disagreement.CarbohydratesGrams),
                disagreement.CreatedAtUtc))
            .ToArray();
    }

    // by name, barcode or number, in every status
    public async Task<IReadOnlyList<ModeratedProduct>> SearchAsync(
        string query,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(query);

        string key = ProductNameKey.Create(query);
        string pattern = $"%{key.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_")}%";
        int? id = int.TryParse(query.Trim(), out int number) ? number : null;

        return await Project(Shared()
                .Where(product => EF.Functions.Like(product.NameKey, pattern, "\\") ||
                                  product.Barcode == query.Trim() ||
                                  product.Id == id)
                .OrderBy(product => product.Status)
                .ThenByDescending(product => EF.Functions.TrigramsSimilarity(product.NameKey, key))
                .ThenBy(product => product.Id)
                .Take(50))
            .ToListAsync(cancellationToken);
    }

    // restore, hide or delete a shared record. Restoring or deleting is the decision on its open reports;
    // diary entries keep their own copy of the numbers and do not change
    public async Task<bool> SetStatusAsync(int productId, ProductStatus status, CancellationToken cancellationToken = default)
    {
        if (status is not (ProductStatus.Active or ProductStatus.Hidden or ProductStatus.Deleted))
        {
            throw new ArgumentOutOfRangeException(nameof(status), "A product can be restored, hidden or deleted.");
        }

        DateTimeOffset now = DatabaseClock.UtcNow;
        await using IDbContextTransaction transaction =
            await _dbContext.Database.BeginTransactionAsync(cancellationToken);
        int changed;
        try
        {
            changed = await _dbContext.Products
                .Where(product => product.Id == productId && product.UserId == null &&
                                  product.Status != ProductStatus.Superseded)
                .ExecuteUpdateAsync(setters => setters.SetProperty(product => product.Status, status), cancellationToken);
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            // the deleted record gave its barcode away, and someone took it since
            throw new ProductStatusConflictException(exception);
        }
        if (changed == 0)
        {
            return false;
        }

        if (status != ProductStatus.Hidden)
        {
            await _dbContext.ProductReports
                .Where(report => report.ProductId == productId && report.ResolvedAtUtc == null)
                .ExecuteUpdateAsync(setters => setters.SetProperty(report => report.ResolvedAtUtc, now),
                    cancellationToken);
        }

        if (status == ProductStatus.Deleted)
        {
            await _dbContext.ProductDisagreements
                .Where(disagreement => disagreement.ProductId == productId && disagreement.ResolvedAtUtc == null)
                .ExecuteUpdateAsync(setters => setters.SetProperty(disagreement => disagreement.ResolvedAtUtc, now),
                    cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    public async Task<bool> ResolveDisagreementAsync(int disagreementId, CancellationToken cancellationToken = default)
    {
        DateTimeOffset now = DatabaseClock.UtcNow;
        return await _dbContext.ProductDisagreements
            .Where(disagreement => disagreement.Id == disagreementId && disagreement.ResolvedAtUtc == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(disagreement => disagreement.ResolvedAtUtc, now),
                cancellationToken) == 1;
    }

    private IQueryable<ProductRecord> Shared() =>
        _dbContext.Products.AsNoTracking().Where(product => product.UserId == null);

    private IQueryable<ModeratedProduct> Project(IQueryable<ProductRecord> products) =>
        products.Select(product => new ModeratedProduct(
            product.Id,
            product.Name,
            product.Barcode,
            new NutritionValues(product.Calories, product.ProteinGrams, product.FatGrams, product.CarbohydratesGrams),
            product.SourceKind,
            product.SourceQuality,
            product.SourceName,
            product.Status,
            _dbContext.ProductReports.Count(report => report.ProductId == product.Id && report.ResolvedAtUtc == null &&
                                                      report.Reason == ProductReportReason.WrongNutrition),
            _dbContext.ProductReports.Count(report => report.ProductId == product.Id && report.ResolvedAtUtc == null &&
                                                      report.Reason == ProductReportReason.NotFood),
            _dbContext.ProductReports.Count(report => report.ProductId == product.Id && report.ResolvedAtUtc == null &&
                                                      report.Reason == ProductReportReason.Duplicate),
            _dbContext.ProductReports
                .Where(report => report.ProductId == product.Id)
                .Max(report => (DateTimeOffset?)report.CreatedAtUtc),
            product.Users.Count(),
            product.CreatedAtUtc));
}
