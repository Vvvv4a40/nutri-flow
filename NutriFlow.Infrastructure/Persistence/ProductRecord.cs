using NutriFlow.Domain;

namespace NutriFlow.Infrastructure.Persistence;

// UserId is set only on a personal version, which nobody else sees; a shared record keeps its author in CreatedByUserId
internal sealed class ProductRecord
{
    public int Id { get; set; }
    public Guid? UserId { get; set; }
    public Guid? CreatedByUserId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string NameKey { get; set; } = string.Empty;
    public string? Barcode { get; set; }
    public decimal Calories { get; set; }
    public decimal ProteinGrams { get; set; }
    public decimal FatGrams { get; set; }
    public decimal CarbohydratesGrams { get; set; }
    public NutritionSourceKind SourceKind { get; set; }
    // what everyone but the author sees; the author sees SubmittedQuality
    public DataQuality SourceQuality { get; set; }
    public DataQuality SubmittedQuality { get; set; }
    public string SourceName { get; set; } = string.Empty;
    public string? SourceReference { get; set; }
    public ProductStatus Status { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public List<ProductAliasRecord> Aliases { get; set; } = new();
    public List<UserProductRecord> Users { get; set; } = new();
}
