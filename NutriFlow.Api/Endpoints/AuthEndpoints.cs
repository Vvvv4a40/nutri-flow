using Microsoft.AspNetCore.Identity;
using NutriFlow.Api.Configuration;
using NutriFlow.Api.Contracts;
using NutriFlow.Api.Services.Accounts;
using NutriFlow.Api.Services.Email;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Api.Endpoints;

internal static class AuthEndpoints
{
    public static void MapAuthEndpoints(this WebApplication app)
    {
        RouteGroupBuilder open = app.MapGroup("/api/auth")
            .WithTags("Accounts")
            .AllowAnonymous()
            .RequireRateLimiting(AccountsSetup.AuthRateLimitPolicy);

        open.MapPost("/register", RegisterAsync)
            .WithName("Register")
            .WithSummary("Creates an account by an invite code and sends a confirmation email; the answer never tells whether the address was taken.")
            .Produces(StatusCodes.Status202Accepted)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status429TooManyRequests);

        open.MapPost("/login", LoginAsync)
            .WithName("Login")
            .WithSummary("Checks the password and sets the HttpOnly sign-in cookie.")
            .Produces<AccountResponse>(StatusCodes.Status200OK)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status401Unauthorized)
            .ProducesProblem(StatusCodes.Status403Forbidden)
            .ProducesProblem(StatusCodes.Status429TooManyRequests);

        open.MapPost("/confirm-email", ConfirmEmailAsync)
            .WithName("ConfirmEmail")
            .WithSummary("Confirms the email address with the token from the email link.")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status429TooManyRequests);

        open.MapPost("/resend-confirmation", ResendConfirmationAsync)
            .WithName("ResendConfirmation")
            .WithSummary("Sends the confirmation email again when the address has an unconfirmed account.")
            .Produces(StatusCodes.Status202Accepted)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status429TooManyRequests);

        open.MapPost("/forgot-password", ForgotPasswordAsync)
            .WithName("ForgotPassword")
            .WithSummary("Sends a password reset link when the address has an account.")
            .Produces(StatusCodes.Status202Accepted)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status429TooManyRequests);

        open.MapPost("/reset-password", ResetPasswordAsync)
            .WithName("ResetPassword")
            .WithSummary("Sets a new password with the token from the email link and signs out every device.")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status429TooManyRequests);

        open.MapGet("/operator", GetOperator)
            .WithName("GetOperator")
            .WithSummary("Names the operator of the service, the contact for data requests and the country of the server, for the privacy policy.")
            .Produces<OperatorResponse>(StatusCodes.Status200OK)
            .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // open so that a device with an expired cookie can still clear it
        app.MapPost("/api/auth/logout", LogoutAsync)
            .WithName("Logout")
            .WithSummary("Removes the sign-in cookie on this device.")
            .WithTags("Accounts")
            .AllowAnonymous()
            .Produces(StatusCodes.Status204NoContent);

        app.MapGet("/api/auth/me", GetCurrentAccountAsync)
            .WithName("GetCurrentAccount")
            .WithSummary("Returns the signed-in account, or 401 when nobody is signed in.")
            .WithTags("Accounts")
            .Produces<AccountResponse>(StatusCodes.Status200OK)
            .ProducesProblem(StatusCodes.Status401Unauthorized);
    }

    private static IResult GetOperator(OperatorInfo info) =>
        Results.Ok(new OperatorResponse(info.Name, info.Contact, info.HostingCountry));

    private static async Task<IResult> RegisterAsync(
        RegisterRequest? request,
        RegistrationService registration,
        CancellationToken cancellationToken)
    {
        string? email = AccountRules.NormalizeEmail(request?.Email);
        if (email is null)
        {
            return ApiProblems.Invalid("email", "Введите почту, например name@example.com.");
        }

        if (AccountRules.DescribePasswordProblem(request!.Password) is { } passwordProblem)
        {
            return ApiProblems.Invalid("password", passwordProblem);
        }

        if (!request.AcceptedPrivacyPolicy)
        {
            return ApiProblems.Invalid(
                "acceptedPrivacyPolicy",
                "Чтобы создать аккаунт, согласитесь с политикой конфиденциальности.");
        }

        RegistrationOutcome outcome = await registration.RegisterAsync(
            email,
            request.Password!,
            request.InviteCode,
            cancellationToken);

        return outcome == RegistrationOutcome.InvalidInvite
            ? AccountProblems.InvalidInvite()
            : Results.Accepted();
    }

    private static async Task<IResult> LoginAsync(
        LoginRequest? request,
        UserManager<AppUser> users,
        SignInManager<AppUser> signIn,
        DummyPasswordHash dummyHash,
        AdminEmails adminEmails)
    {
        string? email = AccountRules.NormalizeEmail(request?.Email);
        string? password = request?.Password;

        if (email is null || string.IsNullOrEmpty(password) ||
            password.Length > AccountRules.MaximumPasswordLength)
        {
            return AccountProblems.InvalidCredentials();
        }

        AppUser? user = await users.FindByEmailAsync(email);
        if (user is null)
        {
            // the same hashing work as for a real account, so the timing does not reveal unknown addresses
            users.PasswordHasher.VerifyHashedPassword(new AppUser(), dummyHash.Value, password);
            return AccountProblems.InvalidCredentials();
        }

        // a locked account says so only to someone who knows its password: otherwise five wrong guesses would tell
        // a stranger that the address is registered. the check hashes like any other attempt
        if (await users.IsLockedOutAsync(user))
        {
            return await users.CheckPasswordAsync(user, password)
                ? AccountProblems.LockedOut()
                : AccountProblems.InvalidCredentials();
        }

        // the password is checked before the confirmation, so "confirm your email" is only said to the owner
        SignInResult result = await signIn.CheckPasswordSignInAsync(user, password, lockoutOnFailure: true);

        if (!result.Succeeded)
        {
            // the attempt that has just locked the account was a wrong password as well
            return AccountProblems.InvalidCredentials();
        }

        if (!user.EmailConfirmed)
        {
            return AccountProblems.EmailNotConfirmed(user.Email!);
        }

        await signIn.SignInAsync(user, isPersistent: true);
        return Results.Ok(new AccountResponse(user.Id, user.Email!, adminEmails.Contains(user.Email)));
    }

    private static async Task<IResult> ConfirmEmailAsync(
        ConfirmEmailRequest? request,
        UserManager<AppUser> users)
    {
        string? token = AccountEmails.DecodeToken(request?.Token);
        AppUser? user = request is null || token is null
            ? null
            : await users.FindByIdAsync(request.UserId.ToString("D"));

        if (user is null || !(await users.ConfirmEmailAsync(user, token!)).Succeeded)
        {
            return AccountProblems.LinkExpired();
        }

        return Results.NoContent();
    }

    private static async Task<IResult> ResendConfirmationAsync(
        EmailRequest? request,
        UserManager<AppUser> users,
        AccountEmails emails)
    {
        string? email = AccountRules.NormalizeEmail(request?.Email);
        if (email is null)
        {
            return ApiProblems.Invalid("email", "Введите почту, например name@example.com.");
        }

        AppUser? user = await users.FindByEmailAsync(email);
        if (user is { EmailConfirmed: false })
        {
            string token = await users.GenerateEmailConfirmationTokenAsync(user);
            emails.SendConfirmation(user.Email!, user.Id, token);
        }

        return Results.Accepted();
    }

    private static async Task<IResult> ForgotPasswordAsync(
        EmailRequest? request,
        UserManager<AppUser> users,
        AccountEmails emails)
    {
        string? email = AccountRules.NormalizeEmail(request?.Email);
        if (email is null)
        {
            return ApiProblems.Invalid("email", "Введите почту, например name@example.com.");
        }

        AppUser? user = await users.FindByEmailAsync(email);
        if (user is not null)
        {
            string token = await users.GeneratePasswordResetTokenAsync(user);
            emails.SendPasswordReset(user.Email!, user.Id, token);
        }

        return Results.Accepted();
    }

    private static async Task<IResult> ResetPasswordAsync(
        ResetPasswordRequest? request,
        UserManager<AppUser> users)
    {
        if (AccountRules.DescribePasswordProblem(request?.NewPassword) is { } passwordProblem)
        {
            return ApiProblems.Invalid("newPassword", passwordProblem);
        }

        string? token = AccountEmails.DecodeToken(request!.Token);
        AppUser? user = token is null ? null : await users.FindByIdAsync(request.UserId.ToString("D"));

        if (user is null)
        {
            return AccountProblems.LinkExpired();
        }

        // the link reached the mailbox, which proves the address as well as a confirmation link would, and the owner
        // should not wait out a lockout someone else caused. set before the reset, so its one checked update saves
        // them together with the password; with a refused token nothing is saved
        user.EmailConfirmed = true;
        user.LockoutEnd = null;
        user.AccessFailedCount = 0;

        // a new security stamp comes with the new password, so every signed-in device is signed out
        return (await users.ResetPasswordAsync(user, token!, request.NewPassword!)).Succeeded
            ? Results.NoContent()
            : AccountProblems.LinkExpired();
    }

    private static async Task<IResult> LogoutAsync(SignInManager<AppUser> signIn)
    {
        await signIn.SignOutAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> GetCurrentAccountAsync(
        CurrentUser currentUser,
        UserManager<AppUser> users,
        AdminEmails adminEmails)
    {
        AppUser? user = await users.FindByIdAsync(currentUser.Id.ToString("D"));

        return user is null
            ? Results.Unauthorized()
            : Results.Ok(new AccountResponse(user.Id, user.Email!, adminEmails.Contains(user.Email)));
    }
}

public sealed class DummyPasswordHash
{
    public DummyPasswordHash(string value)
    {
        Value = value;
    }

    public string Value { get; }
}
