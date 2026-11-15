namespace NutriFlow.Domain;

// the author knows how exact their numbers are; for everyone else a product typed by another user is unchecked,
// and one read from a label photo is verified at best. Otherwise somebody's "exact" would become exact in your diary
public static class SharedProductQuality
{
    public static DataQuality ForOthers(NutritionSourceKind kind, DataQuality submitted) => kind switch
    {
        NutritionSourceKind.ManualInput => DataQuality.Unknown,
        NutritionSourceKind.LabelPhoto => DataQualityRank.Of(submitted) < DataQualityRank.Of(DataQuality.Verified)
            ? submitted
            : DataQuality.Verified,
        _ => submitted
    };

    public static bool IsFromUser(NutritionSourceKind kind) =>
        kind is NutritionSourceKind.ManualInput or NutritionSourceKind.LabelPhoto;
}
