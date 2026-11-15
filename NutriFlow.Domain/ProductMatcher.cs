namespace NutriFlow.Domain;

// thresholds of "the same product"; the founder's decision of 15.11.2026, all of them are configuration
public sealed record ProductMatchSettings
{
    public decimal CaloriesPercent { get; init; } = 5m;
    public decimal CaloriesFloor { get; init; } = 2m;
    public decimal MacroPercent { get; init; } = 5m;
    public decimal MacroFloorGrams { get; init; } = 0.5m;
    public double NameSimilarity { get; init; } = 0.8;

    public void Validate()
    {
        if (CaloriesPercent is < 0 or > 100 || MacroPercent is < 0 or > 100 ||
            CaloriesFloor < 0 || MacroFloorGrams < 0 || NameSimilarity is <= 0 or > 1)
        {
            throw new ArgumentOutOfRangeException(nameof(ProductMatchSettings), "Product match thresholds are out of range.");
        }
    }
}

// what the catalog already holds, as the matcher needs it: a shared record that is active or hidden
public sealed record ProductMatchCandidate(
    int Id,
    string NameKey,
    string? Barcode,
    NutritionValues Nutrition,
    DataQuality SubmittedQuality,
    bool IsHidden = false);

public sealed record ProductSubmission(string NameKey, string? Barcode, NutritionValues Nutrition, DataQuality Quality);

public enum ProductMatchOutcome
{
    // the user gets the existing record; their own name becomes a personal alias
    UseExisting,
    // the barcode is taken by a record with other numbers: the shared one stays, the user gets their own version
    PersonalVersion,
    CreateNew,
    // an estimate gives way to exact or verified data under the same name
    Supersede
}

public sealed record ProductMatch(ProductMatchOutcome Outcome, int? ExistingId = null, bool AttachBarcode = false);

// decides whether a product someone adds is already in the shared catalog. The database only finds candidates
// with similar names; the decision is here, where every rule is covered by a test
public static class ProductMatcher
{
    public static ProductMatch Match(
        ProductSubmission submission,
        IEnumerable<ProductMatchCandidate> candidates,
        ProductMatchSettings settings)
    {
        ArgumentNullException.ThrowIfNull(submission);
        ArgumentNullException.ThrowIfNull(candidates);
        ArgumentNullException.ThrowIfNull(settings);

        ProductMatchCandidate[] all = candidates.ToArray();

        if (submission.Barcode is not null)
        {
            ProductMatchCandidate? sameBarcode = all.FirstOrDefault(candidate => candidate.Barcode == submission.Barcode);
            if (sameBarcode is not null)
            {
                return AreClose(submission.Nutrition, sameBarcode.Nutrition, settings)
                    ? new ProductMatch(ProductMatchOutcome.UseExisting, sameBarcode.Id)
                    : new ProductMatch(ProductMatchOutcome.PersonalVersion, sameBarcode.Id);
            }
        }

        ProductMatchCandidate[] namesakes = all
            .Where(candidate => !candidate.IsHidden &&
                                // two different barcodes are two different products, whatever the names say
                                (candidate.Barcode is null || submission.Barcode is null) &&
                                ProductNameKey.HaveSameNumbers(candidate.NameKey, submission.NameKey) &&
                                ProductNameSimilarity.Of(candidate.NameKey, submission.NameKey) >= settings.NameSimilarity)
            .ToArray();

        if (submission.Quality is DataQuality.Exact or DataQuality.Verified)
        {
            ProductMatchCandidate? estimate = namesakes
                .Where(candidate => candidate.NameKey == submission.NameKey &&
                                    candidate.SubmittedQuality == DataQuality.Estimated)
                .MinBy(candidate => candidate.Id);
            if (estimate is not null)
            {
                return new ProductMatch(ProductMatchOutcome.Supersede, estimate.Id);
            }
        }

        ProductMatchCandidate? close = namesakes
            .Where(candidate => AreClose(submission.Nutrition, candidate.Nutrition, settings))
            .OrderByDescending(candidate => ProductNameSimilarity.Of(candidate.NameKey, submission.NameKey))
            .ThenBy(candidate => candidate.Id)
            .FirstOrDefault();

        return close is null
            ? new ProductMatch(ProductMatchOutcome.CreateNew)
            : new ProductMatch(ProductMatchOutcome.UseExisting, close.Id,
                AttachBarcode: submission.Barcode is not null && close.Barcode is null);
    }

    public static bool AreClose(NutritionValues first, NutritionValues second, ProductMatchSettings settings)
    {
        ArgumentNullException.ThrowIfNull(first);
        ArgumentNullException.ThrowIfNull(second);
        ArgumentNullException.ThrowIfNull(settings);

        return Within(first.Calories, second.Calories, settings.CaloriesPercent, settings.CaloriesFloor) &&
               Within(first.ProteinGrams, second.ProteinGrams, settings.MacroPercent, settings.MacroFloorGrams) &&
               Within(first.FatGrams, second.FatGrams, settings.MacroPercent, settings.MacroFloorGrams) &&
               Within(first.CarbohydratesGrams, second.CarbohydratesGrams, settings.MacroPercent, settings.MacroFloorGrams);
    }

    // the percent is taken of the larger value, so the rule does not depend on which product came first
    private static bool Within(decimal first, decimal second, decimal percent, decimal floor)
    {
        decimal allowed = Math.Max(Math.Max(first, second) * percent / 100m, floor);
        return Math.Abs(first - second) <= allowed;
    }
}
