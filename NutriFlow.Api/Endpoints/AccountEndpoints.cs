using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Identity;
using FromBodyAttribute = Microsoft.AspNetCore.Mvc.FromBodyAttribute;
using NutriFlow.Api.Contracts;
using NutriFlow.Api.Services.Accounts;
using NutriFlow.Infrastructure;
using NutriFlow.Infrastructure.Accounts;
using NutriFlow.Infrastructure.LabelPhotos;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Api.Endpoints;

internal static partial class AccountEndpoints
{
    public static void MapAccountEndpoints(this WebApplication app)
    {
        RouteGroupBuilder account = app.MapGroup("/api/account").WithTags("Accounts");

        account.MapDelete("", DeleteAccountAsync)
            .WithName("DeleteAccount")
            .WithSummary("Deletes the account with its diary, dishes, personal products and photos after the password check.")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status401Unauthorized)
            .ProducesProblem(StatusCodes.Status403Forbidden);

        account.MapGet("/settings", GetSettingsAsync)
            .WithName("GetAccountSettings")
            .WithSummary("Returns the settings shared by every device of the account.")
            .Produces<AccountSettingsResponse>(StatusCodes.Status200OK);

        account.MapPut("/settings/theme", SetThemeAsync)
            .WithName("SetAccountTheme")
            .WithSummary("Saves the chosen theme; null returns to the default one.")
            .Produces<AccountSettingsResponse>(StatusCodes.Status200OK)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest);

        account.MapPut("/settings/pending-meal-session", SetPendingMealSessionAsync)
            .WithName("SetPendingMealSession")
            .WithSummary("Remembers the unfinished calculation so another device can continue it; null forgets it.")
            .Produces<AccountSettingsResponse>(StatusCodes.Status200OK)
            .ProducesProblem(StatusCodes.Status404NotFound);
    }

    private static async Task<IResult> DeleteAccountAsync(
        [FromBody] DeleteAccountRequest? request,
        CurrentUser currentUser,
        UserManager<AppUser> users,
        SignInManager<AppUser> signIn,
        AccountDataEraser eraser,
        LabelPhotoStore photos,
        ILoggerFactory loggerFactory,
        CancellationToken cancellationToken)
    {
        AppUser? user = await users.FindByIdAsync(currentUser.Id.ToString("D"));
        if (user is null)
        {
            return Results.Unauthorized();
        }

        // a borrowed unlocked phone must not be enough to erase the diary, and wrong guesses count toward the lockout
        string? password = request?.Password;
        if (string.IsNullOrEmpty(password) || password.Length > AccountRules.MaximumPasswordLength)
        {
            return AccountProblems.PasswordIncorrect();
        }

        SignInResult check = await signIn.CheckPasswordSignInAsync(user, password, lockoutOnFailure: true);
        if (check.IsLockedOut)
        {
            return AccountProblems.LockedOut();
        }

        if (!check.Succeeded)
        {
            return AccountProblems.PasswordIncorrect();
        }

        IReadOnlyList<string>? photoFiles = await eraser.DeleteAsync(user.Id, cancellationToken);
        if (photoFiles is not null)
        {
            try
            {
                photos.DeleteFiles(photoFiles);
            }
            catch (IOException exception)
            {
                loggerFactory.CreateLogger(typeof(AccountEndpoints))
                    .LogError("Label photos of a deleted account were not removed: {ErrorType}.", exception.GetType().Name);
            }
        }

        // other devices lose access on their next request: the user behind their cookie is gone
        await signIn.SignOutAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> GetSettingsAsync(
        UserSettingsStore settings,
        CancellationToken cancellationToken)
    {
        return Results.Ok(Map(await settings.GetAsync(cancellationToken)));
    }

    private static async Task<IResult> SetThemeAsync(
        SetThemeRequest? request,
        UserSettingsStore settings,
        CancellationToken cancellationToken)
    {
        string? theme = request?.Theme;
        if (theme is not null && !ThemeId().IsMatch(theme))
        {
            return ApiProblems.Invalid("theme", "The theme must be a short identifier.");
        }

        await settings.SetThemeAsync(theme, cancellationToken);
        return Results.Ok(Map(await settings.GetAsync(cancellationToken)));
    }

    private static async Task<IResult> SetPendingMealSessionAsync(
        SetPendingMealSessionRequest? request,
        UserSettingsStore settings,
        MealSessionStore sessions,
        CancellationToken cancellationToken)
    {
        Guid? id = request?.MealSessionId;

        // only a calculation of this account can be remembered
        if (id is { } sessionId && await sessions.FindAsync(sessionId, cancellationToken) is null)
        {
            return ApiProblems.MealSessionNotFound(sessionId);
        }

        await settings.SetPendingMealSessionAsync(id, cancellationToken);
        return Results.Ok(Map(await settings.GetAsync(cancellationToken)));
    }

    private static AccountSettingsResponse Map(StoredUserSettings settings)
    {
        return new AccountSettingsResponse(settings.Theme, settings.PendingMealSessionId);
    }

    [GeneratedRegex("^[a-z0-9-]{1,32}$")]
    private static partial Regex ThemeId();
}
