namespace NutriFlow.Infrastructure.Persistence;

internal static class DatabaseClock
{
    // timestamptz keeps microseconds while a .NET tick is 100 ns: a value returned right after a write
    // must equal the one read back later
    public static DateTimeOffset UtcNow
    {
        get
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            return now.AddTicks(-(now.Ticks % (TimeSpan.TicksPerMillisecond / 1000)));
        }
    }
}
