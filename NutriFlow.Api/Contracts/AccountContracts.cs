namespace NutriFlow.Api.Contracts;

public sealed record RegisterRequest(
    string? Email,
    string? Password,
    string? InviteCode,
    bool AcceptedPrivacyPolicy);

public sealed record LoginRequest(string? Email, string? Password);

public sealed record EmailRequest(string? Email);

public sealed record ConfirmEmailRequest(Guid UserId, string? Token);

public sealed record ResetPasswordRequest(Guid UserId, string? Token, string? NewPassword);

public sealed record DeleteAccountRequest(string? Password);

public sealed record AccountResponse(Guid Id, string Email, bool IsAdmin);

// who runs the service and where the data lives: shown in the privacy policy, taken from the Operator settings
public sealed record OperatorResponse(string Name, string Contact, string HostingCountry);

public sealed record AccountSettingsResponse(string? Theme, Guid? PendingMealSessionId);

public sealed record SetThemeRequest(string? Theme);

public sealed record SetPendingMealSessionRequest(Guid? MealSessionId);

public sealed record CreateInviteRequest(int? MaxUses, int? ExpiresInDays, string? Note);

public sealed record InviteResponse(
    int Id,
    string Code,
    int MaxUses,
    int UsedCount,
    DateTimeOffset? ExpiresAtUtc,
    string? Note,
    bool IsDisabled,
    DateTimeOffset CreatedAtUtc);
