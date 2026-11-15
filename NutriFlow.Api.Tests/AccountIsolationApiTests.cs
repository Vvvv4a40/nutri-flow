using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using NutriFlow.Api.Contracts;
using NutriFlow.Infrastructure.LabelPhotos;
using NutriFlow.Testing;

namespace NutriFlow.Api.Tests;

// two accounts in one database: everything the first one owns must be invisible and untouchable for the second,
// by every endpoint that takes an id, and gone after the first one deletes the account
public sealed class AccountIsolationApiTests
{
    private const string OtherEmail = "other@example.test";
    private static readonly DateOnly MealDate = new(2026, 10, 5);
    private static readonly string[] DemoMessages =
    [
        "Добавил 200 г демо-продукта A.",
        "Потом добавил 100 г демо-продукта B.",
        "Готовое блюдо весит 250 г.",
        "Съел 125 г, потом ещё две порции по 62,5 г."
    ];

    [Fact]
    public async Task SecondAccount_CannotSeeOrChangeAnythingOfTheFirst()
    {
        await using TestApiFactory factory = new();
        using HttpClient owner = await factory.CreateSignedInClientAsync();
        OwnerData data = await CreateOwnerDataAsync(factory, owner);
        await factory.AddUserAsync(OtherEmail);
        using HttpClient other = await factory.CreateSignedInClientAsync(OtherEmail);

        // reading by id
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/meal-sessions/{data.ConfirmedSessionId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/meal-sessions/{data.OpenSession.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/meal-entries/{data.EntryId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/saved-dishes/{data.SavedDishId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/label-photos/{data.PhotoFileName}")).StatusCode);

        // lists and searches
        DailyProgressResponse day = (await other.GetFromJsonAsync<DailyProgressResponse>($"/api/daily-progress/{MealDate:yyyy-MM-dd}"))!;
        Assert.Empty(day.Entries);
        Assert.Null(day.Goal);
        Assert.Empty((await other.GetFromJsonAsync<SavedDishResponse[]>("/api/saved-dishes"))!);
        ProductResponse[] found = (await other.GetFromJsonAsync<ProductResponse[]>("/api/products?q=Личный"))!;
        Assert.DoesNotContain(found, product => product.Id == data.ProductId);
        Assert.Equal(new AccountSettingsResponse(null, null), await other.GetFromJsonAsync<AccountSettingsResponse>("/api/account/settings"));

        // changing by id
        string token = data.OpenSession.PreviewToken;
        string tag = $"\"{token}\"";
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync(
            $"/api/meal-sessions/{data.OpenSession.Id}/messages", new { message = "Ещё 10 г." })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync(
            $"/api/meal-sessions/{data.OpenSession.Id}/confirm", new ConfirmMealSessionRequest(token))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendWithTokenAsync(other, HttpMethod.Put,
            $"/api/meal-sessions/{data.OpenSession.Id}/dishes/0/weight", tag, new { weightInGrams = 10m })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendWithTokenAsync(other, HttpMethod.Delete,
            $"/api/meal-sessions/{data.OpenSession.Id}/dishes/0", tag)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsync(
            $"/api/meal-sessions/{data.OpenSession.Id}/estimate-missing", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendWithTokenAsync(other, HttpMethod.Put,
            $"/api/meal-entries/{data.EntryId}", "\"0\"", new { weightInGrams = 1m, weightQuality = "Exact" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendWithTokenAsync(other, HttpMethod.Delete,
            $"/api/meal-entries/{data.EntryId}", "\"0\"")).StatusCode);
        Assert.NotEqual(HttpStatusCode.Created, (await other.PostAsJsonAsync("/api/meal-sessions/manual-meal",
            new { productId = data.ProductId, weightInGrams = 100m, mealDate = MealDate })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync("/api/meal-sessions/saved-dish-meal",
            new { savedDishId = data.SavedDishId, weightInGrams = 100m, mealDate = MealDate })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PutAsJsonAsync(
            "/api/account/settings/pending-meal-session", new { mealSessionId = data.OpenSession.Id })).StatusCode);

        // and the first account still has all of it
        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync($"/api/meal-entries/{data.EntryId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync($"/api/saved-dishes/{data.SavedDishId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync($"/api/label-photos/{data.PhotoFileName}")).StatusCode);
        MealSessionResponse open = (await owner.GetFromJsonAsync<MealSessionResponse>($"/api/meal-sessions/{data.OpenSession.Id}"))!;
        Assert.Equal(data.OpenSession.PreviewToken, open.PreviewToken);
        Assert.Equal(data.OpenSession.Id, (await owner.GetFromJsonAsync<AccountSettingsResponse>("/api/account/settings"))!.PendingMealSessionId);
    }

    [Fact]
    public async Task DeleteAccount_RemovesEveryRowAndPhotoOfThatAccountOnly()
    {
        await using TestApiFactory factory = new();
        using HttpClient owner = await factory.CreateSignedInClientAsync();
        using HttpClient ownerPhone = await factory.CreateSignedInClientAsync();
        OwnerData data = await CreateOwnerDataAsync(factory, owner);
        Guid otherId = await factory.AddUserAsync(OtherEmail);
        using HttpClient other = await factory.CreateSignedInClientAsync(OtherEmail);
        OwnerData otherData = await CreateOwnerDataAsync(factory, other, otherId);
        string photoPath = await GetPhotoPathAsync(factory, data.PhotoFileName, TestUsers.OwnerId);
        int sharedProducts = await CountAsync(factory, """SELECT COUNT(*)::int AS "Value" FROM "Products" WHERE "UserId" IS NULL""");

        await AccountApiTests.AssertProblemAsync(
            await DeleteAccountAsync(owner, "not the password"),
            HttpStatusCode.BadRequest,
            "password_incorrect");
        using HttpResponseMessage deleted = await DeleteAccountAsync(owner, TestUsers.Password);

        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        foreach (string table in new[] { "MealSessions", "DailyGoals", "SavedDishes", "Products", "ProductAliases", "LabelPhotos", "UserSettings" })
        {
            Assert.Equal(0, await CountAsync(factory,
                $"""SELECT COUNT(*)::int AS "Value" FROM "{table}" WHERE "UserId" = '{TestUsers.OwnerId}'"""));
        }

        Assert.Equal(0, await CountAsync(factory, $"""SELECT COUNT(*)::int AS "Value" FROM "Users" WHERE "Id" = '{TestUsers.OwnerId}'"""));
        Assert.False(File.Exists(photoPath));
        Assert.Equal(sharedProducts, await CountAsync(factory, """SELECT COUNT(*)::int AS "Value" FROM "Products" WHERE "UserId" IS NULL"""));

        // the other device of the deleted account is out at its next request, and the password no longer works
        Assert.Equal(HttpStatusCode.Unauthorized, (await ownerPhone.GetAsync("/api/auth/me")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await owner.GetAsync("/api/auth/me")).StatusCode);
        await AccountApiTests.AssertProblemAsync(
            await AccountApiTests.LoginAsync(factory.CreateAnonymousClient(), TestUsers.OwnerEmail, TestUsers.Password),
            HttpStatusCode.Unauthorized,
            "invalid_credentials");
        // registering again needs a code like for anyone else
        await AccountApiTests.AssertProblemAsync(
            await AccountApiTests.RegisterAsync(factory.CreateAnonymousClient(), TestUsers.OwnerEmail, TestUsers.Password, null),
            HttpStatusCode.BadRequest,
            "invite_invalid");

        Assert.Equal(HttpStatusCode.OK, (await other.GetAsync($"/api/meal-entries/{otherData.EntryId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await other.GetAsync($"/api/saved-dishes/{otherData.SavedDishId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await other.GetAsync($"/api/label-photos/{otherData.PhotoFileName}")).StatusCode);
    }

    [Fact]
    public async Task DeleteAccount_WrongPasswordsCountTowardTheLockout()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient owner = await factory.CreateSignedInClientAsync();

        for (int attempt = 0; attempt < 4; attempt++)
        {
            await AccountApiTests.AssertProblemAsync(
                await DeleteAccountAsync(owner, "not the password"), HttpStatusCode.BadRequest, "password_incorrect");
        }

        await AccountApiTests.AssertProblemAsync(
            await DeleteAccountAsync(owner, "not the password"), HttpStatusCode.Forbidden, "account_locked");
        await AccountApiTests.AssertProblemAsync(
            await DeleteAccountAsync(owner, TestUsers.Password), HttpStatusCode.Forbidden, "account_locked");
        Assert.Equal(1, await CountAsync(factory, $"""SELECT COUNT(*)::int AS "Value" FROM "Users" WHERE "Id" = '{TestUsers.OwnerId}'"""));
    }

    private static async Task<OwnerData> CreateOwnerDataAsync(TestApiFactory factory, HttpClient client, Guid? userId = null)
    {
        // what a user adds is shared; the private part of the catalog is a personal version: the same barcode with
        // other numbers than the shared record has
        string barcode = userId is null ? "46012345" : "46054321";
        using HttpResponseMessage shared = await client.PostAsJsonAsync("/api/products",
            new CreateManualProductRequest($"Общий продукт {Guid.NewGuid():N}", 120m, 10m, 5m, 8m, false, barcode));
        Assert.Equal(HttpStatusCode.OK, shared.StatusCode);
        using HttpResponseMessage product = await client.PostAsJsonAsync("/api/products",
            new CreateManualProductRequest($"Личный продукт {Guid.NewGuid():N}", 180m, 10m, 5m, 8m, false, barcode));
        Assert.Equal(HttpStatusCode.OK, product.StatusCode);
        ProductResponse personal = (await product.Content.ReadFromJsonAsync<ProductResponse>())!;
        Assert.True(personal.IsPersonalVersion);
        int productId = personal.Id!.Value;

        (await client.PutAsJsonAsync($"/api/daily-goals/{MealDate:yyyy-MM-dd}",
            new { calories = 2000m, proteinGrams = 100m, fatGrams = 70m, carbohydratesGrams = 250m })).EnsureSuccessStatusCode();

        MealSessionResponse diary = await CreateSessionAsync(client, "Diary");
        ConfirmMealSessionResponse confirmed = await ConfirmAsync(client, diary);
        MealSessionResponse dish = await CreateSessionAsync(client, "CreateDish", DemoMessages[..3]);
        ConfirmMealSessionResponse savedDish = await ConfirmAsync(client, dish);
        MealSessionResponse open = await CreateSessionAsync(client, "Diary");
        (await client.PutAsJsonAsync("/api/account/settings/pending-meal-session", new { mealSessionId = open.Id })).EnsureSuccessStatusCode();
        (await client.PutAsJsonAsync("/api/account/settings/theme", new { theme = "dark" })).EnsureSuccessStatusCode();

        string reference;
        await using (AsyncServiceScope scope = factory.CreateOwnerScope(userId))
        {
            LabelPhotoStore photos = scope.ServiceProvider.GetRequiredService<LabelPhotoStore>();
            reference = await photos.SaveAsync(LabelPhotoValidator.Validate(Png, "image/png"));
        }

        return new OwnerData(
            productId,
            confirmed.Session.Id,
            confirmed.Entries[0].Id,
            savedDish.SavedDish!.Id,
            open,
            reference["label-photo:".Length..]);
    }

    private static async Task<MealSessionResponse> CreateSessionAsync(HttpClient client, string purpose, string[]? messages = null)
    {
        using HttpResponseMessage response = await client.PostAsJsonAsync("/api/meal-sessions",
            new { messages = messages ?? DemoMessages, mealDate = MealDate, purpose });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<MealSessionResponse>())!;
    }

    private static async Task<ConfirmMealSessionResponse> ConfirmAsync(HttpClient client, MealSessionResponse session)
    {
        using HttpResponseMessage response = await client.PostAsJsonAsync(
            $"/api/meal-sessions/{session.Id}/confirm", new ConfirmMealSessionRequest(session.PreviewToken));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<ConfirmMealSessionResponse>())!;
    }

    private static async Task<HttpResponseMessage> SendWithTokenAsync(
        HttpClient client, HttpMethod method, string path, string ifMatch, object? body = null)
    {
        using HttpRequestMessage request = new(method, path);
        request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        return await client.SendAsync(request);
    }

    private static async Task<HttpResponseMessage> DeleteAccountAsync(HttpClient client, string password)
    {
        using HttpRequestMessage request = new(HttpMethod.Delete, "/api/account")
        {
            Content = JsonContent.Create(new { password })
        };
        return await client.SendAsync(request);
    }

    private static async Task<string> GetPhotoPathAsync(TestApiFactory factory, string fileName, Guid userId)
    {
        await using AsyncServiceScope scope = factory.CreateOwnerScope(userId);
        LabelPhotoStore photos = scope.ServiceProvider.GetRequiredService<LabelPhotoStore>();
        return (await photos.FindAsync($"label-photo:{fileName}"))!.FilePath;
    }

    private static Task<int> CountAsync(TestApiFactory factory, string sql) => AccountApiTests.CountAsync(factory, sql);

    // the smallest valid PNG: one transparent pixel
    private static readonly byte[] Png = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");

    private sealed record OwnerData(
        int ProductId,
        Guid ConfirmedSessionId,
        int EntryId,
        Guid SavedDishId,
        MealSessionResponse OpenSession,
        string PhotoFileName);
}
