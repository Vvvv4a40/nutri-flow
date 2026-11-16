using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NutriFlow.Api.Contracts;
using NutriFlow.Api.Services.Email;
using NutriFlow.Infrastructure.Accounts;
using NutriFlow.Infrastructure.Persistence;
using NutriFlow.Testing;

namespace NutriFlow.Api.Tests;

public sealed class AccountApiTests
{
    private const string NewPassword = "a long new passphrase";

    [Fact]
    public async Task Register_WithInvite_SendsConfirmationAndSignsInOnlyAfterIt()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        string code = await CreateInviteAsync(factory);
        using HttpClient client = factory.CreateAnonymousClient();
        const string email = "new.user@example.test";

        using HttpResponseMessage registered = await RegisterAsync(client, email, TestUsers.Password, code);
        Assert.Equal(HttpStatusCode.Accepted, registered.StatusCode);
        EmailMessage confirmation = factory.Emails.Single(email, AccountEmails.ConfirmationKind);

        // the wrong password says nothing about the unconfirmed account; the right one asks for the confirmation
        await AssertProblemAsync(await LoginAsync(client, email, "not the password"), HttpStatusCode.Unauthorized, "invalid_credentials");
        using HttpResponseMessage early = await LoginAsync(client, email, TestUsers.Password);
        await AssertProblemAsync(early, HttpStatusCode.Forbidden, "email_not_confirmed");

        (Guid userId, string token) = TestAuth.ReadLink(confirmation, "confirm-email");
        using HttpResponseMessage confirmed = await client.PostAsJsonAsync("/api/auth/confirm-email", new { userId, token });
        Assert.Equal(HttpStatusCode.NoContent, confirmed.StatusCode);

