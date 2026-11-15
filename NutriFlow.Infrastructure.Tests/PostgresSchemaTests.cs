using System.Globalization;
using Microsoft.EntityFrameworkCore;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Persistence;
using NutriFlow.Testing;

namespace NutriFlow.Infrastructure.Tests;

public sealed class PostgresSchemaTests
{
    [Fact]
    public async Task DecimalColumns_AreNumericWithoutPrecisionOrScale()
    {
        await using TestDatabase database = new();
        await using NutriFlowDbContext context = database.CreateContext();

        string[] columns = await context.Database.SqlQueryRaw<string>("""
            SELECT table_name || '.' || column_name || ':' || data_type || ':' ||
                   coalesce(numeric_precision::text, '-') || ':' || coalesce(numeric_scale::text, '-') AS "Value"
            FROM information_schema.columns
            WHERE table_schema = 'public' AND data_type = 'numeric'
            ORDER BY 1
            """).ToArrayAsync();

        Assert.Equal(23, columns.Length);
        Assert.All(columns, column => Assert.EndsWith(":numeric:-:-", column, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Decimal_RoundTripsEveryDigitAndScale()
    {
        // 28 significant digits, the most a C# decimal holds, and trailing zeros that set the scale
        NutritionValues values = new(
            1234.567890123456789012345678m,
            0.1000000000000000000000000001m,
            12.50m,
            79228162514264337593543950335m);
        await using TestDatabase database = new();
        DateOnly date = new(2026, 11, 11);

        await using (NutriFlowDbContext context = database.CreateContext())
        {
            await new DailyDiaryStore(context, TestUsers.OwnerId).SetGoalAsync(date, new DailyGoal(values));
        }

        await using NutriFlowDbContext readContext = database.CreateContext();
        NutritionValues read = Assert.IsType<DailyGoal>(
            await new DailyDiaryStore(readContext, TestUsers.OwnerId).FindGoalAsync(date)).TargetNutrition;
        Assert.Equal(Text(values.Calories), Text(read.Calories));
        Assert.Equal(Text(values.ProteinGrams), Text(read.ProteinGrams));
        Assert.Equal(Text(values.FatGrams), Text(read.FatGrams));
        Assert.Equal(Text(values.CarbohydratesGrams), Text(read.CarbohydratesGrams));
    }

    [Fact]
    public async Task MealEntryName_FitsLongestDishNameWithPortionSuffix()
    {
        // a dish name may have 200 characters; a dish eaten in several portions adds " — порция N"
        string name = $"{new string('Щ', 200)} — порция 12";
        string previewToken = new('a', 64);
        DateOnly date = new(2026, 11, 11);
        await using TestDatabase database = new();
        await using NutriFlowDbContext context = database.CreateContext();
        StoredMealSession session = await new MealSessionStore(context, TestUsers.OwnerId).CreateAsync(
            ["Рагу на двоих"], MealSessionStoreTests.CreateReadyDraft(), """{"canConfirm":true}""", previewToken,
            MealSessionStatus.ReadyForConfirmation, date);
        DailyDiaryStore diary = new(context, TestUsers.OwnerId);

        Assert.Equal(MealSessionConfirmationResult.Confirmed, await diary.ConfirmSessionAsync(
            session.Id, previewToken,
            [new MealEntry(name, 100m, new NutritionValues(200m, 20m, 10m, 15m), DataQuality.Verified)]));
        Assert.Equal(name, Assert.Single(await diary.GetEntriesAsync(date)).Name);
    }

    [Fact]
    public async Task Database_UsesLocaleThatHandlesCyrillic()
    {
        await using TestDatabase database = new();
        await using NutriFlowDbContext context = database.CreateContext();

        Assert.Equal("en_US.utf8|en_US.utf8|UTF8", await context.Database.SqlQueryRaw<string>("""
            SELECT datcollate || '|' || datctype || '|' || pg_encoding_to_char(encoding) AS "Value"
            FROM pg_database WHERE datname = current_database()
            """).SingleAsync());
        // under the C locale lower() leaves Cyrillic letters unchanged
        Assert.Equal("гречка варёная", await context.Database.SqlQueryRaw<string>(
            "SELECT lower('ГРЕЧКА ВАРЁНАЯ') AS \"Value\"").SingleAsync());
    }

    [Fact]
    public async Task Trigrams_MatchRussianNamesRegardlessOfCase()
    {
        await using TestDatabase database = new();
        await using NutriFlowDbContext context = database.CreateContext();
        // the migration SharedCatalog creates the extension for the trigram index of product names

        Assert.Equal(1d, await context.Database.SqlQueryRaw<double>(
            "SELECT similarity('ГРЕЧКА ВАРЁНАЯ', 'гречка варёная')::float8 AS \"Value\"").SingleAsync());
        Assert.True(await context.Database.SqlQueryRaw<double>(
            "SELECT word_similarity('гречк', 'ГРЕЧКА ВАРЁНАЯ')::float8 AS \"Value\"").SingleAsync() > 0.5);
        Assert.True(await context.Database.SqlQueryRaw<double>(
            "SELECT similarity('гречка', 'овсянка')::float8 AS \"Value\"").SingleAsync() < 0.3);
        Assert.Equal(7, await context.Database.SqlQueryRaw<int>(
            "SELECT array_length(show_trgm('Гречка'), 1) AS \"Value\"").SingleAsync());
    }

    [Fact]
    public async Task TestServer_RunsTheDebianImageFromCompose()
    {
        string image = PostgresTestServer.Image;
        await using TestDatabase database = new();
        await using NutriFlowDbContext context = database.CreateContext();
        string version = await context.Database.SqlQueryRaw<string>("SELECT version() AS \"Value\"").SingleAsync();

        Assert.Matches(@"^postgres:\d+\.\d+-(trixie|bookworm)$", image);
        Assert.StartsWith($"PostgreSQL {image["postgres:".Length..image.IndexOf('-')]} (Debian", version, StringComparison.Ordinal);
    }

    private static string Text(decimal value) => value.ToString(CultureInfo.InvariantCulture);
}
