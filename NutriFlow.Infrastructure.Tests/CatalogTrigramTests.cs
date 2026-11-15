using Microsoft.EntityFrameworkCore;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Infrastructure.Tests;

// the database picks candidates with pg_trgm and C# decides with the same formula: the two must agree
public sealed class CatalogTrigramTests
{
    public static TheoryData<string, string> Pairs => new()
    {
        { "гречка вареная", "гречка варенная" },
        { "гречка вареная", "вареная гречка" },
        { "рис белый вареный", "рис бурый вареный" },
        { "сыр российский", "сыр голландский" },
        { "творог 5%", "творог 9%" },
        { "молоко 2.5%", "молоко 3.2%" },
        { "яйцо с0", "яйцо с1" },
        { "хлеб 7 злаков", "хлеб злаковый" },
        { "кофе", "кофе латте 250 мл" },
        { "a b c", "abc" }
    };

    [Theory]
    [MemberData(nameof(Pairs))]
    public async Task SimilarityInCSharp_EqualsPgTrgm(string first, string second)
    {
        await using TestDatabase database = new();
        await database.MigrateAsync();
        await using NutriFlowDbContext context = database.CreateContext();

        double expected = (await context.Database
            .SqlQuery<double>($"""SELECT similarity({first}, {second})::float8 AS "Value" """)
            .ToListAsync()).Single();

        Assert.Equal(expected, ProductNameSimilarity.Of(first, second), 5);
    }
}
