using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using NutriFlow.Api.Contracts;
using NutriFlow.Api.Services.Ai;
using NutriFlow.Infrastructure.Ai;
using static NutriFlow.Api.Tests.AiTestKit;

namespace NutriFlow.Api.Tests;

// the fake provider sits behind the same limits as groq, so these run without any provider
public sealed class AiLimitApiTests
{
    // 23:59:59 in Moscow
    private static readonly DateTimeOffset BeforeMidnight = new(2026, 11, 15, 20, 59, 59, TimeSpan.Zero);

    [Fact]
    public async Task TextLimit_RunsOutWithItsOwnProblemAndTheUsageShowsIt()
    {
        TestClock clock = new(BeforeMidnight);
        await using TestApiFactory factory = Create(clock, textPerDay: 2);
        using HttpClient client = await factory.CreateSignedInClientAsync();

        for (int attempt = 0; attempt < 2; attempt++)
        {
            using HttpResponseMessage created = await CreateSessionAsync(client);
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        }

        using HttpResponseMessage limited = await CreateSessionAsync(client);

        await AssertProblemAsync(limited, HttpStatusCode.TooManyRequests, "ai_quota_exceeded");
        Assert.Equal("1", Assert.Single(limited.Headers.GetValues("Retry-After")));
        string detail = (await ReadProblemAsync(limited)).GetProperty("detail").GetString()!;
        Assert.Contains("полночь по Москве", detail, StringComparison.Ordinal);
        Assert.Contains("свой ключ Groq", detail, StringComparison.Ordinal);

        AiUsageResponse usage = await GetUsageAsync(client);
        Assert.False(usage.UsesPersonalKey);
        Assert.Equal(new DateTimeOffset(2026, 11, 15, 21, 0, 0, TimeSpan.Zero), usage.ResetsAtUtc);
        Assert.Equal(
            [new("Text", 2, 2, 0), new("Photo", 0, 10, 10), new("Voice", 0, 10, 10)],
            usage.Items);
    }

