namespace NutriFlow.Infrastructure.Persistence;

internal sealed class UserSettingsRecord
{
    public Guid UserId { get; set; }
    public string? Theme { get; set; }
    public Guid? PendingMealSessionId { get; set; }
    public DateTimeOffset UpdatedAtUtc { get; set; }
}
