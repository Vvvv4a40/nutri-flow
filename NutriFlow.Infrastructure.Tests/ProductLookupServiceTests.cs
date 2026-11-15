using Microsoft.EntityFrameworkCore;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.ExternalProducts;
using NutriFlow.Infrastructure.Persistence;
using NutriFlow.Testing;

namespace NutriFlow.Infrastructure.Tests;

public sealed class ProductLookupServiceTests
{
    [Fact]
    public async Task FindByBarcodeAsync_WhenProductIsLocal_DoesNotCallExternalProvider()
    {
        await using TestDatabase database = new TestDatabase();
        await database.MigrateAsync();
        Product localProduct = new(
            "Local product",
            new NutritionValues(100m, 10m, 5m, 4m),
            new NutritionSource(NutritionSourceKind.ManualInput, DataQuality.Exact, "Ручной ввод пользователя"),
            "12345678");

        await using NutriFlowDbContext context = database.CreateContext();
        ProductCatalog catalog = new ProductCatalog(context, TestUsers.OwnerId);
        await catalog.AddAsync(localProduct);
        StubExternalProductProvider provider = new StubExternalProductProvider(null);
        ProductLookupService service = new ProductLookupService(catalog, provider);

        Product product = Assert.IsType<Product>(
            await service.FindByBarcodeAsync("12345678"));

        Assert.Equal("Local product", product.Name);
        Assert.Equal(0, provider.CallCount);
    }

    [Fact]
    public async Task FindByBarcodeAsync_WhenProductIsExternal_CachesProduct()
    {
        await using TestDatabase database = new TestDatabase();
        await database.MigrateAsync();
        Product externalProduct = CreateProduct("External product", "12345678");
        StubExternalProductProvider provider = new StubExternalProductProvider(
            externalProduct);

        await using NutriFlowDbContext firstContext = database.CreateContext();
        ProductCatalog firstCatalog = new ProductCatalog(firstContext, TestUsers.OwnerId);
        ProductLookupService firstService = new ProductLookupService(
            firstCatalog,
            provider);

        Product firstResult = Assert.IsType<Product>(
            await firstService.FindByBarcodeAsync("12345678"));

        Assert.Equal("External product", firstResult.Name);
        Assert.Equal(1, provider.CallCount);

        await using NutriFlowDbContext secondContext = database.CreateContext();
        ProductCatalog secondCatalog = new ProductCatalog(secondContext, TestUsers.OwnerId);
        ProductLookupService secondService = new ProductLookupService(
            secondCatalog,
            provider);

        Product secondResult = Assert.IsType<Product>(
            await secondService.FindByBarcodeAsync("12345678"));

        Assert.Equal("External product", secondResult.Name);
        Assert.Equal(1, provider.CallCount);
    }

    [Fact]
    public async Task FindByBarcodeAsync_WhenProductIsNowhere_DoesNotCacheAnything()
    {
        await using TestDatabase database = new TestDatabase();
        await database.MigrateAsync();

        await using NutriFlowDbContext context = database.CreateContext();
        ProductCatalog catalog = new ProductCatalog(context, TestUsers.OwnerId);
        StubExternalProductProvider provider = new StubExternalProductProvider(null);
        ProductLookupService service = new ProductLookupService(catalog, provider);

        Product? product = await service.FindByBarcodeAsync("12345678");

        Assert.Null(product);
        Assert.Null(await catalog.FindByBarcodeAsync("12345678"));
        Assert.Equal(1, provider.CallCount);
    }

    private static Product CreateProduct(string name, string barcode)
    {
        return new Product(
            name,
            new NutritionValues(100m, 10m, 5m, 4m),
            new NutritionSource(
                NutritionSourceKind.ExternalService,
                DataQuality.Unknown,
                "External provider",
                $"https://example.com/product/{barcode}"),
            barcode);
    }

    private sealed class StubExternalProductProvider : IExternalProductProvider
    {
        private readonly Product? _product;

        public StubExternalProductProvider(Product? product)
        {
            _product = product;
        }

        public int CallCount { get; private set; }

        public Task<Product?> FindByBarcodeAsync(
            string barcode,
            CancellationToken cancellationToken = default)
        {
            CallCount++;
            return Task.FromResult(_product);
        }
    }
}
