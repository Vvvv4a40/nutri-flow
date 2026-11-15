namespace NutriFlow.Infrastructure.Persistence;

// what one user did with one product: the base of "my products", recent ones and the choice among namesakes
internal sealed class UserProductRecord
{
    public Guid UserId { get; set; }
    public int ProductId { get; set; }
    public DateTimeOffset? AddedAtUtc { get; set; }
    public DateTimeOffset? LastUsedAtUtc { get; set; }
    public DateTimeOffset? SelectedAtUtc { get; set; }
    public ProductRecord Product { get; set; } = null!;
}
