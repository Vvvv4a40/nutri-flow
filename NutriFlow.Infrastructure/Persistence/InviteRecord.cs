namespace NutriFlow.Infrastructure.Persistence;

internal sealed class InviteRecord
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public int MaxUses { get; set; }
    public int UsedCount { get; set; }
    public DateTimeOffset? ExpiresAtUtc { get; set; }
    public string? Note { get; set; }
    public bool IsDisabled { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
}
