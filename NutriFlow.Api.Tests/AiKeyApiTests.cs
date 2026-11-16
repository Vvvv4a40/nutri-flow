using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http;
using Microsoft.Extensions.Logging;
using NutriFlow.Api.Contracts;
using NutriFlow.Api.Services.Ai;
using NutriFlow.Infrastructure.Ai;
using NutriFlow.Infrastructure.Persistence;
using NutriFlow.Testing;
using static NutriFlow.Api.Tests.AiTestKit;

namespace NutriFlow.Api.Tests;

public sealed class AiKeyApiTests
{
    private const string SharedKey = "test-key";
    private const string ValidKey = "gsk_ValidPersonalKeyForTests0123456789abcdefABCDEF0123";
    private const string RevokedKey = "gsk_RevokedPersonalKeyForTests0123456789abcdefABCDEF01";
    private const string RejectedKey = "gsk_RejectedPersonalKeyForTests0123456789abcdefABCDEF0";
    private const string Draft = """
        {"dishes":[
          {"name":"Гречка варёная","ingredients":[{"productName":"Гречка варёная","weightInGrams":200,"weightQuality":"exact","removedWeightInGrams":0,"removedWeightQuality":"exact"}],"finalWeightInGrams":200,"finalWeightQuality":"exact","portions":[{"weightInGrams":200,"fractionOfDish":null,"weightQuality":"exact"}]}
        ],"clarificationQuestions":[]}
        """;
    private const string Estimate = """
        {"items":[{"name":"Гречка варёная","known":true,"calories":110,"proteinGrams":4,"fatGrams":1,"carbohydratesGrams":21}]}
        """;

    [Fact]
    public async Task SavedKey_IsCheckedEncryptedAndServesTheUserWithoutLimits()
    {
        // the shared key may not be used at all: everything below must go with the user's key
        await using GroqFixture fixture = new(textPerDay: 0);

        GroqKeyResponse saved = await SaveKeyAsync(fixture.Client, ValidKey);

        Assert.Equal(new GroqKeyResponse(true, true, ValidKey[^4..], saved.UpdatedAtUtc), saved);
        Assert.Equal(new RecordedRequest("GET", "/openai/v1/models", ValidKey), Assert.Single(fixture.Transport.Requests));
        Assert.Equal(saved, await GetKeyAsync(fixture.Client));

        using HttpResponseMessage created = await CreateSessionAsync(fixture.Client, "Гречка 200 г.");

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.All(fixture.Transport.Requests, request => Assert.Equal(ValidKey, request.Key));
        Assert.Equal(3, fixture.Transport.Requests.Count);
        AiUsageResponse usage = await GetUsageAsync(fixture.Client);
        Assert.True(usage.UsesPersonalKey);
        Assert.All(usage.Items, item => Assert.Equal(0, item.Used));
    }

    [Fact]
    public async Task KeyRejectedByGroqOnSave_IsNotStored()
    {
        await using GroqFixture fixture = new();

        using HttpResponseMessage response = await PutKeyAsync(fixture.Client, RejectedKey);

        await AssertProblemAsync(response, HttpStatusCode.UnprocessableEntity, "groq_key_rejected");
        Assert.Equal(new GroqKeyResponse(true, false, null, null), await GetKeyAsync(fixture.Client));
    }

