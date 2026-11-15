using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using NutriFlow.Api.Contracts;
using NutriFlow.Domain;
using NutriFlow.Testing;

namespace NutriFlow.Api.Tests;

public sealed class SharedCatalogApiTests
{
    private const string AdminEmail = "admin@nutriflow.test";
    private static readonly DateOnly MealDate = new(2026, 11, 15);

    [Fact]
    public async Task SecondUser_FindsTheProduct_MergesACloseOne_AndGetsAPersonalVersionForOtherNumbers()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient a = await factory.CreateSignedInClientAsync();
        string emailB = "b@nutriflow.test";
        await factory.AddUserAsync(emailB);
        using HttpClient b = await factory.CreateSignedInClientAsync(emailB);

        ProductResponse added = await AddAsync(a, "Творог 5%", 121m, barcode: "46012340");
        Assert.Equal("Exact", added.DataQuality);
        Assert.False(added.AddedByOtherUser);

        ProductResponse found = Assert.Single((await b.GetFromJsonAsync<ProductResponse[]>("/api/products?q=творог"))!);
        Assert.Equal((added.Id, "Unknown", true), (found.Id, found.DataQuality, found.AddedByOtherUser));

        ProductResponse merged = await AddAsync(b, "творог 5 процентов", 123m);
        Assert.Equal(added.Id, merged.Id);
        Assert.Equal(121m, merged.Calories);

        ProductResponse personal = await AddAsync(b, "Творог", 160m, barcode: "46012340");
        Assert.True(personal.IsPersonalVersion);
        Assert.NotEqual(added.Id, personal.Id);
        Assert.Equal(121m, (await a.GetFromJsonAsync<ProductResponse>("/api/products/barcode/46012340"))!.Calories);
        Assert.Equal(160m, (await b.GetFromJsonAsync<ProductResponse>("/api/products/barcode/46012340"))!.Calories);

