namespace NutriFlow.Infrastructure.Persistence;

internal sealed class ProductReportRecord
{
    public int Id { get; set; }
    public int ProductId { get; set; }
    public Guid UserId { get; set; }
    public ProductReportReason Reason { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    // set when the administrator decided on the product; resolved reports no longer count towards hiding it
    public DateTimeOffset? ResolvedAtUtc { get; set; }
}