        using HttpResponseMessage login = await LoginAsync(client, email, TestUsers.Password);
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        AccountResponse me = Assert.IsType<AccountResponse>(await client.GetFromJsonAsync<AccountResponse>("/api/auth/me"));
        Assert.Equal(email, me.Email);
        Assert.False(me.IsAdmin);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("AAAA-BBBB-CCCC")]
    public async Task Register_WithoutValidInvite_CreatesNothing(string? code)
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = factory.CreateAnonymousClient();

        using HttpResponseMessage response = await RegisterAsync(client, "stranger@example.test", TestUsers.Password, code);

        await AssertProblemAsync(response, HttpStatusCode.BadRequest, "invite_invalid");
        Assert.Equal(1, await CountAsync(factory, """SELECT COUNT(*)::int AS "Value" FROM "Users" """));
        Assert.Empty(factory.Emails.Messages);
    }

    [Fact]
    public async Task Operator_IsOpenWithoutSigningInAndComesFromTheSettings()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = factory.CreateAnonymousClient();

        OperatorResponse info = Assert.IsType<OperatorResponse>(
            await client.GetFromJsonAsync<OperatorResponse>("/api/auth/operator"));

        Assert.Equal("Test Operator", info.Name);
        Assert.Equal("privacy@nutriflow.test", info.Contact);
        Assert.Equal("Testland", info.HostingCountry);
    }

    [Fact]
    public async Task Register_ExistingAddress_AnswersLikeANewOneAndTellsOnlyTheOwner()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        string code = await CreateInviteAsync(factory, maxUses: 2);
        using HttpClient client = factory.CreateAnonymousClient();

        using HttpResponseMessage existing = await RegisterAsync(client, TestUsers.OwnerEmail, "another password!", code);
        using HttpResponseMessage fresh = await RegisterAsync(client, "fresh@example.test", "another password!", code);

        Assert.Equal(HttpStatusCode.Accepted, existing.StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, fresh.StatusCode);
        Assert.Equal(await existing.Content.ReadAsStringAsync(), await fresh.Content.ReadAsStringAsync());
        factory.Emails.Single(TestUsers.OwnerEmail, AccountEmails.AlreadyRegisteredKind);
        factory.Emails.Single("fresh@example.test", AccountEmails.ConfirmationKind);
        // the old password still works: the attempt did not touch the existing account
        using HttpClient owner = await factory.CreateSignedInClientAsync();
        Assert.Equal(2, await CountAsync(factory, """SELECT "UsedCount" AS "Value" FROM "Invites" """));
    }

    [Theory]
    [InlineData("short", "password")]
    [InlineData("", "password")]
    public async Task Register_WithShortPassword_KeepsTheInvite(string password, string field)
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        string code = await CreateInviteAsync(factory);
        using HttpClient client = factory.CreateAnonymousClient();

        using HttpResponseMessage response = await RegisterAsync(client, "short@example.test", password, code);

        using JsonDocument problem = await AssertProblemAsync(response, HttpStatusCode.BadRequest, "validation_failed");
        Assert.Equal(
            "Пароль должен быть не короче 10 символов.",
            problem.RootElement.GetProperty("errors").GetProperty(field)[0].GetString());
        Assert.Equal(0, await CountAsync(factory, """SELECT "UsedCount" AS "Value" FROM "Invites" """));
    }

    [Fact]
    public async Task Register_WithoutConsent_IsRejected()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        string code = await CreateInviteAsync(factory);
        using HttpClient client = factory.CreateAnonymousClient();

        using HttpResponseMessage response = await client.PostAsJsonAsync("/api/auth/register", new
        {
            email = "consent@example.test",
            password = TestUsers.Password,
            inviteCode = code,
            acceptedPrivacyPolicy = false
        });

        using JsonDocument problem = await AssertProblemAsync(response, HttpStatusCode.BadRequest, "validation_failed");
        Assert.True(problem.RootElement.GetProperty("errors").TryGetProperty("acceptedPrivacyPolicy", out _));
    }

    [Fact]
    public async Task Register_AdministratorAddress_NeedsNoInviteAndManagesInvites()
    {
        const string adminEmail = "Admin@Example.test";
        await using TestApiFactory factory = new(
            seedDemoData: false,
            settings: new Dictionary<string, string?> { ["Admin:Emails:0"] = "admin@example.test" });
        using HttpClient client = factory.CreateAnonymousClient();

        using HttpResponseMessage registered = await RegisterAsync(client, adminEmail, TestUsers.Password, null);
        Assert.Equal(HttpStatusCode.Accepted, registered.StatusCode);
        (Guid userId, string token) = TestAuth.ReadLink(
            factory.Emails.Single(adminEmail, AccountEmails.ConfirmationKind), "confirm-email");
        (await client.PostAsJsonAsync("/api/auth/confirm-email", new { userId, token })).EnsureSuccessStatusCode();
        using HttpClient admin = await factory.CreateSignedInClientAsync(adminEmail);

        Assert.True((await admin.GetFromJsonAsync<AccountResponse>("/api/auth/me"))!.IsAdmin);
        using HttpResponseMessage created = await admin.PostAsJsonAsync(
            "/api/admin/invites", new { maxUses = 3, expiresInDays = 7, note = "для проверяющего" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        InviteResponse invite = (await created.Content.ReadFromJsonAsync<InviteResponse>())!;
        Assert.Matches("^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$", invite.Code);
        Assert.Equal(3, invite.MaxUses);
        Assert.Single((await admin.GetFromJsonAsync<InviteResponse[]>("/api/admin/invites"))!);

        // a code is typed by hand: lower case and spaces are fine
        using HttpResponseMessage withCode = await RegisterAsync(
            client, "guest@example.test", TestUsers.Password, invite.Code.Replace("-", " ").ToLowerInvariant());
        Assert.Equal(HttpStatusCode.Accepted, withCode.StatusCode);

        Assert.Equal(HttpStatusCode.NoContent,
            (await admin.PostAsync($"/api/admin/invites/{invite.Id}/disable", null)).StatusCode);
        await AssertProblemAsync(
            await RegisterAsync(client, "late@example.test", TestUsers.Password, invite.Code),
            HttpStatusCode.BadRequest,
            "invite_invalid");
    }

    [Fact]
    public async Task AdminEndpoints_ForbidOtherAccounts()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient owner = await factory.CreateSignedInClientAsync();

        Assert.Equal(HttpStatusCode.Forbidden, (await owner.GetAsync("/api/admin/invites")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await owner.PostAsJsonAsync("/api/admin/invites", new { maxUses = 1 })).StatusCode);
        Assert.Equal(0, await CountAsync(factory, """SELECT COUNT(*)::int AS "Value" FROM "Invites" """));
    }

    [Fact]
    public async Task Register_ManyPeopleRaceForTheLastUse_OnlyOneGetsIt()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        string code = await CreateInviteAsync(factory);
        using HttpClient client = factory.CreateAnonymousClient();

        HttpResponseMessage[] responses = await Task.WhenAll(Enumerable.Range(0, 12).Select(index =>
            RegisterAsync(client, $"racer{index}@example.test", TestUsers.Password, code)));

        Assert.Equal(1, responses.Count(response => response.StatusCode == HttpStatusCode.Accepted));
        Assert.Equal(11, responses.Count(response => response.StatusCode == HttpStatusCode.BadRequest));
        Assert.Equal(1, await CountAsync(factory, """SELECT "UsedCount" AS "Value" FROM "Invites" """));
        Assert.Equal(2, await CountAsync(factory, """SELECT COUNT(*)::int AS "Value" FROM "Users" """));
        Assert.Single(factory.Emails.Messages);
        foreach (HttpResponseMessage response in responses)
        {
            response.Dispose();
        }
    }

    [Fact]
    public async Task Invite_PastItsDate_IsNotAccepted()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        string code = await CreateInviteAsync(factory, expiresAtUtc: DateTimeOffset.UtcNow.AddMinutes(-1));
        using HttpClient client = factory.CreateAnonymousClient();

        await AssertProblemAsync(
            await RegisterAsync(client, "late@example.test", TestUsers.Password, code),
            HttpStatusCode.BadRequest,
            "invite_invalid");
    }

    [Fact]
    public async Task Login_UnknownAddressAndWrongPassword_LookTheSame()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = factory.CreateAnonymousClient();

        using JsonDocument unknown = await AssertProblemAsync(
            await LoginAsync(client, "nobody@example.test", TestUsers.Password), HttpStatusCode.Unauthorized, "invalid_credentials");
        using JsonDocument wrong = await AssertProblemAsync(
            await LoginAsync(client, TestUsers.OwnerEmail, "not the password"), HttpStatusCode.Unauthorized, "invalid_credentials");

        Assert.Equal(
            unknown.RootElement.GetProperty("detail").GetString(),
            wrong.RootElement.GetProperty("detail").GetString());
        Assert.Equal("Неверная почта или пароль.", wrong.RootElement.GetProperty("detail").GetString());
    }

    [Fact]
    public async Task Login_FiveWrongPasswords_LockTheAccountForFifteenMinutes()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = factory.CreateAnonymousClient();

        for (int attempt = 0; attempt < 6; attempt++)
        {
            // the locked account answers a wrong password exactly like an unknown address does
            await AssertProblemAsync(
                await LoginAsync(client, TestUsers.OwnerEmail, "not the password"), HttpStatusCode.Unauthorized, "invalid_credentials");
        }

        using JsonDocument locked = await AssertProblemAsync(
            await LoginAsync(client, TestUsers.OwnerEmail, TestUsers.Password), HttpStatusCode.Forbidden, "account_locked");
        Assert.Equal("Слишком много попыток. Повторите через 15 минут.", locked.RootElement.GetProperty("detail").GetString());

        await using AsyncServiceScope scope = factory.CreateOwnerScope();
        NutriFlowDbContext db = scope.ServiceProvider.GetRequiredService<NutriFlowDbContext>();
        AppUser owner = await db.Users.AsNoTracking().SingleAsync(user => user.Id == TestUsers.OwnerId);
        TimeSpan remaining = owner.LockoutEnd!.Value - DateTimeOffset.UtcNow;
        Assert.InRange(remaining, TimeSpan.FromMinutes(14), TimeSpan.FromMinutes(15));
    }

    [Fact]
    public async Task LoginCookie_IsHttpOnlySecureLaxAndLastsThirtyDays()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = factory.CreateAnonymousClient();

        using HttpResponseMessage response = await LoginAsync(client, TestUsers.OwnerEmail, TestUsers.Password);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        string cookie = Assert.Single(response.Headers.GetValues("Set-Cookie"), value => value.StartsWith("NutriFlow.Auth=", StringComparison.Ordinal));
        string[] attributes = cookie.Split(';', StringSplitOptions.TrimEntries);
        Assert.Contains("httponly", attributes, StringComparer.OrdinalIgnoreCase);
        Assert.Contains("secure", attributes, StringComparer.OrdinalIgnoreCase);
        Assert.Contains("samesite=lax", attributes, StringComparer.OrdinalIgnoreCase);
        Assert.Contains("path=/", attributes, StringComparer.OrdinalIgnoreCase);
        DateTimeOffset expires = DateTimeOffset.Parse(
            attributes.Single(attribute => attribute.StartsWith("expires=", StringComparison.OrdinalIgnoreCase))["expires=".Length..],
            System.Globalization.CultureInfo.InvariantCulture);
        Assert.InRange(expires - DateTimeOffset.UtcNow, TimeSpan.FromDays(29.9), TimeSpan.FromDays(30.1));
    }

    [Fact]
    public async Task SignedInRequest_DoesNotIssueTheCookieAgain()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = await factory.CreateSignedInClientAsync();

        // a cookie written by every answer could come back from a slow answer after the next person signed in
        using HttpResponseMessage response = await client.GetAsync("/api/auth/me");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.False(response.Headers.Contains("Set-Cookie"));
    }

    [Fact]
    public async Task Logout_RemovesTheCookieOnThisDeviceOnly()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient phone = await factory.CreateSignedInClientAsync();
        using HttpClient laptop = await factory.CreateSignedInClientAsync();

        using HttpResponseMessage logout = await laptop.PostAsync("/api/auth/logout", null);

        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await laptop.GetAsync("/api/auth/me")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await phone.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task PasswordReset_ChangesThePasswordAndSignsOutEveryDevice()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient phone = await factory.CreateSignedInClientAsync();
        using HttpClient client = factory.CreateAnonymousClient();

        Assert.Equal(HttpStatusCode.Accepted,
            (await client.PostAsJsonAsync("/api/auth/forgot-password", new { email = "nobody@example.test" })).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted,
            (await client.PostAsJsonAsync("/api/auth/forgot-password", new { email = TestUsers.OwnerEmail })).StatusCode);
        EmailMessage message = Assert.Single(factory.Emails.Messages);
        Assert.Equal(TestUsers.OwnerEmail, message.To);
        (Guid userId, string token) = TestAuth.ReadLink(message, "reset-password");

        await AssertProblemAsync(
            await client.PostAsJsonAsync("/api/auth/reset-password", new { userId, token, newPassword = "short" }),
            HttpStatusCode.BadRequest,
            "validation_failed");
        using HttpResponseMessage reset = await client.PostAsJsonAsync(
            "/api/auth/reset-password", new { userId, token, newPassword = NewPassword });
        Assert.Equal(HttpStatusCode.NoContent, reset.StatusCode);

        // the security stamp changed with the password, so the cookie of the other device stops working at once
        Assert.Equal(HttpStatusCode.Unauthorized, (await phone.GetAsync("/api/auth/me")).StatusCode);
        await AssertProblemAsync(await LoginAsync(client, TestUsers.OwnerEmail, TestUsers.Password), HttpStatusCode.Unauthorized, "invalid_credentials");
        Assert.Equal(HttpStatusCode.OK, (await LoginAsync(client, TestUsers.OwnerEmail, NewPassword)).StatusCode);
        await AssertProblemAsync(
            await client.PostAsJsonAsync("/api/auth/reset-password", new { userId, token, newPassword = "yet another passphrase" }),
            HttpStatusCode.BadRequest,
            "link_expired");
    }

    [Fact]
    public async Task PasswordReset_LiftsALockoutSomeoneElseCaused()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = factory.CreateAnonymousClient();
        for (int attempt = 0; attempt < 5; attempt++)
        {
            (await LoginAsync(client, TestUsers.OwnerEmail, "not the password")).Dispose();
        }

        (await client.PostAsJsonAsync("/api/auth/forgot-password", new { email = TestUsers.OwnerEmail })).EnsureSuccessStatusCode();
        (Guid userId, string token) = TestAuth.ReadLink(
            factory.Emails.Single(TestUsers.OwnerEmail, AccountEmails.PasswordResetKind), "reset-password");
        Assert.Equal(HttpStatusCode.NoContent,
            (await client.PostAsJsonAsync("/api/auth/reset-password", new { userId, token, newPassword = NewPassword })).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await LoginAsync(client, TestUsers.OwnerEmail, NewPassword)).StatusCode);
    }

    [Fact]
    public async Task PasswordReset_ConfirmsTheAddressOfAnUnconfirmedAccount()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        string code = await CreateInviteAsync(factory);
        using HttpClient client = factory.CreateAnonymousClient();
        const string email = "forgetful@example.test";
        (await RegisterAsync(client, email, TestUsers.Password, code)).EnsureSuccessStatusCode();

        (await client.PostAsJsonAsync("/api/auth/forgot-password", new { email })).EnsureSuccessStatusCode();
        (Guid userId, string token) = TestAuth.ReadLink(
            factory.Emails.Single(email, AccountEmails.PasswordResetKind), "reset-password");
        (await client.PostAsJsonAsync("/api/auth/reset-password", new { userId, token, newPassword = NewPassword }))
            .EnsureSuccessStatusCode();

        Assert.Equal(HttpStatusCode.OK, (await LoginAsync(client, email, NewPassword)).StatusCode);
    }

    [Fact]
    public async Task ResendConfirmation_SendsOnlyForUnconfirmedAccounts()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        string code = await CreateInviteAsync(factory);
        using HttpClient client = factory.CreateAnonymousClient();
        (await RegisterAsync(client, "waiting@example.test", TestUsers.Password, code)).EnsureSuccessStatusCode();

        foreach (string email in new[] { "waiting@example.test", TestUsers.OwnerEmail, "nobody@example.test" })
        {
            Assert.Equal(HttpStatusCode.Accepted,
                (await client.PostAsJsonAsync("/api/auth/resend-confirmation", new { email })).StatusCode);
        }

        Assert.Equal(2, factory.Emails.Messages.Count(message => message.To == "waiting@example.test"));
        Assert.DoesNotContain(factory.Emails.Messages, message => message.To != "waiting@example.test");
    }

    [Theory]
    [InlineData("not-base64-$$$")]
    [InlineData("dGFtcGVyZWQ")]
    public async Task ConfirmEmail_WithBrokenToken_SaysTheLinkExpired(string token)
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = factory.CreateAnonymousClient();

        using JsonDocument problem = await AssertProblemAsync(
            await client.PostAsJsonAsync("/api/auth/confirm-email", new { userId = TestUsers.OwnerId, token }),
            HttpStatusCode.BadRequest,
            "link_expired");
        Assert.Equal("Ссылка устарела. Запросите новое письмо.", problem.RootElement.GetProperty("detail").GetString());
    }

    [Fact]
    public async Task ChangingRequest_WithoutClientHeader_IsRejectedBeforeAnythingElse()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient bare = factory.CreateAnonymousClient(withClientHeader: false);

        await AssertProblemAsync(
            await LoginAsync(bare, TestUsers.OwnerEmail, TestUsers.Password),
            HttpStatusCode.BadRequest,
            "client_header_required");
        Assert.Equal(HttpStatusCode.OK, (await bare.GetAsync("/health/live")).StatusCode);

        // a signed-in browser tab is not enough either: a form on another site would carry the cookie
        using HttpClient signedIn = await factory.CreateSignedInClientAsync();
        signedIn.DefaultRequestHeaders.Remove(TestAuth.ClientHeader);
        await AssertProblemAsync(
            await signedIn.PutAsJsonAsync("/api/account/settings/theme", new { theme = "dark" }),
            HttpStatusCode.BadRequest,
            "client_header_required");
        Assert.Equal(HttpStatusCode.OK, (await signedIn.GetAsync("/api/account/settings")).StatusCode);
    }

    [Fact]
    public async Task Settings_AreStoredPerAccountAndEachValueSeparately()
    {
        await using TestApiFactory factory = new();
        using HttpClient client = await factory.CreateSignedInClientAsync();
        using HttpResponseMessage created = await client.PostAsJsonAsync("/api/meal-sessions", new
        {
            messages = new[] { "Добавил 200 г демо-продукта A.", "Потом добавил 100 г демо-продукта B.", "Готовое блюдо весит 250 г.", "Съел 125 г, потом ещё две порции по 62,5 г." },
            mealDate = new DateOnly(2026, 10, 5)
        });
        MealSessionResponse session = (await created.Content.ReadFromJsonAsync<MealSessionResponse>())!;

        Assert.Equal(new AccountSettingsResponse(null, null), await client.GetFromJsonAsync<AccountSettingsResponse>("/api/account/settings"));
        (await client.PutAsJsonAsync("/api/account/settings/pending-meal-session", new { mealSessionId = session.Id })).EnsureSuccessStatusCode();
        (await client.PutAsJsonAsync("/api/account/settings/theme", new { theme = "dark" })).EnsureSuccessStatusCode();
        Assert.Equal(new AccountSettingsResponse("dark", session.Id), await client.GetFromJsonAsync<AccountSettingsResponse>("/api/account/settings"));

        await AssertProblemAsync(
            await client.PutAsJsonAsync("/api/account/settings/theme", new { theme = "<script>" }),
            HttpStatusCode.BadRequest,
            "validation_failed");
        await AssertProblemAsync(
            await client.PutAsJsonAsync("/api/account/settings/pending-meal-session", new { mealSessionId = Guid.NewGuid() }),
            HttpStatusCode.NotFound,
            "meal_session_not_found");
        (await client.PutAsJsonAsync("/api/account/settings/pending-meal-session", new { mealSessionId = (Guid?)null })).EnsureSuccessStatusCode();
        Assert.Equal(new AccountSettingsResponse("dark", null), await client.GetFromJsonAsync<AccountSettingsResponse>("/api/account/settings"));
    }

    internal static Task<HttpResponseMessage> RegisterAsync(HttpClient client, string email, string password, string? code) =>
        client.PostAsJsonAsync("/api/auth/register", new
        {
            email,
            password,
            inviteCode = code,
            acceptedPrivacyPolicy = true
        });

    internal static Task<HttpResponseMessage> LoginAsync(HttpClient client, string email, string password) =>
        client.PostAsJsonAsync("/api/auth/login", new { email, password });

    internal static async Task<string> CreateInviteAsync(
        TestApiFactory factory,
        int maxUses = 1,
        DateTimeOffset? expiresAtUtc = null)
    {
        await using AsyncServiceScope scope = factory.CreateOwnerScope();
        InviteStore invites = scope.ServiceProvider.GetRequiredService<InviteStore>();
        StoredInvite invite = await invites.CreateAsync(maxUses, expiresAtUtc ?? DateTimeOffset.UtcNow.AddDays(1), null);
        return invite.Code;
    }

    internal static async Task<int> CountAsync(TestApiFactory factory, string sql)
    {
        await using AsyncServiceScope scope = factory.CreateOwnerScope();
        NutriFlowDbContext db = scope.ServiceProvider.GetRequiredService<NutriFlowDbContext>();
        return await db.Database.SqlQueryRaw<int>(sql).SingleAsync();
    }

    internal static async Task<JsonDocument> AssertProblemAsync(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        using (response)
        {
            string body = await response.Content.ReadAsStringAsync();
            Assert.True(status == response.StatusCode, $"Expected {(int)status}, received {(int)response.StatusCode}: {body}");
            Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
            JsonDocument problem = JsonDocument.Parse(body);
            Assert.Equal(code, problem.RootElement.GetProperty("code").GetString());
            return problem;
        }
    }
}
