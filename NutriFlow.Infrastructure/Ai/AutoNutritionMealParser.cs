using NutriFlow.Domain;

namespace NutriFlow.Infrastructure.Ai;

// foods the catalog does not know get an estimate right away and stay in the shared catalog, so the same food gives
// the same numbers next time, for every user. A failed estimate is not a failed description: the food stays in the
// calculation without nutrition
public sealed class AutoNutritionMealParser(
    IMealParser inner,
    ProductCatalog catalog,
    SavedDishStore dishes,
    INutritionEstimator estimator,
    int maximumEstimatedFoods) : IMealParser
{
    public const string SourceName = "Оценка AI";
    public const string SourceReference = ProductCatalog.EstimateReference;

    public async Task<MealDraft> ParseAsync(CaptureSession session, CancellationToken cancellationToken = default)
    {
        MealDraft draft = await inner.ParseAsync(session, cancellationToken);
        if (session.Purpose == MealSessionPurpose.Diary)
        {
            draft = DiaryDraftDefaults.Apply(draft);
        }

        try
        {
            await AddEstimatesAsync(catalog, dishes, estimator, draft, maximumEstimatedFoods, cancellationToken);
        }
        catch (Exception exception) when (exception is HttpRequestException or InvalidDataException or
            TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            // the screen offers to look for the nutrition again
        }

        return draft;
    }

    // one estimate is one request with a list of names, so the list is cut: the rest stays without nutrition and the
    // screen offers to look again, by when the first foods are already in the catalog
    public static async Task AddEstimatesAsync(ProductCatalog catalog, SavedDishStore dishes, INutritionEstimator estimator,
        MealDraft draft, int maximumFoods, CancellationToken cancellationToken)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(maximumFoods, 1);
        List<string> missing = [];
        foreach (string name in draft.Dishes.SelectMany(dish => dish.Ingredients).Select(ingredient => ingredient.ProductName)
                     .Distinct(StringComparer.CurrentCultureIgnoreCase))
        {
            if ((await catalog.FindByNameAsync(name, cancellationToken)).Count == 0 &&
                await dishes.FindByNameAsync(name, cancellationToken) is null)
            {
                missing.Add(name);
                if (missing.Count == maximumFoods)
                {
                    break;
                }
            }
        }

        if (missing.Count == 0)
        {
            return;
        }

        foreach (NutritionEstimate estimate in await estimator.EstimateAsync(missing, cancellationToken))
        {
            await catalog.AddEstimateAsync(new Product(estimate.Food, estimate.Per100Grams,
                new NutritionSource(NutritionSourceKind.ExternalService, DataQuality.Estimated, SourceName, SourceReference)), cancellationToken);
        }
    }
}

// the limits of a key are per model, so the reserve answers while the main model waits for its next minute
public sealed class ReserveMealParser(IMealParser main, IMealParser reserve) : IMealParser
{
    public async Task<MealDraft> ParseAsync(CaptureSession session, CancellationToken cancellationToken = default)
    {
        try
        {
            return await main.ParseAsync(session, cancellationToken);
        }
        catch (GroqRateLimitException)
        {
            return await reserve.ParseAsync(session, cancellationToken);
        }
    }
}

public sealed class ReserveNutritionEstimator(INutritionEstimator main, INutritionEstimator reserve) : INutritionEstimator
{
    public async Task<IReadOnlyList<NutritionEstimate>> EstimateAsync(IReadOnlyList<string> foods, CancellationToken cancellationToken = default)
    {
        try
        {
            return await main.EstimateAsync(foods, cancellationToken);
        }
        catch (GroqRateLimitException)
        {
            return await reserve.EstimateAsync(foods, cancellationToken);
        }
    }
}