        MyProductsResponse mine = (await b.GetFromJsonAsync<MyProductsResponse>("/api/products/mine"))!;
        // the personal version takes the place of the shared record of its barcode, also in "my products"
        Assert.Equal([personal.Id], mine.Added.Select(product => product.Id));
        Assert.Empty(mine.Recent);
    }

    [Fact]
    public async Task Search_NeedsAQuery()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = await factory.CreateSignedInClientAsync();

        using HttpResponseMessage response = await client.GetAsync("/api/products");

        await ApiTestAssertions.AssertStatusAsync(factory, response, HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task ThreeReports_HideTheProduct_AndTheAdministratorRestoresIt()
    {
        await using TestApiFactory factory = new(seedDemoData: false,
            settings: new Dictionary<string, string?> { ["Admin:Emails:0"] = AdminEmail });
        using HttpClient author = await factory.CreateSignedInClientAsync();
        ProductResponse product = await AddAsync(author, "Творог 5%", 121m);
        HttpClient[] reporters = new HttpClient[3];
        for (int index = 0; index < reporters.Length; index++)
        {
            string email = $"reporter{index}@nutriflow.test";
            await factory.AddUserAsync(email);
            reporters[index] = await factory.CreateSignedInClientAsync(email);
        }

        string[] reasons = ["WrongNutrition", "WrongNutrition", "Duplicate"];
        for (int index = 0; index < reporters.Length; index++)
        {
            using HttpResponseMessage report = await reporters[index].PostAsJsonAsync(
                $"/api/products/{product.Id}/reports", new ProductReportRequest(reasons[index]));
            await ApiTestAssertions.AssertStatusAsync(factory, report, HttpStatusCode.NoContent);
        }

        using HttpResponseMessage repeated = await reporters[0].PostAsJsonAsync(
            $"/api/products/{product.Id}/reports", new ProductReportRequest("NotFood"));
        await ApiTestAssertions.AssertStatusAsync(factory, repeated, HttpStatusCode.NoContent);
        using HttpResponseMessage invalid = await reporters[0].PostAsJsonAsync(
            $"/api/products/{product.Id}/reports", new ProductReportRequest("1"));
        await ApiTestAssertions.AssertStatusAsync(factory, invalid, HttpStatusCode.BadRequest);

        Assert.Empty((await reporters[0].GetFromJsonAsync<ProductResponse[]>("/api/products?q=творог"))!);
        Assert.True(Assert.Single((await author.GetFromJsonAsync<ProductResponse[]>("/api/products?q=творог"))!).IsHidden);

        await factory.AddUserAsync(AdminEmail);
        using HttpClient admin = await factory.CreateSignedInClientAsync(AdminEmail);
        AdminCatalogReviewResponse review = (await admin.GetFromJsonAsync<AdminCatalogReviewResponse>("/api/admin/catalog/review"))!;
        AdminProductResponse reported = Assert.Single(review.Reported);
        Assert.Equal((product.Id, "Hidden", 2, 1), (reported.Id, reported.Status, reported.WrongNutritionReports, reported.DuplicateReports));

        using HttpResponseMessage restored = await admin.PutAsJsonAsync(
            $"/api/admin/products/{product.Id}/status", new SetProductStatusRequest("Active"));
        await ApiTestAssertions.AssertStatusAsync(factory, restored, HttpStatusCode.NoContent);
        Assert.Single((await reporters[0].GetFromJsonAsync<ProductResponse[]>("/api/products?q=творог"))!);
        Assert.Empty((await admin.GetFromJsonAsync<AdminCatalogReviewResponse>("/api/admin/catalog/review"))!.Reported);

        foreach (HttpClient reporter in reporters)
        {
            reporter.Dispose();
        }
    }

    [Fact]
    public async Task AdministrationPage_IsClosedToOtherUsers()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = await factory.CreateSignedInClientAsync();
        ProductResponse product = await AddAsync(client, "Творог 5%", 121m);

        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/admin/catalog/review")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/admin/products?q=творог")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PutAsJsonAsync(
            $"/api/admin/products/{product.Id}/status", new SetProductStatusRequest("Deleted"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsync("/api/admin/disagreements/1/resolve", null)).StatusCode);
    }

    [Fact]
    public async Task AdministratorSeesDisagreementsAndSearchesEveryStatus()
    {
        await using TestApiFactory factory = new(seedDemoData: false,
            settings: new Dictionary<string, string?> { ["Admin:Emails:0"] = AdminEmail });
        using HttpClient a = await factory.CreateSignedInClientAsync();
        await factory.AddUserAsync(AdminEmail);
        using HttpClient admin = await factory.CreateSignedInClientAsync(AdminEmail);
        ProductResponse shared = await AddAsync(a, "Кефир 1%", 40m, barcode: "46012340");
        ProductResponse personal = await AddAsync(admin, "Кефир", 55m, barcode: "46012340");
        Assert.True(personal.IsPersonalVersion);

        AdminDisagreementResponse disagreement = Assert.Single(
            (await admin.GetFromJsonAsync<AdminCatalogReviewResponse>("/api/admin/catalog/review"))!.Disagreements);
        Assert.Equal((shared.Id, 40m, "Кефир", 55m),
            (disagreement.Product.Id, disagreement.Product.Calories, disagreement.SubmittedName, disagreement.Submitted.Calories));

        using HttpResponseMessage deleted = await admin.PutAsJsonAsync(
            $"/api/admin/products/{shared.Id}/status", new SetProductStatusRequest("Deleted"));
        await ApiTestAssertions.AssertStatusAsync(factory, deleted, HttpStatusCode.NoContent);
        AdminProductResponse found = Assert.Single((await admin.GetFromJsonAsync<AdminProductResponse[]>("/api/admin/products?q=46012340"))!);
        Assert.Equal("Deleted", found.Status);
        Assert.Empty((await admin.GetFromJsonAsync<AdminCatalogReviewResponse>("/api/admin/catalog/review"))!.Disagreements);
        Assert.Empty((await a.GetFromJsonAsync<ProductResponse[]>("/api/products?q=кефир"))!);

        // the freed barcode went to a new product, so the deleted one cannot come back
        await AddAsync(a, "Кефир 2,5%", 53m, barcode: "46012340");
        using HttpResponseMessage taken = await admin.PutAsJsonAsync(
            $"/api/admin/products/{shared.Id}/status", new SetProductStatusRequest("Active"));
        await ApiTestAssertions.AssertStatusAsync(factory, taken, HttpStatusCode.Conflict);
        using JsonDocument problem = JsonDocument.Parse(await taken.Content.ReadAsStringAsync());
        Assert.Equal("product_status_conflict", problem.RootElement.GetProperty("code").GetString());

        using HttpResponseMessage superseded = await admin.PutAsJsonAsync(
            $"/api/admin/products/{shared.Id}/status", new SetProductStatusRequest("Superseded"));
        await ApiTestAssertions.AssertStatusAsync(factory, superseded, HttpStatusCode.BadRequest);
        using HttpResponseMessage missing = await admin.PostAsync("/api/admin/disagreements/999999/resolve", null);
        await ApiTestAssertions.AssertStatusAsync(factory, missing, HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task CalculationTakesTheUsersOwnNamesake_AndAnotherCanBeChosen()
    {
        await using TestApiFactory factory = new(seedDemoData: false, parser: new OneFoodParser("Творог 5%"));
        using HttpClient a = await factory.CreateSignedInClientAsync();
        string emailB = "b@nutriflow.test";
        await factory.AddUserAsync(emailB);
        using HttpClient b = await factory.CreateSignedInClientAsync(emailB);
        ProductResponse theirs = await AddAsync(a, "Творог 5%", 121m);
        ProductResponse mine = await AddAsync(b, "Творог 5%", 160m);

        using HttpResponseMessage created = await b.PostAsJsonAsync("/api/meal-sessions",
            new CreateMealSessionRequest(["творог 200 г"], MealDate));
        await ApiTestAssertions.AssertStatusAsync(factory, created, HttpStatusCode.Created);
        MealSessionResponse session = (await created.Content.ReadFromJsonAsync<MealSessionResponse>())!;
        IngredientPreviewResponse ingredient = Assert.Single(Assert.Single(session.Dishes).Ingredients);
        Assert.Equal((mine.Id, 1), (ingredient.ResolvedProduct!.Id, ingredient.AlternativeCount));
        Assert.Equal(320m, session.Dishes[0].TotalNutrition!.Calories);

        ProductResponse[] variants = (await b.GetFromJsonAsync<ProductResponse[]>(
            $"/api/products?name={Uri.EscapeDataString(ingredient.ProductName)}"))!;
        Assert.Equal([mine.Id, theirs.Id], variants.Select(variant => variant.Id));

        using HttpRequestMessage choose = new(HttpMethod.Put, $"/api/meal-sessions/{session.Id}/dishes/0/product")
        {
            Content = JsonContent.Create(new ChooseProductRequest(theirs.Id))
        };
        choose.Headers.IfMatch.Add(new EntityTagHeaderValue($"\"{session.PreviewToken}\""));
        using HttpResponseMessage chosen = await b.SendAsync(choose);
        await ApiTestAssertions.AssertStatusAsync(factory, chosen, HttpStatusCode.OK);
        MealSessionResponse changed = (await chosen.Content.ReadFromJsonAsync<MealSessionResponse>())!;
        Assert.Equal(theirs.Id, changed.Dishes[0].Ingredients[0].ResolvedProduct!.Id);
        Assert.Equal(242m, changed.Dishes[0].TotalNutrition!.Calories);

        using HttpResponseMessage confirmed = await b.PostAsJsonAsync($"/api/meal-sessions/{session.Id}/confirm",
            new ConfirmMealSessionRequest(changed.PreviewToken));
        await ApiTestAssertions.AssertStatusAsync(factory, confirmed, HttpStatusCode.OK);
        MyProductsResponse recent = (await b.GetFromJsonAsync<MyProductsResponse>("/api/products/mine"))!;
        Assert.Equal(theirs.Id, Assert.Single(recent.Recent).Id);

        // the choice stays: the next calculation of the same food starts with it
        using HttpResponseMessage next = await b.PostAsJsonAsync("/api/meal-sessions",
            new CreateMealSessionRequest(["творог ещё 200 г"], MealDate));
        MealSessionResponse nextSession = (await next.Content.ReadFromJsonAsync<MealSessionResponse>())!;
        Assert.Equal(theirs.Id, nextSession.Dishes[0].Ingredients[0].ResolvedProduct!.Id);

        using HttpRequestMessage foreign = new(HttpMethod.Put, $"/api/meal-sessions/{nextSession.Id}/dishes/0/product")
        {
            Content = JsonContent.Create(new ChooseProductRequest(int.MaxValue))
        };
        foreign.Headers.IfMatch.Add(new EntityTagHeaderValue($"\"{nextSession.PreviewToken}\""));
        using HttpResponseMessage rejected = await b.SendAsync(foreign);
        await ApiTestAssertions.AssertStatusAsync(factory, rejected, HttpStatusCode.NotFound);
    }

    private static async Task<ProductResponse> AddAsync(HttpClient client, string name, decimal calories, string? barcode = null)
    {
        using HttpResponseMessage response = await client.PostAsJsonAsync("/api/products",
            new CreateManualProductRequest(name, calories, 10m, 5m, 3m, IsEstimated: false, barcode));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<ProductResponse>())!;
    }

    private sealed class OneFoodParser(string name) : IMealParser
    {
        public Task<MealDraft> ParseAsync(CaptureSession session, CancellationToken cancellationToken = default) =>
            Task.FromResult(new MealDraft(
                [new DishDraft(name, [new IngredientDraft(name, 200m)], 200m, DataQuality.Exact, [new PortionDraft(200m)])],
                []));
    }
}