    [Fact]
    public async Task ParallelRequestsOnTheLastAttempt_LetExactlyOneThrough()
    {
        await using TestApiFactory factory = Create(new TestClock(BeforeMidnight.AddHours(-12)), textPerDay: 3);
        using HttpClient client = await factory.CreateSignedInClientAsync();
        for (int attempt = 0; attempt < 2; attempt++)
        {
            using HttpResponseMessage created = await CreateSessionAsync(client);
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        }

        HttpResponseMessage[] responses = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => CreateSessionAsync(client)));

        try
        {
            Assert.Single(responses, response => response.StatusCode == HttpStatusCode.Created);
            Assert.Equal(7, responses.Count(response => response.StatusCode == HttpStatusCode.TooManyRequests));
            Assert.Equal(3, await UsedAsync(client, "Text"));
        }
        finally
        {
            foreach (HttpResponseMessage response in responses)
            {
                response.Dispose();
            }
        }
    }

    [Fact]
    public async Task RepeatWithTheSameIdempotencyKey_DoesNotSpendAnAttempt()
    {
        await using TestApiFactory factory = Create(new TestClock(BeforeMidnight), textPerDay: 1);
        using HttpClient client = await factory.CreateSignedInClientAsync();
        string key = Guid.NewGuid().ToString("D");

        using HttpResponseMessage first = await CreateSessionAsync(client, key);
        using HttpResponseMessage repeat = await CreateSessionAsync(client, key);

        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, repeat.StatusCode);
        Assert.Equal(1, await UsedAsync(client, "Text"));
    }

    [Fact]
    public async Task MidnightInTheZoneOfTheLimits_GivesANewDay()
    {
        TestClock clock = new(BeforeMidnight);
        await using TestApiFactory factory = Create(clock, textPerDay: 1);
        using HttpClient client = await factory.CreateSignedInClientAsync();
        using HttpResponseMessage spent = await CreateSessionAsync(client);
        using HttpResponseMessage limited = await CreateSessionAsync(client);
        Assert.Equal(HttpStatusCode.Created, spent.StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);

        // midnight in Moscow is 21:00 UTC, three hours before the day changes in UTC
        clock.Now = BeforeMidnight.AddSeconds(1);
        using HttpResponseMessage nextDay = await CreateSessionAsync(client);

        Assert.Equal(HttpStatusCode.Created, nextDay.StatusCode);
        AiUsageResponse usage = await GetUsageAsync(client);
        Assert.Equal(1, Assert.Single(usage.Items, item => item.Kind == "Text").Used);
        Assert.Equal(new DateTimeOffset(2026, 11, 16, 21, 0, 0, TimeSpan.Zero), usage.ResetsAtUtc);
    }

    // the fake provider has no voice or photos: the failed call must not cost the attempt
    [Fact]
    public async Task FailedProviderCall_GivesTheAttemptBack()
    {
        await using TestApiFactory factory = Create(new TestClock(BeforeMidnight), textPerDay: 30, voicePerDay: 1);
        using HttpClient client = await factory.CreateSignedInClientAsync();

        for (int attempt = 0; attempt < 3; attempt++)
        {
            using MultipartFormDataContent form = AudioForm();
            using HttpResponseMessage response = await client.PostAsync("/api/audio/transcribe", form);
            Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        }

        Assert.Equal(0, await UsedAsync(client, "Voice"));
    }

    // a request the user broke off keeps its attempt: the provider may have done the work already
    [Fact]
    public async Task FailureGivesTheAttemptBackButABrokenOffRequestKeepsIt()
    {
        await using TestApiFactory factory = Create(new TestClock(BeforeMidnight), textPerDay: 30);
        await using AsyncServiceScope scope = factory.CreateOwnerScope();
        AiQuota quota = scope.ServiceProvider.GetRequiredService<AiQuota>();
        using CancellationTokenSource aborted = new();

        await Assert.ThrowsAsync<HttpRequestException>(() => quota.RunAsync<int>(
            AiUsageKind.Text, () => throw new HttpRequestException("provider failed"), CancellationToken.None));
        // the user leaves while the provider works
        await Assert.ThrowsAsync<OperationCanceledException>(() => quota.RunAsync<int>(
            AiUsageKind.Text,
            async () =>
            {
                await aborted.CancelAsync();
                throw new OperationCanceledException(aborted.Token);
            },
            aborted.Token));

        Assert.Equal(1, Assert.Single(await quota.GetTodayAsync(CancellationToken.None), item => item.Kind == AiUsageKind.Text).Used);
    }

    [Fact]
    public async Task Counters_BelongToTheirUser()
    {
        await using TestApiFactory factory = Create(new TestClock(BeforeMidnight), textPerDay: 1);
        await factory.AddUserAsync("second@nutriflow.test");
        using HttpClient owner = await factory.CreateSignedInClientAsync();
        using HttpClient second = await factory.CreateSignedInClientAsync("second@nutriflow.test");

        using HttpResponseMessage ownerSession = await CreateSessionAsync(owner);
        using HttpResponseMessage ownerLimited = await CreateSessionAsync(owner);
        using HttpResponseMessage secondSession = await CreateSessionAsync(second);

        Assert.Equal(HttpStatusCode.Created, ownerSession.StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, ownerLimited.StatusCode);
        Assert.Equal(HttpStatusCode.Created, secondSession.StatusCode);
        Assert.Equal(1, await UsedAsync(second, "Text"));
    }

    // the per-minute limit follows the account, not the address: two users behind one address do not share it
    [Fact]
    public async Task MinuteLimit_IsPerUser()
    {
        await using TestApiFactory factory = Create(new TestClock(BeforeMidnight), textPerDay: 30, requestsPerMinute: 2);
        await factory.AddUserAsync("second@nutriflow.test");
        using HttpClient owner = await factory.CreateSignedInClientAsync();
        using HttpClient second = await factory.CreateSignedInClientAsync("second@nutriflow.test");

        for (int attempt = 0; attempt < 2; attempt++)
        {
            using HttpResponseMessage created = await CreateSessionAsync(owner);
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        }

        using HttpResponseMessage limited = await CreateSessionAsync(owner);
        using HttpResponseMessage other = await CreateSessionAsync(second);

        await AssertProblemAsync(limited, HttpStatusCode.TooManyRequests, "too_many_requests");
        Assert.Equal(HttpStatusCode.Created, other.StatusCode);
        // the minute limit refused before the provider, so no daily attempt was spent on it
        Assert.Equal(2, await UsedAsync(owner, "Text"));
    }

    [Fact]
    public async Task OwnKey_IsNotAvailableWithoutGroq()
    {
        await using TestApiFactory factory = Create(new TestClock(BeforeMidnight), textPerDay: 30);
        using HttpClient client = await factory.CreateSignedInClientAsync();

        GroqKeyResponse key = await client.GetFromJsonAsync<GroqKeyResponse>("/api/account/groq-key", JsonOptions)
            ?? throw new InvalidDataException();
        using HttpResponseMessage put = await client.PutAsJsonAsync(
            "/api/account/groq-key", new SetGroqKeyRequest("gsk_" + new string('a', 52)));

        Assert.Equal(new GroqKeyResponse(false, false, null, null), key);
        await AssertProblemAsync(put, HttpStatusCode.ServiceUnavailable, "ai_not_configured");
    }

    [Fact]
    public async Task WrongSettings_StopTheStart()
    {
        await using TestApiFactory negative = new(settings: new Dictionary<string, string?> { ["Ai:Quota:TextPerDay"] = "-1" });
        await using TestApiFactory zone = new(settings: new Dictionary<string, string?> { ["Ai:Quota:TimeZone"] = "Mars/Olympus" });

        Assert.Contains("Ai:Quota", Assert.Throws<InvalidOperationException>(() => negative.CreateClient()).Message,
            StringComparison.Ordinal);
        Assert.Contains("Ai:Quota:TimeZone", Assert.Throws<InvalidOperationException>(() => zone.CreateClient()).Message,
            StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("2026-11-15T20:59:59Z", "2026-11-15", "2026-11-15T21:00:00Z")]
    [InlineData("2026-11-15T21:00:00Z", "2026-11-16", "2026-11-16T21:00:00Z")]
    [InlineData("2026-11-15T00:30:00Z", "2026-11-15", "2026-11-15T21:00:00Z")]
    public void QuotaDay_FollowsMidnightOfTheZone(string utcNow, string day, string nextReset)
    {
        TimeZoneInfo moscow = TimeZoneInfo.FindSystemTimeZoneById("Europe/Moscow");
        DateTimeOffset now = DateTimeOffset.Parse(utcNow, CultureInfo.InvariantCulture);

        Assert.Equal(DateOnly.Parse(day, CultureInfo.InvariantCulture), AiQuotaDay.Of(now, moscow));
        Assert.Equal(
            DateTimeOffset.Parse(nextReset, CultureInfo.InvariantCulture),
            AiQuotaDay.NextResetUtc(now, moscow));
    }

    private static TestApiFactory Create(
        TestClock clock, int textPerDay, int voicePerDay = 10, int requestsPerMinute = 1000) =>
        new(
            settings: new Dictionary<string, string?>
            {
                ["Ai:Quota:TextPerDay"] = textPerDay.ToString(CultureInfo.InvariantCulture),
                ["Ai:Quota:VoicePerDay"] = voicePerDay.ToString(CultureInfo.InvariantCulture),
                ["Ai:Quota:RequestsPerMinute"] = requestsPerMinute.ToString(CultureInfo.InvariantCulture)
            },
            configureServices: services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(clock);
                // The HTTP client's cookie jar uses wall time, so don't expire its sign-in
                // cookie just because a quota test is simulating an older calendar date.
                services.PostConfigure<CookieAuthenticationOptions>(IdentityConstants.ApplicationScheme,
                    options => options.TimeProvider = TimeProvider.System);
            });
}
