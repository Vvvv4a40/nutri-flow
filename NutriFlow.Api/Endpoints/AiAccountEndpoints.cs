using System.Text.RegularExpressions;
using NutriFlow.Api.Configuration;
using NutriFlow.Api.Contracts;
using NutriFlow.Api.Services.Ai;
using NutriFlow.Infrastructure.Ai;

namespace NutriFlow.Api.Endpoints;

// the remaining daily limits and the user's own groq key. The key is write-only: it is checked with groq, encrypted
// and never returned, logged or echoed in an error
internal static partial class AiAccountEndpoints
{
    public static void MapAiAccountEndpoints(this WebApplication app)
    {
        RouteGroupBuilder account = app.MapGroup("/api/account").WithTags("Accounts");

        account.MapGet("/ai-usage", GetUsageAsync)
            .WithName("GetAiUsage")
            .WithSummary("Returns today's use of the shared AI key and its limits; the day ends at midnight of the limits' zone.")
            .Produces<AiUsageResponse>(StatusCodes.Status200OK);

        account.MapGet("/groq-key", GetKeyAsync)
            .WithName("GetGroqKey")
            .WithSummary("Says whether the user saved their own Groq key; only its last four characters are returned.")
            .Produces<GroqKeyResponse>(StatusCodes.Status200OK);

        account.MapPut("/groq-key", SetKeyAsync)
            .WithName("SetGroqKey")
            .RequireRateLimiting(ServiceRegistration.ExternalServicesRateLimitPolicy)
            .WithSummary("Checks the user's own Groq key with Groq and saves it encrypted; it replaces the previous one.")
            .Produces<GroqKeyResponse>(StatusCodes.Status200OK)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
            .ProducesProblem(StatusCodes.Status422UnprocessableEntity)
            .ProducesProblem(StatusCodes.Status429TooManyRequests)
            .ProducesProblem(StatusCodes.Status502BadGateway)
            .ProducesProblem(StatusCodes.Status503ServiceUnavailable)
            .ProducesProblem(StatusCodes.Status504GatewayTimeout);

        account.MapDelete("/groq-key", DeleteKeyAsync)
            .WithName("DeleteGroqKey")
            .WithSummary("Forgets the user's own Groq key; the shared key with its limits serves the user again.")
            .Produces(StatusCodes.Status204NoContent);
    }

    private static async Task<IResult> GetUsageAsync(
        AiQuota quota,
        UserAiKeyStore keys,
        CancellationToken cancellationToken)
    {
        IReadOnlyList<AiUsageItem> items = await quota.GetTodayAsync(cancellationToken);
        bool usesPersonalKey = await keys.FindAsync(cancellationToken) is not null;
        return Results.Ok(new AiUsageResponse(
            usesPersonalKey,
            quota.NextResetUtc,
            items.Select(item => new AiUsageItemResponse(
                    item.Kind.ToString(), item.Used, item.Limit, Math.Max(0, item.Limit - item.Used)))
                .ToList()));
    }

    private static async Task<IResult> GetKeyAsync(
        UserAiKeyStore keys,
        IServiceProvider services,
        CancellationToken cancellationToken)
    {
        StoredUserAiKey? stored = await keys.FindAsync(cancellationToken);
        return Results.Ok(new GroqKeyResponse(
            IsAvailable(services), stored is not null, stored?.Last4, stored?.UpdatedAtUtc));
    }

    private static async Task<IResult> SetKeyAsync(
        SetGroqKeyRequest? request,
        UserAiKeyStore keys,
        UserAiKeyProtector protector,
        IServiceProvider services,
        CancellationToken cancellationToken)
    {
        if (services.GetService<GroqKeyVerifier>() is not { } verifier)
        {
            return ApiProblems.Problem(
                StatusCodes.Status503ServiceUnavailable,
                "ai_not_configured",
                "Groq is not configured on this server.",
                "Свой ключ работает только с распознаванием через Groq, а на этом сервере оно выключено.");
        }

        // a key goes into an http header: only the characters groq keys consist of, so nothing else can ride along.
        // The message never repeats what was sent
        string? key = request?.Key?.Trim();
        if (key is null || !KeyFormat().IsMatch(key))
        {
            return ApiProblems.Invalid("key", "Похоже, это не ключ Groq. Скопируйте его из консоли Groq целиком.");
        }

        AiKeyCheck check;
        try
        {
            check = await verifier.VerifyAsync(key, cancellationToken);
        }
        catch (HttpRequestException)
        {
            return ApiProblems.Problem(
                StatusCodes.Status502BadGateway,
                "ai_unavailable",
                "The key could not be checked.",
                "Не удалось проверить ключ: Groq сейчас недоступен. Попробуйте позже.");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return ApiProblems.Problem(
                StatusCodes.Status504GatewayTimeout,
                "ai_timeout",
                "The key check timed out.",
                "Не удалось проверить ключ: Groq не ответил вовремя. Попробуйте позже.");
        }

        if (check == AiKeyCheck.Rejected)
        {
            return ApiProblems.Problem(
                StatusCodes.Status422UnprocessableEntity,
                "groq_key_rejected",
                "Groq rejected the key.",
                "Groq не принял этот ключ. Проверьте, что он скопирован целиком и не удалён в консоли Groq.");
        }

        StoredUserAiKey stored = await keys.SetAsync(protector.Protect(keys.OwnerId, key), key[^4..], cancellationToken);
        return Results.Ok(new GroqKeyResponse(true, true, stored.Last4, stored.UpdatedAtUtc));
    }

    private static async Task<IResult> DeleteKeyAsync(UserAiKeyStore keys, CancellationToken cancellationToken)
    {
        await keys.DeleteAsync(cancellationToken);
        return Results.NoContent();
    }

    private static bool IsAvailable(IServiceProvider services) => services.GetService<GroqKeyVerifier>() is not null;

    // groq keys are gsk_ followed by letters and digits; the range leaves room for a change of their length
    [GeneratedRegex("^[A-Za-z0-9_-]{20,200}$")]
    private static partial Regex KeyFormat();
}
