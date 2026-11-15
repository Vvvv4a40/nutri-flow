using System.Diagnostics;
using Microsoft.EntityFrameworkCore;
using NutriFlow.Infrastructure.Persistence;
using Xunit.Abstractions;
using static NutriFlow.Infrastructure.Tests.CatalogTestKit;

namespace NutriFlow.Infrastructure.Tests;

// the step 6 target: search over 100 thousand shared products answers within 100 ms at the 95th percentile
public sealed class CatalogSearchBenchmarkTests(ITestOutputHelper output)
{
    private const int ProductCount = 100_000;

    private static readonly string[] Queries =
    [
        "гречка", "молоко 2.5%", "творог", "сыр российский", "кефир", "йогурт клубничный", "мо", "гр", "хлеб",
        "курица", "малоко", "колбаса докторская", "яблоко", "рис", "4600", "масло сливочное 82.5%", "сметана 20%",
        "пельмени", "шоколад молочный", "овсянка"
    ];

    [Fact]
    public async Task Search_On100ThousandProducts_StaysUnder100MillisecondsAtP95()
    {
        await using var database = await CreateDatabaseAsync();
        Guid user = await CreateUserAsync(database);
        await using (NutriFlowDbContext seed = database.CreateContext())
        {
            seed.Database.SetCommandTimeout(TimeSpan.FromMinutes(2));
            await SeedAsync(seed, user);
        }

        await using NutriFlowDbContext context = database.CreateContext();
        ProductCatalog catalog = new(context, user);
        foreach (string query in Queries)
        {
            await catalog.SearchStoredAsync(query);
        }

        List<double> timings = [];
        Dictionary<string, List<double>> byQuery = Queries.ToDictionary(query => query, _ => new List<double>());
        for (int round = 0; round < 10; round++)
        {
            foreach (string query in Queries)
            {
                Stopwatch stopwatch = Stopwatch.StartNew();
                await catalog.SearchStoredAsync(query);
                timings.Add(stopwatch.Elapsed.TotalMilliseconds);
                byQuery[query].Add(stopwatch.Elapsed.TotalMilliseconds);
            }
        }

        foreach ((string query, List<double> times) in byQuery)
        {
            output.WriteLine($"{query}: median {times.Order().ElementAt(times.Count / 2):0.0} ms");
        }

        timings.Sort();
        double p50 = timings[timings.Count / 2];
        double p95 = timings[(int)Math.Ceiling(timings.Count * 0.95) - 1];
        double max = timings[^1];
        output.WriteLine($"{timings.Count} searches over {ProductCount} products: p50 {p50:0.0} ms, p95 {p95:0.0} ms, max {max:0.0} ms");
        Assert.True(p95 < 100, $"p95 {p95:0.0} ms");
    }

    // names built from real words with brands and percents, so the trigram index sees a realistic spread;
    // the user has added a thousand of them and eaten two hundred, as the ranking reads those links
    private static async Task SeedAsync(NutriFlowDbContext context, Guid user)
    {
        await context.Database.ExecuteSqlAsync($"""
            WITH words AS (
                SELECT ARRAY['гречка', 'молоко', 'творог', 'сыр', 'кефир', 'йогурт', 'хлеб', 'курица', 'колбаса',
                             'яблоко', 'рис', 'масло', 'сметана', 'пельмени', 'шоколад', 'овсянка', 'макароны',
                             'говядина', 'свинина', 'картофель', 'морковь', 'банан', 'печенье', 'сок', 'ряженка'] AS nouns,
                       ARRAY['вареная', 'российский', 'клубничный', 'докторская', 'сливочное', 'молочный',
                             'обезжиренный', 'цельнозерновой', 'копченая', 'зеленое', 'белый', 'бурый', 'домашний',
                             'классический', 'фермерский', 'отварная', 'жареный', 'тушеная', 'свежий', 'детский'] AS adjectives,
                       ARRAY['простоквашино', 'домик в деревне', 'валио', 'савушкин', 'вкусвилл', 'мираторг',
                             'черкизово', 'останкино', 'добрый', 'бабаевский', 'фрутоняня', 'агуша', 'президент',
                             'эконива', 'ополье', 'село зеленое', 'ростагро', 'макфа', 'мистраль', 'увелка'] AS brands
            )
            INSERT INTO "Products" ("Name", "NameKey", "Barcode", "Calories", "ProteinGrams", "FatGrams",
                "CarbohydratesGrams", "SourceKind", "SourceQuality", "SubmittedQuality", "SourceName", "Status",
                "CreatedAtUtc")
            SELECT name, name, CASE WHEN n % 3 = 0 THEN lpad((4600000000000 + n)::text, 13, '0') END,
                   50 + n % 400, n % 30, n % 20, n % 60, 2, 0, 1, 'Ручной ввод пользователя',
                   CASE WHEN n % 50 = 0 THEN 1 ELSE 0 END, now()
            FROM generate_series(1, {ProductCount}) AS n, words,
                 LATERAL (SELECT nouns[1 + n % 25] || ' ' || adjectives[1 + (n / 25) % 20] || ' ' ||
                                 brands[1 + (n / 500) % 20] || ' ' || (n % 10) || '%' AS name) AS built
            """);
        await context.Database.ExecuteSqlAsync($"""
            INSERT INTO "UserProducts" ("UserId", "ProductId", "AddedAtUtc", "LastUsedAtUtc")
            SELECT {user}, "Id", now(), CASE WHEN "Id" % 5 = 0 THEN now() END FROM "Products" WHERE "Id" % 100 = 0
            """);
        await context.Database.ExecuteSqlRawAsync("ANALYZE");
        Assert.Equal(ProductCount, await context.Products.CountAsync());
    }
}
