namespace NutriFlow.Domain;

// one of several products a user can see under the same name, with what this user did with it
public sealed record ProductChoiceCandidate(
    int Id,
    bool IsPersonalVersion,
    DateTimeOffset? SelectedAtUtc,
    bool AddedByUser,
    DateTimeOffset? LastUsedAtUtc,
    DataQuality Quality,
    int UserCount);

// in a shared catalog one name often means several records with different numbers. Instead of asking every time,
// the calculation takes the first of this order and offers the others as "choose another product"
public static class ProductChooser
{
    public static IReadOnlyList<ProductChoiceCandidate> Order(IEnumerable<ProductChoiceCandidate> candidates)
    {
        ArgumentNullException.ThrowIfNull(candidates);

        return candidates
            .OrderByDescending(candidate => candidate.IsPersonalVersion)
            .ThenByDescending(candidate => candidate.SelectedAtUtc.HasValue)
            .ThenByDescending(candidate => candidate.SelectedAtUtc)
            .ThenByDescending(candidate => candidate.AddedByUser)
            .ThenByDescending(candidate => candidate.LastUsedAtUtc.HasValue)
            .ThenByDescending(candidate => candidate.LastUsedAtUtc)
            .ThenByDescending(candidate => DataQualityRank.Of(candidate.Quality))
            .ThenByDescending(candidate => candidate.UserCount)
            .ThenBy(candidate => candidate.Id)
            .ToArray();
    }
}

public static class DataQualityRank
{
    public static int Of(DataQuality quality) => quality switch
    {
        DataQuality.Exact => 3,
        DataQuality.Verified => 2,
        DataQuality.Estimated => 1,
        _ => 0
    };
}
