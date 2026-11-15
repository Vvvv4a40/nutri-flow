using Microsoft.EntityFrameworkCore;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Accounts;
using NutriFlow.Infrastructure.Persistence;
using static NutriFlow.Infrastructure.Tests.CatalogTestKit;

namespace NutriFlow.Infrastructure.Tests;

public sealed class SharedCatalogTests
{
    private const string Barcode = "4601234567893";

    [Fact]
    public async Task ProductOfOneUser_IsFoundByAnotherAsUnchecked()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();

        StoredProduct added = await new ProductCatalog(context, a).AddAsync(Manual("Творог 5%", 121m));
        StoredProduct found = Assert.Single(await new ProductCatalog(context, b).SearchStoredAsync("творог"));

        Assert.Equal(added.Id, found.Id);
        Assert.Equal(DataQuality.Exact, added.Product.Source.Quality);
        Assert.False(added.AddedByOtherUser);
        Assert.Equal(DataQuality.Unknown, found.Product.Source.Quality);
        Assert.True(found.AddedByOtherUser);
        Assert.False(found.IsPersonalVersion);
    }

    [Fact]
    public async Task SimilarProductWithCloseNumbers_IsMergedSilentlyUnderTheUsersOwnName()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct first = await new ProductCatalog(context, a).AddAsync(Manual("Творог 5%", 121m));
        ProductCatalog catalogB = new(context, b);

        StoredProduct merged = await catalogB.AddAsync(Manual("творог 5 процентов", 123m));

        Assert.Equal(first.Id, merged.Id);
        Assert.Equal(121m, merged.Product.NutritionPer100Grams.Calories);
        Assert.Equal(1, await context.Products.CountAsync());
        Assert.Equal(first.Id, Assert.Single(await catalogB.FindStoredByNameAsync("Творог 5 процентов")).Id);
        Assert.Contains((await catalogB.GetMineAsync()).Added, product => product.Id == first.Id);

        // a name that differs from the key of the record stays b's own alias
        StoredProduct buckwheat = await new ProductCatalog(context, a).AddAsync(Manual("Гречка варёная", 110m));
        Assert.Equal(buckwheat.Id, (await catalogB.AddAsync(Manual("Гречка варенная", 111m))).Id);
        Assert.Equal(buckwheat.Id, Assert.Single(await catalogB.FindStoredByNameAsync("гречка варенная")).Id);
        Assert.Empty(await new ProductCatalog(context, a).FindStoredByNameAsync("гречка варенная"));
    }

    [Fact]
    public async Task SameNameWithOtherNumbers_IsASeparateRecordAndEachUserCountsByTheirOwn()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        Guid c = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct first = await new ProductCatalog(context, a).AddAsync(Manual("Творог 5%", 121m));
        await new ProductCatalog(context, b).AddAsync(Manual("творог 5 процентов", 123m));

        StoredProduct other = await new ProductCatalog(context, c).AddAsync(Manual("Творог 5%", 160m));

        Assert.NotEqual(first.Id, other.Id);
        Assert.Equal(2, await context.Products.CountAsync());
        IReadOnlyList<StoredProduct> forC = await new ProductCatalog(context, c).FindStoredByNameAsync("творог 5%");
        Assert.Equal([other.Id, first.Id], forC.Select(product => product.Id));
        IReadOnlyList<StoredProduct> forB = await new ProductCatalog(context, b).FindStoredByNameAsync("творог 5%");
        Assert.Equal(first.Id, forB[0].Id);
    }

    [Fact]
    public async Task SameBarcodeWithOtherNumbers_GivesAPersonalVersionAndADisagreement()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct shared = await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m, barcode: Barcode));

        StoredProduct personal = await new ProductCatalog(context, b).AddAsync(Manual("Кефир", 55m, barcode: Barcode));

        Assert.True(personal.IsPersonalVersion);
        Assert.NotEqual(shared.Id, personal.Id);
        Assert.Equal(DataQuality.Exact, personal.Product.Source.Quality);
        StoredProduct forA = Assert.IsType<StoredProduct>(await new ProductCatalog(context, a).FindStoredByBarcodeAsync(Barcode));
        Assert.Equal(shared.Id, forA.Id);
        Assert.Equal(40m, forA.Product.NutritionPer100Grams.Calories);
        StoredProduct forB = Assert.IsType<StoredProduct>(await new ProductCatalog(context, b).FindStoredByBarcodeAsync(Barcode));
        Assert.Equal(personal.Id, forB.Id);
        // the shared name leads b to the personal version, never to the shared numbers
        Assert.Equal(personal.Id, Assert.Single(await new ProductCatalog(context, b).FindStoredByNameAsync("Кефир 1%")).Id);
        ProductDisagreementRecord disagreement = await context.ProductDisagreements.SingleAsync();
        Assert.Equal((shared.Id, b, 55m), (disagreement.ProductId, disagreement.UserId!.Value, disagreement.Calories));

        StoredProduct corrected = await new ProductCatalog(context, b).AddAsync(Manual("Кефир", 56m, barcode: Barcode));
        Assert.Equal(personal.Id, corrected.Id);
        Assert.Equal(56m, corrected.Product.NutritionPer100Grams.Calories);
    }

    [Fact]
    public async Task SameBarcodeWithCloseNumbers_KeepsTheSharedRecordAndAddsAnAlias()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct shared = await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m, barcode: Barcode));

        StoredProduct same = await new ProductCatalog(context, b).AddAsync(Manual("Кефирчик", 41m, barcode: Barcode));

        Assert.Equal(shared.Id, same.Id);
        Assert.False(same.IsPersonalVersion);
        Assert.Equal(shared.Id, Assert.Single(await new ProductCatalog(context, b).FindStoredByNameAsync("кефирчик")).Id);
        Assert.Empty(await context.ProductDisagreements.ToListAsync());
    }

    [Fact]
    public async Task BarcodeOfTheNewOne_IsAddedToASimilarRecordWithout()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct shared = await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m));

        StoredProduct merged = await new ProductCatalog(context, b).AddAsync(Manual("Кефир 1%", 40.5m, barcode: Barcode));

        Assert.Equal(shared.Id, merged.Id);
        Assert.Equal(Barcode, (await context.Products.SingleAsync()).Barcode);
    }

    [Fact]
    public async Task ExactDataUnderTheNameOfAnEstimate_ReplaceIt()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        await new ProductCatalog(context, a).AddEstimateAsync(Estimate("Гречка варёная", 110m));
        StoredProduct estimate = Assert.Single(await new ProductCatalog(context, b).FindStoredByNameAsync("гречка вареная"));
        Assert.Equal(DataQuality.Estimated, estimate.Product.Source.Quality);

        StoredProduct exact = await new ProductCatalog(context, a).AddAsync(Manual("Гречка варёная", 112m));

        Assert.Equal(ProductStatus.Superseded, (await context.Products.SingleAsync(p => p.Id == estimate.Id)).Status);
        Assert.Equal(exact.Id, Assert.Single(await new ProductCatalog(context, b).FindStoredByNameAsync("гречка вареная")).Id);
    }

    [Fact]
    public async Task SecondEstimateOfTheSameFood_IsNotStored()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        ProductCatalog catalog = new(context, a);

        await catalog.AddEstimateAsync(Estimate("Гречка варёная", 110m));
        await catalog.AddEstimateAsync(Estimate("гречка вареная", 130m));

        ProductRecord record = await context.Products.SingleAsync();
        Assert.Equal((110m, (Guid?)null), (record.Calories, record.CreatedByUserId));
        Assert.Empty(await context.UserProducts.ToListAsync());
    }

    [Fact]
    public async Task LabelPhoto_StaysWithItsAuthor()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();

        StoredProduct own = await new ProductCatalog(context, a).AddAsync(Label("Сыр Российский", 360m, "photo-a.jpg"));
        StoredProduct other = Assert.IsType<StoredProduct>(await new ProductCatalog(context, b).FindByIdAsync(own.Id));

        Assert.Equal("photo-a.jpg", own.Product.Source.Reference);
        Assert.Equal(ProductCatalog.PrivatePhotoReference, other.Product.Source.Reference);
        Assert.Equal(DataQuality.Verified, other.Product.Source.Quality);
        Assert.True(other.AddedByOtherUser);
    }

    [Fact]
    public async Task HiddenProduct_IsSeenOnlyByThoseWhoAddedIt()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        Guid c = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct product = await new ProductCatalog(context, a).AddAsync(Manual("Творог 5%", 121m));
        await new ProductCatalog(context, b).AddAsync(Manual("Творог 5%", 122m));

        Assert.True(await new ProductModerationStore(context).SetStatusAsync(product.Id, ProductStatus.Hidden));

        Assert.True(Assert.IsType<StoredProduct>(await new ProductCatalog(context, a).FindByIdAsync(product.Id)).IsHidden);
        Assert.NotNull(await new ProductCatalog(context, b).FindByIdAsync(product.Id));
        Assert.Null(await new ProductCatalog(context, c).FindByIdAsync(product.Id));
        Assert.Empty(await new ProductCatalog(context, c).SearchStoredAsync("творог"));
        Assert.Empty(await new ProductCatalog(context, c).FindStoredByNameAsync("творог 5%"));
        // a new product of that name does not disappear into the hidden one
        StoredProduct fresh = await new ProductCatalog(context, c).AddAsync(Manual("Творог 5%", 121m));
        Assert.NotEqual(product.Id, fresh.Id);
    }

    [Fact]
    public async Task ChoosingAnotherProduct_PutsItFirstAmongNamesakes()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct mine = await new ProductCatalog(context, a).AddAsync(Manual("Творог 5%", 121m));
        StoredProduct theirs = await new ProductCatalog(context, b).AddAsync(Manual("Творог 5%", 160m));
        ProductCatalog catalog = new(context, a);
        Assert.Equal(mine.Id, (await catalog.FindStoredByNameAsync("творог 5%"))[0].Id);

        Assert.True(await catalog.SelectAsync(theirs.Id));

        Assert.Equal(theirs.Id, (await catalog.FindStoredByNameAsync("творог 5%"))[0].Id);
        Assert.Equal(theirs.Id, (await new ProductCatalog(context, b).FindStoredByNameAsync("творог 5%"))[0].Id);
        Assert.False(await catalog.SelectAsync(int.MaxValue));
    }

    [Fact]
    public async Task ConfirmedProducts_BecomeRecent()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct product = await new ProductCatalog(context, a).AddAsync(Manual("Творог 5%", 121m));
        ProductCatalog catalog = new(context, b);
        Assert.Empty((await catalog.GetMineAsync()).Recent);

        await catalog.MarkUsedAsync([product.Id, product.Id]);

        MyProducts mine = await catalog.GetMineAsync();
        Assert.Equal(product.Id, Assert.Single(mine.Recent).Id);
        Assert.Empty(mine.Added);
    }

    [Fact]
    public async Task DeletedAccount_LeavesItsSharedProductsWithoutAuthorAndPhoto()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        StoredProduct shared;
        StoredProduct label;
        await using (NutriFlowDbContext context = database.CreateContext())
        {
            ProductCatalog catalog = new(context, a);
            shared = await catalog.AddAsync(Manual("Кефир 1%", 40m, barcode: Barcode));
            label = await catalog.AddAsync(Label("Сыр Российский", 360m, "photo-a.jpg"));
            await new ProductCatalog(context, b).AddAsync(Manual("Кефир", 55m, barcode: Barcode));
            await catalog.ReportAsync(shared.Id, ProductReportReason.WrongNutrition);
        }

        await using (NutriFlowDbContext context = database.CreateContext())
        {
            Assert.NotNull(await new AccountDataEraser(context).DeleteAsync(b));
            Assert.NotNull(await new AccountDataEraser(context).DeleteAsync(a));
        }

        await using NutriFlowDbContext check = database.CreateContext();
        List<ProductRecord> products = await check.Products.OrderBy(product => product.Id).ToListAsync();
        Assert.Equal([shared.Id, label.Id], products.Select(product => product.Id));
        Assert.All(products, product => Assert.Null(product.CreatedByUserId));
        Assert.Equal(ProductCatalog.PrivatePhotoReference, products[1].SourceReference);
        Assert.Null((await check.ProductDisagreements.SingleAsync()).UserId);
        Assert.Empty(await check.UserProducts.ToListAsync());
        Assert.Empty(await check.ProductReports.ToListAsync());
    }

    [Fact]
    public async Task NameLookup_IgnoresCaseYoAndPunctuation()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        ProductCatalog catalog = new(context, a);
        StoredProduct product = await catalog.AddAsync(Manual("Гречка варёная", 110m));

        Assert.Equal(product.Id, Assert.Single(await catalog.FindStoredByNameAsync("  ГРЕЧКА, вареная ")).Id);
        Assert.Empty(await catalog.FindStoredByNameAsync("гречка"));
    }

    [Fact]
    public async Task Database_RejectsASecondActiveSharedBarcode()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct product = await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m, barcode: Barcode));

        Npgsql.PostgresException duplicate = await Assert.ThrowsAsync<Npgsql.PostgresException>(() =>
            context.Database.ExecuteSqlAsync($"""
                INSERT INTO "Products" ("Name", "NameKey", "Barcode", "Calories", "ProteinGrams", "FatGrams",
                    "CarbohydratesGrams", "SourceKind", "SourceQuality", "SubmittedQuality", "SourceName", "Status",
                    "CreatedAtUtc")
                SELECT "Name", "NameKey", "Barcode", "Calories", "ProteinGrams", "FatGrams", "CarbohydratesGrams",
                    "SourceKind", "SourceQuality", "SubmittedQuality", "SourceName", 0, "CreatedAtUtc"
                FROM "Products" WHERE "Id" = {product.Id}
                """));
        Assert.Equal(Npgsql.PostgresErrorCodes.UniqueViolation, duplicate.SqlState);

        // a deleted record gives its barcode back
        await new ProductModerationStore(context).SetStatusAsync(product.Id, ProductStatus.Deleted);
        StoredProduct again = await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m, barcode: Barcode));
        Assert.NotEqual(product.Id, again.Id);

        // the old record cannot come back while the new one holds the barcode
        ProductModerationStore moderation = new(context);
        await Assert.ThrowsAsync<ProductStatusConflictException>(() =>
            moderation.SetStatusAsync(product.Id, ProductStatus.Active));
        Assert.Equal(ProductStatus.Deleted,
            (await context.Products.AsNoTracking().SingleAsync(row => row.Id == product.Id)).Status);
        Assert.True(await moderation.SetStatusAsync(again.Id, ProductStatus.Deleted));
        Assert.True(await moderation.SetStatusAsync(product.Id, ProductStatus.Active));
    }
}
