using NutriFlow.Domain;
using NutriFlow.Infrastructure.ExternalProducts;
using NutriFlow.Infrastructure.Persistence;
using NutriFlow.Testing;

namespace NutriFlow.Infrastructure.Tests;

internal static class CatalogTestKit
{
    public static async Task<TestDatabase> CreateDatabaseAsync()
    {
        TestDatabase database = new();
        await database.MigrateAsync();
        return database;
    }

    public static async Task<Guid> CreateUserAsync(TestDatabase database)
    {
        Guid user = Guid.NewGuid();
        await using NutriFlowDbContext context = database.CreateContext();
        await TestUsers.AddAsync(context, user);
        return user;
    }

    public static Product Manual(string name, decimal calories, decimal protein = 10m, decimal fat = 5m,
        decimal carbohydrates = 3m, string? barcode = null, bool estimated = false) =>
        new(name, new NutritionValues(calories, protein, fat, carbohydrates),
            new NutritionSource(NutritionSourceKind.ManualInput, estimated ? DataQuality.Estimated : DataQuality.Exact,
                "Ручной ввод пользователя"),
            barcode);

    public static Product Label(string name, decimal calories, string photo, string? barcode = null) =>
        new(name, new NutritionValues(calories, 10m, 5m, 3m),
            new NutritionSource(NutritionSourceKind.LabelPhoto, DataQuality.Verified, "Reviewed nutrition label", photo),
            barcode);

    public static Product External(string name, decimal calories, string barcode) =>
        new(name, new NutritionValues(calories, 10m, 5m, 3m),
            new NutritionSource(NutritionSourceKind.ExternalService, DataQuality.Verified, "Open Food Facts",
                $"https://world.openfoodfacts.org/product/{barcode}"),
            barcode);

    public static Product Estimate(string name, decimal calories) =>
        new(name, new NutritionValues(calories, 4m, 1m, 21m),
            new NutritionSource(NutritionSourceKind.ExternalService, DataQuality.Estimated, "Оценка AI",
                ProductCatalog.EstimateReference));

    public static async Task CacheExternalAsync(ProductCatalog catalog, Product product)
    {
        ProductLookupService lookup = new(catalog, new StubExternalProductProvider(product));
        Assert.NotNull(await lookup.FindByBarcodeAsync(product.Barcode!));
    }

    public sealed class StubExternalProductProvider(Product? product) : IExternalProductProvider
    {
        public int CallCount { get; private set; }

        public Task<Product?> FindByBarcodeAsync(string barcode, CancellationToken cancellationToken = default)
        {
            CallCount++;
            return Task.FromResult(product);
        }
    }
}
