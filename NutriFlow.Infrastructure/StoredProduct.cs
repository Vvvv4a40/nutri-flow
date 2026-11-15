using NutriFlow.Domain;

namespace NutriFlow.Infrastructure;

// a catalog product as one user sees it: the quality and the marks depend on who is looking
public sealed record StoredProduct(int Id, Product Product)
{
    public bool IsPersonalVersion { get; init; }
    public bool AddedByOtherUser { get; init; }
    public bool AddedByUser { get; init; }
    public bool IsHidden { get; init; }
    public DateTimeOffset? LastUsedAtUtc { get; init; }
    public DateTimeOffset? SelectedAtUtc { get; init; }
    public int UserCount { get; init; }
}

public sealed record MyProducts(IReadOnlyList<StoredProduct> Recent, IReadOnlyList<StoredProduct> Added);

public sealed record CatalogSettings
{
    public ProductMatchSettings Match { get; init; } = new();
    public int ReportsToHide { get; init; } = 3;
    public int ReportsPerDay { get; init; } = 20;

    public void Validate()
    {
        Match.Validate();
        // the database picks name candidates from similarity 0.3 up, so a lower threshold would miss some
        if (Match.NameSimilarity < 0.3 || ReportsToHide < 1 || ReportsPerDay < 1)
        {
            throw new ArgumentOutOfRangeException(nameof(CatalogSettings), "Catalog settings are out of range.");
        }
    }
}

public enum ProductReportResult
{
    Accepted,
    AlreadyReported,
    NotFound,
    DailyLimitReached
}
