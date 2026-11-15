namespace NutriFlow.Domain.Tests;

public sealed class ProductMatcherTests
{
    private static readonly ProductMatchSettings Settings = new();

    public static TheoryData<string, ProductSubmission, ProductMatchCandidate[], ProductMatch> Rules => new()
    {
        {
            "same barcode, close numbers: the existing record",
            Submit("творог 5 процентов", 123, barcode: "4601234567893"),
            [Existing(1, "Творог 5%", 121, barcode: "4601234567893")],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1)
        },
        {
            "same barcode, other numbers: a personal version",
            Submit("Творог 5%", 160, barcode: "4601234567893"),
            [Existing(1, "Творог 5%", 121, barcode: "4601234567893")],
            new ProductMatch(ProductMatchOutcome.PersonalVersion, 1)
        },
        {
            "same barcode on a hidden record still decides",
            Submit("Творог", 121, barcode: "4601234567893"),
            [Existing(1, "Творог 5%", 121, barcode: "4601234567893", hidden: true)],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1)
        },
        {
            "different barcodes are never merged",
            Submit("Творог 5%", 121, barcode: "4601234567893"),
            [Existing(1, "Творог 5%", 121, barcode: "4600000000003")],
            new ProductMatch(ProductMatchOutcome.CreateNew)
        },
        {
            "barcode only on the new one, similar name, close numbers: merged and the barcode is added",
            Submit("Творог 5%", 122, barcode: "4601234567893"),
            [Existing(1, "творог 5 процентов", 121)],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1, AttachBarcode: true)
        },
        {
            "barcode only on the existing one, similar name, close numbers: merged",
            Submit("Творог 5%", 122),
            [Existing(1, "Творог 5%", 121, barcode: "4601234567893")],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1)
        },
        {
            "same name and close numbers",
            Submit("Гречка варёная", 112, protein: 4.1m, fat: 1.1m, carbohydrates: 21.5m),
            [Existing(1, "гречка вареная", 110, protein: 4m, fat: 1m, carbohydrates: 21m)],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1)
        },
        {
            "word order does not matter",
            Submit("варёная гречка", 110),
            [Existing(1, "Гречка варёная", 110)],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1)
        },
        {
            "a typo is similar enough",
            Submit("Гречка варенная", 110),
            [Existing(1, "Гречка варёная", 110)],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1)
        },
        {
            "different numbers in the name",
            Submit("Творог 9%", 121),
            [Existing(1, "Творог 5%", 121)],
            new ProductMatch(ProductMatchOutcome.CreateNew)
        },
        {
            "similar name, numbers too far apart",
            Submit("Творог 5%", 160),
            [Existing(1, "Творог 5%", 121)],
            new ProductMatch(ProductMatchOutcome.CreateNew)
        },
        {
            "names too different even with equal numbers",
            Submit("Рис бурый варёный", 112),
            [Existing(1, "Рис белый варёный", 112)],
            new ProductMatch(ProductMatchOutcome.CreateNew)
        },
        {
            "a hidden record does not absorb a new one by name",
            Submit("Творог 5%", 121),
            [Existing(1, "Творог 5%", 121, hidden: true)],
            new ProductMatch(ProductMatchOutcome.CreateNew)
        },
        {
            "exact data under the name of an estimate replace it",
            Submit("Гречка варёная", 110, quality: DataQuality.Exact),
            [Existing(1, "Гречка варёная", 110, quality: DataQuality.Estimated)],
            new ProductMatch(ProductMatchOutcome.Supersede, 1)
        },
        {
            "verified data replace an estimate too",
            Submit("Гречка варёная", 130, quality: DataQuality.Verified),
            [Existing(1, "Гречка варёная", 110, quality: DataQuality.Estimated)],
            new ProductMatch(ProductMatchOutcome.Supersede, 1)
        },
        {
            "another estimate does not replace an estimate",
            Submit("Гречка варёная", 111, quality: DataQuality.Estimated),
            [Existing(1, "Гречка варёная", 110, quality: DataQuality.Estimated)],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1)
        },
        {
            "an estimate is replaced only under the same key, not a similar one",
            Submit("Гречка варенная", 110, quality: DataQuality.Exact),
            [Existing(1, "Гречка варёная", 110, quality: DataQuality.Estimated)],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1)
        },
        {
            "the most similar of several close records, then the oldest",
            Submit("Гречка варёная", 110),
            [Existing(3, "Гречка варенная", 110), Existing(2, "гречка вареная", 111), Existing(1, "Гречка варёная!", 109)],
            new ProductMatch(ProductMatchOutcome.UseExisting, 1)
        },
        {
            "an empty catalog",
            Submit("Гречка варёная", 110),
            [],
            new ProductMatch(ProductMatchOutcome.CreateNew)
        }
    };

    [Theory]
    [MemberData(nameof(Rules))]
    public void DecidesWhetherAProductIsAlreadyThere(
        string rule, ProductSubmission submission, ProductMatchCandidate[] candidates, ProductMatch expected)
    {
        Assert.False(string.IsNullOrEmpty(rule));
        Assert.Equal(expected, ProductMatcher.Match(submission, candidates, Settings));
    }

    [Theory]
    // calories: 5 % of the larger value, but at least 2 kcal
    [InlineData(110, 112, true)]
    [InlineData(121, 127, true)]
    [InlineData(121, 128, false)]
    [InlineData(15, 16, true)]
    [InlineData(15, 17, true)]
    [InlineData(15, 18, false)]
    [InlineData(0, 2, true)]
    [InlineData(500, 525, true)]
    [InlineData(500, 527, false)]
    public void CaloriesAreCloseWithinFivePercentOrTwoKilocalories(double first, double second, bool close)
    {
        Assert.Equal(close, ProductMatcher.AreClose(
            new NutritionValues((decimal)first, 5m, 5m, 5m), new NutritionValues((decimal)second, 5m, 5m, 5m), Settings));
    }

    [Theory]
    // each macro: 5 % of the larger value, but at least 0.5 g
    [InlineData(0.3, 0.8, true)]
    [InlineData(0.3, 0.9, false)]
    [InlineData(20, 21, true)]
    [InlineData(20, 21.1, false)]
    public void MacrosAreCloseWithinFivePercentOrHalfAGram(double first, double second, bool close)
    {
        foreach (int macro in new[] { 0, 1, 2 })
        {
            NutritionValues a = Macro(macro, (decimal)first);
            NutritionValues b = Macro(macro, (decimal)second);
            Assert.Equal(close, ProductMatcher.AreClose(a, b, Settings));
        }
    }

    [Fact]
    public void ThresholdsComeFromSettings()
    {
        ProductMatchSettings strict = new() { CaloriesPercent = 1m, CaloriesFloor = 0m };
        NutritionValues first = new(110m, 4m, 1m, 21m);
        NutritionValues second = new(112m, 4m, 1m, 21m);

        Assert.True(ProductMatcher.AreClose(first, second, Settings));
        Assert.False(ProductMatcher.AreClose(first, second, strict));
        Assert.Throws<ArgumentOutOfRangeException>(() => new ProductMatchSettings { NameSimilarity = 0 }.Validate());
    }

    private static NutritionValues Macro(int macro, decimal grams) => macro switch
    {
        0 => new NutritionValues(100m, grams, 1m, 1m),
        1 => new NutritionValues(100m, 1m, grams, 1m),
        _ => new NutritionValues(100m, 1m, 1m, grams)
    };

    private static ProductSubmission Submit(string name, decimal calories, decimal protein = 10m, decimal fat = 5m,
        decimal carbohydrates = 3m, string? barcode = null, DataQuality quality = DataQuality.Exact) =>
        new(ProductNameKey.Create(name), barcode, new NutritionValues(calories, protein, fat, carbohydrates), quality);

    private static ProductMatchCandidate Existing(int id, string name, decimal calories, decimal protein = 10m,
        decimal fat = 5m, decimal carbohydrates = 3m, string? barcode = null, DataQuality quality = DataQuality.Exact,
        bool hidden = false) =>
        new(id, ProductNameKey.Create(name), barcode, new NutritionValues(calories, protein, fat, carbohydrates), quality,
            hidden);
}
