using NutriFlow.Api.Contracts;
using NutriFlow.Api.Services.Ai;
using NutriFlow.Domain;
using NutriFlow.Infrastructure;
using NutriFlow.Infrastructure.Ai;

namespace NutriFlow.Api.Services;

// changes to a calculation that need no new description: a line changed or removed by hand, and nutrition looked for
// again when the estimate failed while the description was parsed or a food became unknown later
public sealed class MealDraftEditService(
    MealSessionService sessionService,
    MealSessionStore sessions,
    ProductCatalog catalog,
    SavedDishStore dishes,
    INutritionEstimator estimator,
    AiQuotaSettings quotaSettings)
{
    public async Task<MealSessionResponse?> SetDishWeightAsync(
        Guid sessionId, string previewToken, int dishIndex, decimal grams, CancellationToken cancellationToken = default)
    {
        StoredMealSession? session = await sessions.FindAsync(sessionId, cancellationToken);
        if (session is null)
        {
            return null;
        }

        RequireDish(session, previewToken, dishIndex);
        return await sessionService.ChangeDraftAsync(sessionId,
            draft => DraftEdits.SetWeight(draft, dishIndex, grams),
            draft => DraftEdits.DescribeWeight(draft, dishIndex, grams),
            cancellationToken, previewToken);
    }

    public async Task<MealSessionResponse?> RemoveDishAsync(
        Guid sessionId, string previewToken, int dishIndex, CancellationToken cancellationToken = default)
    {
        StoredMealSession? session = await sessions.FindAsync(sessionId, cancellationToken);
        if (session is null)
        {
            return null;
        }

        RequireDish(session, previewToken, dishIndex);
        if (session.Draft.Dishes.Count == 1)
        {
            throw new MealDraftEditException("last_dish", "В расчёте должна остаться хотя бы одна строка.");
        }

        return await sessionService.ChangeDraftAsync(sessionId,
            draft => DraftEdits.Remove(draft, dishIndex),
            draft => DraftEdits.DescribeRemoval(draft, dishIndex),
            cancellationToken, previewToken);
    }

    // the line keeps its text; the chosen record goes first among its namesakes for this user, here and later
    public async Task<MealSessionResponse?> ChooseProductAsync(
        Guid sessionId, string previewToken, int dishIndex, int productId, CancellationToken cancellationToken = default)
    {
        StoredMealSession? session = await sessions.FindAsync(sessionId, cancellationToken);
        if (session is null)
        {
            return null;
        }

        RequireDish(session, previewToken, dishIndex);
        bool namesake = false;
        foreach (IngredientDraft ingredient in session.Draft.Dishes[dishIndex].Ingredients)
        {
            IReadOnlyList<StoredProduct> products =
                await catalog.FindStoredByNameAsync(ingredient.ProductName, cancellationToken);
            namesake |= products.Any(product => product.Id == productId);
        }

        if (!namesake || !await catalog.SelectAsync(productId, cancellationToken))
        {
            throw new MealDraftEditException("product_not_found",
                "Этого продукта нет среди вариантов строки. Обновите расчёт.");
        }

        return await sessionService.FindAsync(sessionId, cancellationToken);
    }

    public async Task<MealSessionResponse?> EstimateMissingAsync(
        Guid sessionId, CancellationToken cancellationToken = default)
    {
        StoredMealSession? session = await sessions.FindAsync(sessionId, cancellationToken);
        if (session is null)
        {
            return null;
        }

        try
        {
            await AutoNutritionMealParser.AddEstimatesAsync(catalog, dishes, estimator, session.Draft, quotaSettings.MaxEstimatedFoods, cancellationToken);
        }
        catch (InvalidDataException exception)
        {
            throw new MealParserResponseException(exception);
        }

        return await sessionService.FindAsync(sessionId, cancellationToken);
    }

    // the client names the version of the calculation it saw, so an index always means the line it showed
    private static void RequireDish(StoredMealSession session, string previewToken, int dishIndex)
    {
        if (session.Status == MealSessionStatus.Confirmed)
        {
            throw new InvalidOperationException("A confirmed meal session cannot be changed.");
        }

        if (!string.Equals(session.PreviewToken, previewToken, StringComparison.Ordinal))
        {
            throw new MealSessionConflictException(
                "The meal session changed. Review the current calculation before changing it.");
        }

        if (dishIndex < 0 || dishIndex >= session.Draft.Dishes.Count)
        {
            throw new MealDraftEditException("dish_not_found", "Этой строки в расчёте уже нет. Обновите расчёт.");
        }
    }
}

public sealed class MealDraftEditException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}
