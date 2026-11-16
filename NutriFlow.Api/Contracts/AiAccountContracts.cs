namespace NutriFlow.Api.Contracts;

// with their own key the user has no limits, the items then only say how much the shared key was used today
public sealed record AiUsageResponse(
    bool UsesPersonalKey,
    DateTimeOffset ResetsAtUtc,
    List<AiUsageItemResponse> Items);

// Kind: Text, Photo or Voice
public sealed record AiUsageItemResponse(string Kind, int Used, int Limit, int Remaining);

// the key itself never leaves the server: only its last four characters
public sealed record GroqKeyResponse(
    bool IsAvailable,
    bool HasKey,
    string? Last4,
    DateTimeOffset? UpdatedAtUtc);

public sealed record SetGroqKeyRequest(string? Key);