    [Theory]
    [InlineData("")]
    [InlineData("gsk_short")]
    [InlineData("gsk_ValidLookingKey0123456789\r\nX-Injected: 1")]
    [InlineData("gsk_Valid Looking Key 0123456789abcdef")]
    [InlineData("gsk_ValidLookingKey0123456789abcdefщ")]
    public async Task MalformedKey_IsRefusedBeforeGroqAndNotEchoed(string key)
    {
        await using GroqFixture fixture = new();

        using HttpResponseMessage response = await PutKeyAsync(fixture.Client, key);

        await AssertProblemAsync(response, HttpStatusCode.BadRequest, "validation_failed");
        Assert.Empty(fixture.Transport.Requests);
        if (key.Length > 0)
        {
            Assert.DoesNotContain(key, await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task KeyCheckWithoutAnAnswerAboutTheKey_ReportsUnavailableAndStoresNothing()
    {
        await using GroqFixture fixture = new(models: _ => new HttpResponseMessage(HttpStatusCode.Forbidden));

        using HttpResponseMessage response = await PutKeyAsync(fixture.Client, ValidKey);

        await AssertProblemAsync(response, HttpStatusCode.BadGateway, "ai_unavailable");
        Assert.False((await GetKeyAsync(fixture.Client)).HasKey);
    }

    [Fact]
    public async Task OwnKeyRevokedLater_IsReportedAndNotReplacedByTheSharedKey()
    {
        await using GroqFixture fixture = new();
        await SaveKeyAsync(fixture.Client, RevokedKey);

        using HttpResponseMessage response = await CreateSessionAsync(fixture.Client, "Гречка 200 г.");

        await AssertProblemAsync(response, HttpStatusCode.Conflict, "ai_key_rejected");
        Assert.Contains("Groq не принял ваш ключ", (await ReadProblemAsync(response)).GetProperty("detail").GetString(),
            StringComparison.Ordinal);
        Assert.DoesNotContain(fixture.Transport.Requests, request => request.Key == SharedKey);
        // a rejected key is not repeated either
        Assert.Single(fixture.Transport.Requests, request => request.Path.EndsWith("/chat/completions", StringComparison.Ordinal));
        Assert.Equal(0, await UsedAsync(fixture.Client, "Text"));
    }

    [Fact]
    public async Task UnreadableKey_IsReportedAndNotReplacedByTheSharedKey()
    {
        await using GroqFixture fixture = new();
        // what is left when the data protection keys are lost: ciphertext nobody can decrypt
        await using (AsyncServiceScope scope = fixture.Factory.CreateOwnerScope())
        {
            await scope.ServiceProvider.GetRequiredService<UserAiKeyStore>().SetAsync("CfDJ8-not-decryptable", "abcd");
        }

        using HttpResponseMessage response = await CreateSessionAsync(fixture.Client, "Гречка 200 г.");

        await AssertProblemAsync(response, HttpStatusCode.Conflict, "ai_key_unreadable");
        Assert.Empty(fixture.Transport.Requests);
        // the user can still see and remove it
        Assert.Equal("abcd", (await GetKeyAsync(fixture.Client)).Last4);
        using HttpResponseMessage deleted = await fixture.Client.DeleteAsync("/api/account/groq-key");
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
    }

    [Fact]
    public async Task DeletedKey_ReturnsTheUserToTheSharedKeyAndItsLimits()
    {
        await using GroqFixture fixture = new();
        await SaveKeyAsync(fixture.Client, ValidKey);

        using HttpResponseMessage deleted = await fixture.Client.DeleteAsync("/api/account/groq-key");
        using HttpResponseMessage again = await fixture.Client.DeleteAsync("/api/account/groq-key");
        using HttpResponseMessage created = await CreateSessionAsync(fixture.Client, "Гречка 200 г.");

        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, again.StatusCode);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.All(fixture.Transport.Requests.Skip(1), request => Assert.Equal(SharedKey, request.Key));
        Assert.False((await GetUsageAsync(fixture.Client)).UsesPersonalKey);
        Assert.Equal(1, await UsedAsync(fixture.Client, "Text"));
    }

    [Fact]
    public async Task KeysAndCounters_BelongToTheirUser()
    {
        await using GroqFixture fixture = new();
        await fixture.Factory.AddUserAsync("second@nutriflow.test");
        using HttpClient second = await fixture.Factory.CreateSignedInClientAsync("second@nutriflow.test");
        await SaveKeyAsync(fixture.Client, ValidKey);
        int checks = fixture.Transport.Requests.Count;

        Assert.Equal(new GroqKeyResponse(true, false, null, null), await GetKeyAsync(second));
        using HttpResponseMessage created = await CreateSessionAsync(second, "Гречка 200 г.");

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.All(fixture.Transport.Requests.Skip(checks), request => Assert.Equal(SharedKey, request.Key));
        Assert.Equal(1, await UsedAsync(second, "Text"));
        Assert.False((await GetUsageAsync(second)).UsesPersonalKey);
        Assert.Equal(0, await UsedAsync(fixture.Client, "Text"));
        Assert.True((await GetUsageAsync(fixture.Client)).UsesPersonalKey);
    }

    [Fact]
    public async Task StoredKey_CannotBeReadFromADumpWithoutTheDataProtectionKeys()
    {
        await using GroqFixture fixture = new();
        await SaveKeyAsync(fixture.Client, ValidKey);
        Guid second = await fixture.Factory.AddUserAsync("second@nutriflow.test");

        string encrypted;
        await using (AsyncServiceScope scope = fixture.Factory.CreateOwnerScope())
        {
            NutriFlowDbContext dbContext = scope.ServiceProvider.GetRequiredService<NutriFlowDbContext>();
            // everything the database holds about the key, as a dump would show it
            string row = string.Join('|', await dbContext.Database
                .SqlQuery<string>($"""SELECT "UserId"::text || '|' || "EncryptedKey" || '|' || "Last4" AS "Value" FROM "UserAiKeys" """)
                .ToListAsync());
            Assert.DoesNotContain(ValidKey, row, StringComparison.Ordinal);
            Assert.DoesNotContain(ValidKey[4..^4], row, StringComparison.Ordinal);
            Assert.DoesNotContain(Convert.ToBase64String(Encoding.UTF8.GetBytes(ValidKey))[..20], row, StringComparison.Ordinal);
            encrypted = (await scope.ServiceProvider.GetRequiredService<UserAiKeyStore>().FindAsync() ?? throw new InvalidDataException()).EncryptedKey;
        }

        // the same application name and purpose, but without the server's key folder
        string otherKeys = Path.Combine(Path.GetTempPath(), $"nutriflow-dp-{Guid.NewGuid():N}");
        try
        {
            IDataProtector stranger = DataProtectionProvider
                .Create(new DirectoryInfo(otherKeys), builder => builder.SetApplicationName("NutriFlow"))
                .CreateProtector("NutriFlow.UserAiKey.v1", TestUsers.OwnerId.ToString("D"));
            Assert.Throws<CryptographicException>(() => stranger.Unprotect(encrypted));
        }
        finally
        {
            if (Directory.Exists(otherKeys))
            {
                Directory.Delete(otherKeys, recursive: true);
            }
        }

        // with the server's keys the text decrypts for its owner only: a row copied to another user stays closed
        UserAiKeyProtector protector = fixture.Factory.Services.GetRequiredService<UserAiKeyProtector>();
        Assert.Null(protector.TryUnprotect(second, encrypted));
        Assert.Equal(ValidKey, protector.TryUnprotect(TestUsers.OwnerId, encrypted));
    }

    [Fact]
    public async Task Keys_NeverAppearInLogsOrResponses()
    {
        CapturingLogs logs = new();
        await using GroqFixture fixture = new(logs: logs);
        List<string> responses = [];

        async Task KeepAsync(HttpResponseMessage response)
        {
            responses.Add(response.Headers.ToString() + response.Content.Headers + await response.Content.ReadAsStringAsync());
            response.Dispose();
        }

        await KeepAsync(await PutKeyAsync(fixture.Client, RejectedKey));
        await KeepAsync(await PutKeyAsync(fixture.Client, RejectedKey + "\r\nX-Injected: 1"));
        await KeepAsync(await PutKeyAsync(fixture.Client, ValidKey));
        await KeepAsync(await fixture.Client.GetAsync("/api/account/groq-key"));
        await KeepAsync(await fixture.Client.GetAsync("/api/account/ai-usage"));
        await KeepAsync(await CreateSessionAsync(fixture.Client, "Гречка 200 г."));
        await KeepAsync(await PutKeyAsync(fixture.Client, RevokedKey));
        await KeepAsync(await CreateSessionAsync(fixture.Client, "Гречка 200 г."));

        string logged = logs.Text;
        // the capture works: the provider calls were logged, down to the trace level
        Assert.Contains("api.groq.test", logged, StringComparison.Ordinal);
        Assert.Contains("Trace", logged, StringComparison.Ordinal);
        foreach (string key in new[] { ValidKey, RevokedKey, RejectedKey, SharedKey })
        {
            Assert.DoesNotContain(key, logged, StringComparison.Ordinal);
            Assert.All(responses, response => Assert.DoesNotContain(key, response, StringComparison.Ordinal));
        }
    }

    // while one request waits out a 429, its slot is free: with one slot the other request still goes through
    [Fact]
    public async Task WaitingOutARateLimit_DoesNotHoldTheSharedSlot()
    {
        TaskCompletionSource waiting = new(TaskCreationOptions.RunContinuationsAsynchronously);
        TaskCompletionSource release = new(TaskCreationOptions.RunContinuationsAsynchronously);
        int transcriptions = 0;
        await using GroqFixture fixture = new(
            sharedConcurrency: 1,
            transcription: () => Interlocked.Increment(ref transcriptions) == 1
                ? RateLimited(TimeSpan.FromSeconds(1))
                : Transcribed(),
            delay: async (_, cancellationToken) =>
            {
                waiting.TrySetResult();
                await release.Task.WaitAsync(cancellationToken);
            });

        Task<HttpResponseMessage> first = TranscribeAsync(fixture.Client);
        await waiting.Task.WaitAsync(TimeSpan.FromSeconds(10));
        using HttpResponseMessage second = await TranscribeAsync(fixture.Client).WaitAsync(TimeSpan.FromSeconds(10));

        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.False(first.IsCompleted);
        release.SetResult();
        using HttpResponseMessage firstResponse = await first.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
        Assert.Equal(2, await UsedAsync(fixture.Client, "Voice"));
    }

    [Fact]
    public async Task BusySharedSlots_AnswerWithRetryAfterAndGiveTheAttemptBack()
    {
        TaskCompletionSource entered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        TaskCompletionSource release = new(TaskCreationOptions.RunContinuationsAsynchronously);
        await using GroqFixture fixture = new(
            sharedConcurrency: 1,
            sharedQueueSeconds: 1,
            transcriptionAsync: async () =>
            {
                entered.TrySetResult();
                await release.Task;
                return Transcribed();
            });

        Task<HttpResponseMessage> first = TranscribeAsync(fixture.Client);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        using HttpResponseMessage busy = await TranscribeAsync(fixture.Client).WaitAsync(TimeSpan.FromSeconds(10));
        release.SetResult();
        using HttpResponseMessage firstResponse = await first.WaitAsync(TimeSpan.FromSeconds(10));

        await AssertProblemAsync(busy, HttpStatusCode.ServiceUnavailable, "ai_rate_limited");
        Assert.Equal("10", Assert.Single(busy.Headers.GetValues("Retry-After")));
        Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
        Assert.Equal(1, await UsedAsync(fixture.Client, "Voice"));
    }

    [Fact]
    public async Task GroqFailure_GivesTheAttemptBack()
    {
        await using GroqFixture fixture = new(
            chat: _ => new HttpResponseMessage(HttpStatusCode.InternalServerError));

        using HttpResponseMessage response = await CreateSessionAsync(fixture.Client, "Гречка 200 г.");

        await AssertProblemAsync(response, HttpStatusCode.BadGateway, "ai_unavailable");
        Assert.Equal(0, await UsedAsync(fixture.Client, "Text"));
    }

    private static Task<HttpResponseMessage> CreateSessionAsync(HttpClient client, string text) =>
        client.PostAsJsonAsync("/api/meal-sessions", new CreateMealSessionRequest([text], MealDate));

    private static async Task<HttpResponseMessage> TranscribeAsync(HttpClient client)
    {
        using MultipartFormDataContent form = AudioForm();
        return await client.PostAsync("/api/audio/transcribe", form);
    }

    private static Task<HttpResponseMessage> PutKeyAsync(HttpClient client, string key) =>
        client.PutAsJsonAsync("/api/account/groq-key", new SetGroqKeyRequest(key));

    private static async Task<GroqKeyResponse> SaveKeyAsync(HttpClient client, string key)
    {
        using HttpResponseMessage response = await PutKeyAsync(client, key);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<GroqKeyResponse>(JsonOptions) ?? throw new InvalidDataException();
    }

    private static async Task<GroqKeyResponse> GetKeyAsync(HttpClient client) =>
        await client.GetFromJsonAsync<GroqKeyResponse>("/api/account/groq-key", JsonOptions)
        ?? throw new InvalidDataException();

    private static HttpResponseMessage RateLimited(TimeSpan wait)
    {
        HttpResponseMessage response = new(HttpStatusCode.TooManyRequests)
        {
            Content = JsonContent.Create(new { error = new { message = "Rate limit reached. Please try again in 1s." } })
        };
        response.Headers.RetryAfter = new RetryConditionHeaderValue(wait);
        return response;
    }

    private static HttpResponseMessage Transcribed() =>
        new(HttpStatusCode.OK) { Content = JsonContent.Create(new { text = "гречка 150 г" }) };

    private static HttpResponseMessage Completion(string content) =>
        new(HttpStatusCode.OK)
        {
            Content = JsonContent.Create(new { choices = new[] { new { message = new { content }, finish_reason = "stop" } } })
        };

    private sealed record RecordedRequest(string Method, string Path, string? Key);

    private sealed class GroqTransport
    {
        public ConcurrentQueue<RecordedRequest> Log { get; } = new();

        public List<RecordedRequest> Requests => Log.ToList();

        public Func<HttpRequestMessage, Task<HttpResponseMessage>> Respond { get; set; } = null!;
    }

    private sealed class GroqFixture : IAsyncDisposable
    {
        private readonly TestApiFactory _source;

        public GroqFixture(
            int textPerDay = 30,
            int sharedConcurrency = 4,
            int sharedQueueSeconds = 20,
            Func<HttpRequestMessage, HttpResponseMessage>? models = null,
            Func<HttpRequestMessage, HttpResponseMessage>? chat = null,
            Func<HttpResponseMessage>? transcription = null,
            Func<Task<HttpResponseMessage>>? transcriptionAsync = null,
            GroqRetryDelay? delay = null,
            CapturingLogs? logs = null)
        {
            _source = new TestApiFactory(
                aiProvider: "Groq",
                seedDemoData: false,
                settings: new Dictionary<string, string?>
                {
                    ["Ai:Quota:TextPerDay"] = textPerDay.ToString(CultureInfo.InvariantCulture),
                    ["Ai:Quota:SharedConcurrency"] = sharedConcurrency.ToString(CultureInfo.InvariantCulture),
                    ["Ai:Quota:SharedQueueSeconds"] = sharedQueueSeconds.ToString(CultureInfo.InvariantCulture),
                    ["Ai:Quota:RequestsPerMinute"] = "1000"
                });
            Transport.Respond = async request =>
            {
                string path = request.RequestUri!.AbsolutePath;
                if (path.EndsWith("/models", StringComparison.Ordinal))
                {
                    return models?.Invoke(request) ?? new HttpResponseMessage(
                        request.Headers.Authorization?.Parameter is ValidKey or RevokedKey
                            ? HttpStatusCode.OK
                            : HttpStatusCode.Unauthorized);
                }

                if (path.EndsWith("/audio/transcriptions", StringComparison.Ordinal))
                {
                    return transcriptionAsync is not null
                        ? await transcriptionAsync()
                        : transcription?.Invoke() ?? Transcribed();
                }

                if (request.Headers.Authorization?.Parameter == RevokedKey)
                {
                    return new HttpResponseMessage(HttpStatusCode.Unauthorized);
                }

                if (chat is not null)
                {
                    return chat(request);
                }

                string body = await request.Content!.ReadAsStringAsync();
                return Completion(body.Contains("nutriflow_nutrition_estimate", StringComparison.Ordinal) ? Estimate : Draft);
            };
            Factory = _source.WithWebHostBuilder(builder =>
            {
                builder.ConfigureServices(services =>
                {
                    services.AddSingleton<IHttpMessageHandlerBuilderFilter>(new TransportFilter(Transport));
                    services.AddSingleton(delay ?? ((_, _) => Task.CompletedTask));
                });
                if (logs is not null)
                {
                    builder.ConfigureLogging(logging =>
                    {
                        logging.SetMinimumLevel(LogLevel.Trace);
                        logging.AddProvider(logs);
                    });
                }
            });
            // a fixture constructor cannot await; the in-memory server does not need the caller's context
            Client = Factory.CreateSignedInClientAsync().GetAwaiter().GetResult();
        }

        public GroqTransport Transport { get; } = new();

        public WebApplicationFactory<Program> Factory { get; }

        public HttpClient Client { get; }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
            await _source.DisposeAsync();
        }
    }

    private sealed class TransportFilter(GroqTransport transport) : IHttpMessageHandlerBuilderFilter
    {
        public Action<HttpMessageHandlerBuilder> Configure(Action<HttpMessageHandlerBuilder> next) => builder =>
        {
            next(builder);
            builder.PrimaryHandler = new RecordingHandler(transport);
        };
    }

    private sealed class RecordingHandler(GroqTransport transport) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            transport.Log.Enqueue(new RecordedRequest(
                request.Method.Method, request.RequestUri!.AbsolutePath, request.Headers.Authorization?.Parameter));
            return transport.Respond(request);
        }
    }

    // every level, with the message, its values and the exception
    private sealed class CapturingLogs : ILoggerProvider
    {
        private readonly ConcurrentQueue<string> _entries = new();

        public string Text => string.Join('\n', _entries);

        public ILogger CreateLogger(string categoryName) => new Logger(categoryName, _entries);

        public void Dispose()
        {
        }

        private sealed class Logger(string category, ConcurrentQueue<string> entries) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull
            {
                entries.Enqueue($"scope {category}: {state}");
                return null;
            }

            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
                Func<TState, Exception?, string> formatter)
            {
                StringBuilder entry = new($"{logLevel} {category}: {formatter(state, exception)}");
                if (state is IEnumerable<KeyValuePair<string, object?>> values)
                {
                    foreach ((string name, object? value) in values)
                    {
                        entry.Append($" {name}={value}");
                    }
                }

                entry.Append(' ').Append(exception);
                entries.Enqueue(entry.ToString());
            }
        }
    }
}
