using NutriFlow.Infrastructure.Ai;

namespace NutriFlow.Api.Services.Ai;

// Ai:Quota. The daily limits apply to the shared key only; the founder chose 30 texts, 10 photos and 10 voice
// messages a day (15.11.2026). The other values protect the shared key from bursts
public sealed class AiQuotaSettings
{
    public int TextPerDay { get; set; } = 30;
    public int PhotoPerDay { get; set; } = 10;
    public int VoicePerDay { get; set; } = 10;
    public string TimeZone { get; set; } = "Europe/Moscow";
    // one estimate is one request with a list of names; a long list would cost the tokens of many requests
    public int MaxEstimatedFoods { get; set; } = 20;
    public int RequestsPerMinute { get; set; } = 12;
    public int SharedConcurrency { get; set; } = 4;
    public int SharedQueueSeconds { get; set; } = 20;

    public TimeZoneInfo TimeZoneInfo { get; private set; } = TimeZoneInfo.Utc;

    public int LimitOf(AiUsageKind kind) => kind switch
    {
        AiUsageKind.Text => TextPerDay,
        AiUsageKind.Photo => PhotoPerDay,
        AiUsageKind.Voice => VoicePerDay,
        _ => throw new ArgumentOutOfRangeException(nameof(kind))
    };

    // a wrong value stops the start instead of letting everyone through or no one
    public void Validate()
    {
        if (TextPerDay < 0 || PhotoPerDay < 0 || VoicePerDay < 0)
        {
            throw new InvalidOperationException("Ai:Quota daily limits cannot be negative.");
        }

        if (MaxEstimatedFoods < 1 || RequestsPerMinute < 1 || SharedConcurrency < 1 || SharedQueueSeconds < 1)
        {
            throw new InvalidOperationException(
                "Ai:Quota:MaxEstimatedFoods, RequestsPerMinute, SharedConcurrency and SharedQueueSeconds must be positive.");
        }

        try
        {
            TimeZoneInfo = TimeZoneInfo.FindSystemTimeZoneById(TimeZone);
        }
        catch (Exception exception) when (exception is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            throw new InvalidOperationException($"Ai:Quota:TimeZone '{TimeZone}' is not a known time zone.", exception);
        }
    }
}
