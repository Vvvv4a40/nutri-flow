using Microsoft.EntityFrameworkCore;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Persistence;
using static NutriFlow.Infrastructure.Tests.CatalogTestKit;

namespace NutriFlow.Infrastructure.Tests;

public sealed class CatalogReportTests
{
    [Fact]
    public async Task ThirdReport_HidesTheProductAndTheAdministratorRestoresIt()
    {
        await using var database = await CreateDatabaseAsync();
        Guid author = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct product = await new ProductCatalog(context, author).AddAsync(Manual("Творог 5%", 121m));
        Guid[] reporters = [await CreateUserAsync(database), await CreateUserAsync(database), await CreateUserAsync(database)];

        Assert.Equal(ProductReportResult.Accepted,
            await new ProductCatalog(context, reporters[0]).ReportAsync(product.Id, ProductReportReason.WrongNutrition));
        Assert.Equal(ProductReportResult.AlreadyReported,
            await new ProductCatalog(context, reporters[0]).ReportAsync(product.Id, ProductReportReason.NotFood));
        Assert.Equal(ProductReportResult.Accepted,
            await new ProductCatalog(context, reporters[1]).ReportAsync(product.Id, ProductReportReason.Duplicate));
        Assert.Equal(ProductStatus.Active, (await context.Products.AsNoTracking().SingleAsync()).Status);
        Assert.Equal(ProductReportResult.Accepted,
            await new ProductCatalog(context, reporters[2]).ReportAsync(product.Id, ProductReportReason.WrongNutrition));

        Assert.Equal(ProductStatus.Hidden, (await context.Products.AsNoTracking().SingleAsync()).Status);
        Assert.Empty(await new ProductCatalog(context, reporters[0]).SearchStoredAsync("творог"));
        Assert.True(Assert.Single(await new ProductCatalog(context, author).SearchStoredAsync("творог")).IsHidden);

        ProductModerationStore moderation = new(context);
        ModeratedProduct reported = Assert.Single(await moderation.ListReportedAsync());
        Assert.Equal((2, 0, 1), (reported.WrongNutritionReports, reported.NotFoodReports, reported.DuplicateReports));

        Assert.True(await moderation.SetStatusAsync(product.Id, ProductStatus.Active));

        Assert.Empty(await moderation.ListReportedAsync());
        Assert.Single(await new ProductCatalog(context, reporters[0]).SearchStoredAsync("творог"));
        // decided reports no longer count: the next one alone does not hide the product again
        Guid late = await CreateUserAsync(database);
        await new ProductCatalog(context, late).ReportAsync(product.Id, ProductReportReason.WrongNutrition);
        Assert.Equal(ProductStatus.Active, (await context.Products.AsNoTracking().SingleAsync()).Status);
    }

    [Fact]
    public async Task Reports_HaveADailyLimitAndOnlyCoverVisibleSharedProducts()
    {
        await using var database = await CreateDatabaseAsync();
        Guid author = await CreateUserAsync(database);
        Guid reporter = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        CatalogSettings settings = new() { ReportsPerDay = 2 };
        ProductCatalog authorCatalog = new(context, author);
        int[] ids =
        [
            (await authorCatalog.AddAsync(Manual("Творог 5%", 121m))).Id,
            (await authorCatalog.AddAsync(Manual("Кефир 1%", 40m))).Id,
            (await authorCatalog.AddAsync(Manual("Рис белый", 116m))).Id
        ];
        await authorCatalog.AddAsync(Manual("Сок яблочный", 46m, barcode: "4601234567893"));
        StoredProduct personal = await new ProductCatalog(context, reporter)
            .AddAsync(Manual("Сок", 60m, barcode: "4601234567893"));
        Assert.True(personal.IsPersonalVersion);
        ProductCatalog catalog = new(context, reporter, settings);

        Assert.Equal(ProductReportResult.NotFound, await catalog.ReportAsync(personal.Id, ProductReportReason.NotFood));
        Assert.Equal(ProductReportResult.NotFound, await catalog.ReportAsync(int.MaxValue, ProductReportReason.NotFood));
        Assert.Equal(ProductReportResult.Accepted, await catalog.ReportAsync(ids[0], ProductReportReason.NotFood));
        Assert.Equal(ProductReportResult.Accepted, await catalog.ReportAsync(ids[1], ProductReportReason.NotFood));
        Assert.Equal(ProductReportResult.DailyLimitReached, await catalog.ReportAsync(ids[2], ProductReportReason.NotFood));
        Assert.Equal(2, await context.ProductReports.CountAsync());
    }

    [Fact]
    public async Task Disagreements_ReachTheAdministratorUntilResolved()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        StoredProduct shared = await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m, barcode: "4601234567893"));
        await new ProductCatalog(context, b).AddAsync(Manual("Кефир", 55m, barcode: "4601234567893"));
        ProductModerationStore moderation = new(context);

        ModeratedDisagreement disagreement = Assert.Single(await moderation.ListDisagreementsAsync());
        Assert.Equal((shared.Id, 40m, "Кефир", 55m),
            (disagreement.Product.Id, disagreement.Product.Nutrition.Calories, disagreement.SubmittedName,
                disagreement.Submitted.Calories));
        Assert.Equal(shared.Id, Assert.Single(await moderation.SearchAsync("кефир")).Id);

        Assert.True(await moderation.ResolveDisagreementAsync(disagreement.Id));
        Assert.False(await moderation.ResolveDisagreementAsync(disagreement.Id));
        Assert.Empty(await moderation.ListDisagreementsAsync());
    }

    [Fact]
    public async Task Administrator_CannotTouchPersonalVersionsOrSupersededEstimates()
    {
        await using var database = await CreateDatabaseAsync();
        Guid a = await CreateUserAsync(database);
        Guid b = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        await new ProductCatalog(context, a).AddAsync(Manual("Кефир 1%", 40m, barcode: "4601234567893"));
        StoredProduct personal = await new ProductCatalog(context, b).AddAsync(Manual("Кефир", 55m, barcode: "4601234567893"));
        ProductModerationStore moderation = new(context);

        Assert.False(await moderation.SetStatusAsync(personal.Id, ProductStatus.Deleted));
        Assert.DoesNotContain(await moderation.SearchAsync("кефир"), product => product.Id == personal.Id);
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() =>
            moderation.SetStatusAsync(personal.Id, ProductStatus.Superseded));
    }
}
