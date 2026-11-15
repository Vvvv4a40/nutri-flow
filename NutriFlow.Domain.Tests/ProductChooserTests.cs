namespace NutriFlow.Domain.Tests;

public sealed class ProductChooserTests
{
    private static readonly DateTimeOffset Monday = new(2026, 11, 9, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset Friday = new(2026, 11, 13, 12, 0, 0, TimeSpan.Zero);

    public static TheoryData<string, ProductChoiceCandidate[], int> Rules => new()
    {
        { "a personal version beats everything", [Candidate(1, selected: Friday, added: true), Candidate(2, personal: true)], 2 },
        { "a product chosen by hand beats one added by the user", [Candidate(1, added: true), Candidate(2, selected: Monday)], 2 },
        { "the latest choice wins", [Candidate(1, selected: Monday), Candidate(2, selected: Friday)], 2 },
        { "added by the user beats used before", [Candidate(1, used: Friday), Candidate(2, added: true)], 2 },
        { "used before beats better quality", [Candidate(1, quality: DataQuality.Verified), Candidate(2, used: Monday)], 2 },
        { "used last wins among used", [Candidate(1, used: Monday), Candidate(2, used: Friday)], 2 },
        { "better quality wins among strangers", [Candidate(1, quality: DataQuality.Unknown), Candidate(2, quality: DataQuality.Estimated)], 2 },
        { "exact beats verified", [Candidate(1, quality: DataQuality.Verified), Candidate(2, quality: DataQuality.Exact)], 2 },
        { "then the one more people use", [Candidate(1, users: 1), Candidate(2, users: 4)], 2 },
        { "then the older record", [Candidate(2), Candidate(1)], 1 }
    };

    [Theory]
    [MemberData(nameof(Rules))]
    public void PicksOneOfSeveralNamesakes(string rule, ProductChoiceCandidate[] candidates, int expectedId)
    {
        Assert.False(string.IsNullOrEmpty(rule));
        Assert.Equal(expectedId, ProductChooser.Order(candidates)[0].Id);
        Assert.Equal(expectedId, ProductChooser.Order(candidates.Reverse())[0].Id);
    }

    [Theory]
    [InlineData(NutritionSourceKind.ManualInput, DataQuality.Exact, DataQuality.Unknown)]
    [InlineData(NutritionSourceKind.ManualInput, DataQuality.Estimated, DataQuality.Unknown)]
    [InlineData(NutritionSourceKind.LabelPhoto, DataQuality.Verified, DataQuality.Verified)]
    [InlineData(NutritionSourceKind.LabelPhoto, DataQuality.Exact, DataQuality.Verified)]
    [InlineData(NutritionSourceKind.LabelPhoto, DataQuality.Estimated, DataQuality.Estimated)]
    [InlineData(NutritionSourceKind.ExternalService, DataQuality.Estimated, DataQuality.Estimated)]
    [InlineData(NutritionSourceKind.NutriFlowCatalog, DataQuality.Verified, DataQuality.Verified)]
    public void OthersSeeAUserProductAsUnchecked(NutritionSourceKind kind, DataQuality submitted, DataQuality forOthers)
    {
        Assert.Equal(forOthers, SharedProductQuality.ForOthers(kind, submitted));
    }

    private static ProductChoiceCandidate Candidate(int id, bool personal = false, DateTimeOffset? selected = null,
        bool added = false, DateTimeOffset? used = null, DataQuality quality = DataQuality.Unknown, int users = 0) =>
        new(id, personal, selected, added, used, quality, users);
}
