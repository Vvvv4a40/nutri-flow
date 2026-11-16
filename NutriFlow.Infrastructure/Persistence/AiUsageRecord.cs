using NutriFlow.Infrastructure.Ai;

namespace NutriFlow.Infrastructure.Persistence;

internal sealed class AiUsageRecord
{
    public Guid UserId { get; set; }
    // the day in the time zone of the limits, not in UTC: the limit resets at local midnight
    public DateOnly Day { get; set; }
    public AiUsageKind Kind { get; set; }
    public int Count { get; set; }
}
