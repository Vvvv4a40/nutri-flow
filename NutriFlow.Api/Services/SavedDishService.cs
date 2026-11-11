using NutriFlow.Api.Contracts;
using NutriFlow.Domain;
using NutriFlow.Infrastructure;

namespace NutriFlow.Api.Services;

public sealed class SavedDishService(SavedDishStore savedDishStore, MealSessionStore sessionStore)
{
    public async Task<IReadOnlyList<SavedDishResponse>> GetSavedDishesAsync(
        CancellationToken cancellationToken = default)
    {
        return (await savedDishStore.ListAsync(cancellationToken))
            .Select(ResponseMapper.ToSavedDishResponse).ToArray();
    }

    public async Task<SavedDishDetailResponse?> FindSavedDishAsync(
        Guid id,
        CancellationToken cancellationToken = default)
    {
        StoredSavedDish? dish = await savedDishStore.FindAsync(id, cancellationToken);

        if (dish is null)
        {
            return null;
        }

        StoredMealSession session = await sessionStore.FindAsync(dish.SourceSessionId, cancellationToken)
            ?? throw new InvalidDataException("The saved dish's source session is missing.");

        if (session.Purpose != MealSessionPurpose.CreateDish || session.Status != MealSessionStatus.Confirmed)
        {
            throw new InvalidDataException("The saved dish's source session is invalid.");
        }

        return new SavedDishDetailResponse(
            ResponseMapper.ToSavedDishResponse(dish), MealPreviewDocument.Parse(session.PreviewJson).Dishes.Single());
    }
}
