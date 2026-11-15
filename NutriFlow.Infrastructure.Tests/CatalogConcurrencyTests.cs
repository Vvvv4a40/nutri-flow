using Microsoft.EntityFrameworkCore;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Persistence;
using static NutriFlow.Infrastructure.Tests.CatalogTestKit;

namespace NutriFlow.Infrastructure.Tests;

public sealed class CatalogConcurrencyTests
{
    // without the advisory lock both requests see an empty catalog and each creates its own record
    [Fact]
    public async Task TwoUsersAddingOneProductAtOnce_GetOneSharedRecord()
    {
        await using var database = await CreateDatabaseAsync();
        Guid[] users = [await CreateUserAsync(database), await CreateUserAsync(database)];

        for (int round = 0; round < 10; round++)
        {
            string name = $"Творог {round}%";
            StoredProduct[] added = await Task.WhenAll(users.Select(async (user, index) =>
            {
                await using NutriFlowDbContext context = database.CreateContext();
                return await new ProductCatalog(context, user).AddAsync(Manual(name, 121m + index));
            }));

            Assert.Equal(added[0].Id, added[1].Id);
        }

        await using NutriFlowDbContext check = database.CreateContext();
        Assert.Equal(10, await check.Products.CountAsync());
        Assert.Equal(20, await check.UserProducts.CountAsync(link => link.AddedAtUtc != null));
    }

    [Fact]
    public async Task TwoUsersAddingOneBarcodeAtOnce_GetOneSharedRecordOrAPersonalVersion()
    {
        await using var database = await CreateDatabaseAsync();
        Guid[] users = [await CreateUserAsync(database), await CreateUserAsync(database)];

        for (int round = 0; round < 10; round++)
        {
            string barcode = ProductBarcodeFor(round);
            StoredProduct[] added = await Task.WhenAll(users.Select(async (user, index) =>
            {
                await using NutriFlowDbContext context = database.CreateContext();
                // different names and numbers: only the barcode says it is one product
                return await new ProductCatalog(context, user).AddAsync(
                    Manual(index == 0 ? "Кефир" : "Йогурт", index == 0 ? 40m : 90m, barcode: barcode));
            }));

            Assert.Single(added, product => product.IsPersonalVersion);
        }

        await using NutriFlowDbContext check = database.CreateContext();
        Assert.Equal(10, await check.Products.CountAsync(product => product.UserId == null));
        Assert.Equal(10, await check.ProductDisagreements.CountAsync());
    }

    [Fact]
    public async Task TwoEstimatesOfOneFoodAtOnce_KeepOne()
    {
        await using var database = await CreateDatabaseAsync();
        Guid[] users = [await CreateUserAsync(database), await CreateUserAsync(database)];

        await Task.WhenAll(users.Select(async (user, index) =>
        {
            await using NutriFlowDbContext context = database.CreateContext();
            await new ProductCatalog(context, user).AddEstimateAsync(Estimate("Гречка варёная", 110m + index));
        }));

        await using NutriFlowDbContext check = database.CreateContext();
        Assert.Equal(1, await check.Products.CountAsync());
    }

    [Fact]
    public async Task ThirdReportsAtOnce_HideTheProductOnce()
    {
        await using var database = await CreateDatabaseAsync();
        Guid author = await CreateUserAsync(database);
        Guid[] reporters = [await CreateUserAsync(database), await CreateUserAsync(database), await CreateUserAsync(database)];
        int productId;
        await using (NutriFlowDbContext context = database.CreateContext())
        {
            productId = (await new ProductCatalog(context, author).AddAsync(Manual("Творог 5%", 121m))).Id;
        }

        ProductReportResult[] results = await Task.WhenAll(reporters.Select(async user =>
        {
            await using NutriFlowDbContext context = database.CreateContext();
            return await new ProductCatalog(context, user).ReportAsync(productId, ProductReportReason.WrongNutrition);
        }));

        Assert.All(results, result => Assert.Equal(ProductReportResult.Accepted, result));
        await using NutriFlowDbContext check = database.CreateContext();
        Assert.Equal(ProductStatus.Hidden, (await check.Products.SingleAsync()).Status);
    }

    private static string ProductBarcodeFor(int round)
    {
        // EAN-8 with a valid check digit
        string body = $"4600{round:000}";
        int sum = body.Select((digit, index) => (digit - '0') * (index % 2 == 0 ? 3 : 1)).Sum();
        return body + ((10 - sum % 10) % 10);
    }
}
