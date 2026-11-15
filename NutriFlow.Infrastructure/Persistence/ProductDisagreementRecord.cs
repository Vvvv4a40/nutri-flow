namespace NutriFlow.Infrastructure.Persistence;

// written by the catalog itself: someone entered a known barcode with other numbers and got a personal version
internal sealed class ProductDisagreementRecord
{
    public int Id { get; set; }
    public int ProductId { get; set; }
    public Guid? UserId { get; set; }
    public string Name { get; set; } = string.Empty;
    public decimal Calories { get; set; }
    public decimal ProteinGrams { get; set; }
    public decimal FatGrams { get; set; }
    public decimal CarbohydratesGrams { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset? ResolvedAtUtc { get; set; }
}
