using Microsoft.EntityFrameworkCore;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Persistence;
using static NutriFlow.Infrastructure.Tests.CatalogTestKit;

namespace NutriFlow.Infrastructure.Tests;

public sealed class CatalogSearchTests
{
    [Fact]
    public async Task Search_PutsExactNamesFirstThenPrefixesThenSimilarNames()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        ProductCatalog catalog = new(context, a);
        await catalog.AddAsync(Manual("Каша гречневая", 100m));
        await catalog.AddAsync(Manual("Гречка варёная", 110m));
        await catalog.AddAsync(Manual("Гречка", 330m));
        await catalog.AddAsync(Manual("Рис белый", 116m));

        IReadOnlyList<StoredProduct> found = await catalog.SearchStoredAsync("гречка");

        Assert.Equal(["Гречка", "Гречка варёная"], found.Take(2).Select(product => product.Product.Name));
        Assert.DoesNotContain(found, product => product.Product.Name == "Рис белый");
    }

    [Fact]
    public async Task Search_FindsATypoAndAShortStart()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        ProductCatalog catalog = new(context, a);
        await catalog.AddAsync(Manual("Гречка варёная", 110m));
        await catalog.AddAsync(Manual("Молоко 2,5%", 52m));

        Assert.Equal("Гречка варёная", Assert.Single(await catalog.SearchStoredAsync("гречка варенная")).Product.Name);
        Assert.Equal("Молоко 2,5%", Assert.Single(await catalog.SearchStoredAsync("мо")).Product.Name);
        Assert.Equal("Молоко 2,5%", Assert.Single(await catalog.SearchStoredAsync("2,5")).Product.Name);
        Assert.Equal("Молоко 2,5%", Assert.Single(await catalog.SearchStoredAsync("2.5%")).Product.Name);
    }

    [Fact]
    public async Task Search_FindsBarcodesAndOwnAliasesOnly()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct kefir = await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m, barcode: "4601234567893"));
        await new ProductCatalog(context, a).AddAliasByBarcodeAsync("4601234567893", "Утренний напиток");

        Assert.Equal(kefir.Id, Assert.Single(await new ProductCatalog(context, b).SearchStoredAsync("4601234567893")).Id);
        Assert.Equal(kefir.Id, Assert.Single(await new ProductCatalog(context, a).SearchStoredAsync("напиток")).Id);
        Assert.Empty(await new ProductCatalog(context, b).SearchStoredAsync("напиток"));
    }

    [Fact]
    public async Task PersonalVersions_AreInvisibleToOtherUsers()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        Guid c = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct shared = await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m, barcode: "4601234567893"));
        StoredProduct personal = await new ProductCatalog(context, b).AddAsync(Manual("Мой кефир", 55m, barcode: "4601234567893"));
        Assert.True(personal.IsPersonalVersion);

        foreach (Guid other in new[] { a, c })
        {
            ProductCatalog catalog = new(context, other);
            Assert.Null(await catalog.FindByIdAsync(personal.Id));
            Assert.Empty(await catalog.FindStoredByNameAsync("мой кефир"));
            Assert.DoesNotContain(await catalog.SearchStoredAsync("кефир"), product => product.Id == personal.Id);
            Assert.Equal(shared.Id, (await catalog.FindStoredByBarcodeAsync("4601234567893"))!.Id);
            Assert.DoesNotContain(await catalog.GetModelHintsAsync("мой кефир"), name => name == "Мой кефир");
            Assert.False(await catalog.SelectAsync(personal.Id));
            await Assert.ThrowsAsync<KeyNotFoundException>(() => catalog.CreateSelectionAliasAsync(personal.Id));
        }

        // the owner sees the personal version in place of the shared record, not next to it
        IReadOnlyList<StoredProduct> forB = await new ProductCatalog(context, b).SearchStoredAsync("кефир");
        Assert.Equal(personal.Id, Assert.Single(forB).Id);
        Assert.Null(await new ProductCatalog(context, b).FindByIdAsync(shared.Id));
    }

    [Fact]
    public async Task MyProducts_ListAddedAndRecentlyUsedOnes()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct first = await new ProductCatalog(context, a).AddAsync(Manual("Творог 5%", 121m));
        StoredProduct second = await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m));
        await new ProductCatalog(context, b).AddAsync(Manual("Рис белый", 116m));
        ProductCatalog catalog = new(context, a);
        await catalog.MarkUsedAsync([first.Id]);

        MyProducts mine = await catalog.GetMineAsync();

        Assert.Equal([second.Id, first.Id], mine.Added.Select(product => product.Id));
        Assert.Equal(first.Id, Assert.Single(mine.Recent).Id);
    }

    [Fact]
    public async Task ModelHints_AreRecentProductsAndNamesLikeTheText()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        await new ProductCatalog(context, a).AddAsync(Manual("Творог 5%", 121m));
        StoredProduct hidden = await new ProductCatalog(context, b).AddAsync(Manual("Гречка отварная", 110m));
        await new ProductCatalog(context, b).AddAsync(Manual("Гречка варёная", 112m));
        await new ProductCatalog(context, b).AddAsync(Manual("Рис белый", 116m));
        await new ProductModerationStore(context).SetStatusAsync(hidden.Id, ProductStatus.Hidden);

        IReadOnlyList<string> hints = await new ProductCatalog(context, a).GetModelHintsAsync("Гречки 150 г");

        Assert.Equal(["Творог 5%", "Гречка варёная"], hints);
    }

    [Fact]
    public async Task ModelHints_StayWithinTheirLimits()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        await using (NutriFlowDbContext seed = database.CreateContext())
        {
            for (int index = 0; index < 120; index++)
            {
                await new ProductCatalog(seed, a).AddAsync(Manual($"Продукт {index}", 100m));
            }

            await seed.Database.ExecuteSqlAsync($"""
                INSERT INTO "Products" ("Name", "NameKey", "Calories", "ProteinGrams", "FatGrams", "CarbohydratesGrams",
                    "SourceKind", "SourceQuality", "SubmittedQuality", "SourceName", "Status", "CreatedAtUtc")
                SELECT 'Сыр ' || n, 'сыр ' || n, 300, 20, 25, 0, 1, 2, 2, 'NutriFlow', 0, now()
                FROM generate_series(1, 80) AS n
                """);
        }

        await using NutriFlowDbContext context = database.CreateContext();
        IReadOnlyList<string> hints = await new ProductCatalog(context, a).GetModelHintsAsync("сыр и продукт");

        Assert.Equal(150, hints.Count);
        Assert.Equal(100, hints.Count(name => name.StartsWith("Продукт", StringComparison.Ordinal)));
        Assert.Equal(hints.Count, hints.Distinct().Count());
    }
}
