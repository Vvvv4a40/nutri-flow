using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using NutriFlow.Api.Contracts;

namespace NutriFlow.Api.Tests;

internal static class AiTestKit
{
    public static readonly string[] DemoMessages =
    [
        "Добавил 200 г демо-продукта A.",
        "Потом добавил 100 г демо-продукта B.",
        "Готовое блюдо весит 250 г.",
        "Съел 125 г, потом ещё две порции по 62,5 г."
    ];

    public static readonly DateOnly MealDate = new(2026, 11, 15);

    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static Task<HttpResponseMessage> CreateSessionAsync(HttpClient client, string? idempotencyKey = null)
    {
        HttpRequestMessage request = new(HttpMethod.Post, "/api/meal-sessions")
        {
            Content = JsonContent.Create(new CreateMealSessionRequest(DemoMessages, MealDate))
        };
        if (idempotencyKey is not null)
        {
            request.Headers.Add("Idempotency-Key", idempotencyKey);
        }

        return client.SendAsync(request);
    }

    public static async Task<AiUsageResponse> GetUsageAsync(HttpClient client) =>
        await client.GetFromJsonAsync<AiUsageResponse>("/api/account/ai-usage", JsonOptions)
        ?? throw new InvalidDataException();

    public static async Task<int> UsedAsync(HttpClient client, string kind) =>
        Assert.Single((await GetUsageAsync(client)).Items, item => item.Kind == kind).Used;

    public static async Task<JsonElement> ReadProblemAsync(HttpResponseMessage response)
    {
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using JsonDocument document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return document.RootElement.Clone();
    }

    public static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        string body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == status, $"Expected {status}, got {response.StatusCode}: {body}");
        Assert.Equal(code, (await ReadProblemAsync(response)).GetProperty("code").GetString());
    }

    public static MultipartFormDataContent AudioForm()
    {
        MultipartFormDataContent form = new();
        ByteArrayContent file = new(
        [
            0x52, 0x49, 0x46, 0x46, 0x26, 0x00, 0x00, 0x00,
            0x57, 0x41, 0x56, 0x45, 0x66, 0x6D, 0x74, 0x20,
            0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
            0x80, 0x3E, 0x00, 0x00, 0x00, 0x7D, 0x00, 0x00,
            0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61,
            0x02, 0x00, 0x00, 0x00, 0x00, 0x00
        ]);
        file.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");
        form.Add(file, "audio", "capture.wav");
        return form;
    }
}

// the limits count days in their own zone; a test moves the clock instead of waiting for midnight
internal sealed class TestClock(DateTimeOffset now) : TimeProvider
{
    public DateTimeOffset Now { get; set; } = now;

    public override DateTimeOffset GetUtcNow() => Now;
}
