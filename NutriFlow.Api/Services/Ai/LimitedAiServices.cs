using NutriFlow.Domain;
using NutriFlow.Infrastructure.Ai;
using NutriFlow.Infrastructure.Audio;

namespace NutriFlow.Api.Services.Ai;

// the limits wrap the provider interfaces, so they stay the same when the provider changes

public sealed class LimitedMealParser(IMealParser inner, AiQuota quota) : IMealParser
{
    public Task<MealDraft> ParseAsync(CaptureSession session, CancellationToken cancellationToken = default) =>
        quota.RunAsync(AiUsageKind.Text, () => inner.ParseAsync(session, cancellationToken), cancellationToken);
}

public sealed class LimitedNutritionLabelReader(INutritionLabelReader inner, AiQuota quota) : INutritionLabelReader
{
    public Task<NutritionLabelDraft> ReadAsync(
        ReadOnlyMemory<byte> image, string mediaType, CancellationToken cancellationToken = default) =>
        quota.RunAsync(AiUsageKind.Photo, () => inner.ReadAsync(image, mediaType, cancellationToken), cancellationToken);
}

public sealed class LimitedSpeechTranscriber(ISpeechTranscriber inner, AiQuota quota) : ISpeechTranscriber
{
    public Task<string> TranscribeAsync(ValidatedAudio audio, CancellationToken cancellationToken = default) =>
        quota.RunAsync(AiUsageKind.Voice, () => inner.TranscribeAsync(audio, cancellationToken), cancellationToken);
}
