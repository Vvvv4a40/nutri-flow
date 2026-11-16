namespace NutriFlow.Api.Services.Ai;

// the limits reset at midnight of the configured zone, whatever zone the server or the user is in
public static class AiQuotaDay
{
    public static DateOnly Of(DateTimeOffset utcNow, TimeZoneInfo zone)
    {
        ArgumentNullException.ThrowIfNull(zone);

        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(utcNow, zone).DateTime);
    }

    public static DateTimeOffset NextResetUtc(DateTimeOffset utcNow, TimeZoneInfo zone)
    {
        ArgumentNullException.ThrowIfNull(zone);

        DateTime midnight = Of(utcNow, zone).AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        // a zone that moves its clocks at midnight skips that moment; the day then starts an hour later
        if (zone.IsInvalidTime(midnight))
        {
            midnight = midnight.AddHours(1);
        }

        return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(midnight, zone), TimeSpan.Zero);
    }
}
