using NutriFlow.Api.Contracts;
using NutriFlow.Domain;
using NutriFlow.Infrastructure;

namespace NutriFlow.Api.Services;

public sealed class DailyDiaryService(DailyDiaryStore diaryStore)
{
    public async Task SetDailyGoalAsync(
        DateOnly date,
        SetDailyGoalRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        DailyGoal goal = new DailyGoal(new NutritionValues(
            request.Calories,
            request.ProteinGrams,
            request.FatGrams,
            request.CarbohydratesGrams));

        await diaryStore.SetGoalAsync(date, goal, cancellationToken);
    }

    public Task<DailyProgressResponse> GetDailyProgressAsync(
        DateOnly date,
        CancellationToken cancellationToken = default)
    {
        return GetDailyProgressAsync(date, carryGoalOver: false, cancellationToken);
    }

    // with carryGoalOver a day without its own goal takes the last one set before it, as the web app shows the diary;
    // the api and the android diary keep a goal to its own date
    public async Task<DailyProgressResponse> GetDailyProgressAsync(
        DateOnly date,
        bool carryGoalOver,
        CancellationToken cancellationToken = default)
    {
        DailyGoal? goal = carryGoalOver
            ? await diaryStore.FindGoalInEffectAsync(date, cancellationToken)
            : await diaryStore.FindGoalAsync(date, cancellationToken);
        IReadOnlyList<StoredMealEntry> storedEntries = await diaryStore.GetStoredEntriesAsync(
            date,
            cancellationToken);
        MealEntry[] entries = storedEntries.Select(entry => entry.Entry).ToArray();
        DailyProgress? progress = goal is null ? null : new DailyProgress(goal, entries);
        NutritionValues consumed = progress?.CalculateConsumedNutrition() ?? SumNutrition(entries);
        NutritionValues? remaining = null;
        NutritionValues? exceeded = null;

        if (progress is not null)
        {
            remaining = progress.CalculateRemainingNutrition();
            exceeded = progress.CalculateExceededNutrition();
        }

        return new DailyProgressResponse(
            date,
            goal is null ? null : ResponseMapper.ToNutritionResponse(goal.TargetNutrition),
            ResponseMapper.ToNutritionResponse(consumed),
            remaining is null ? null : ResponseMapper.ToNutritionResponse(remaining),
            exceeded is null ? null : ResponseMapper.ToNutritionResponse(exceeded),
            storedEntries.Select(ResponseMapper.ToMealEntryResponse).ToArray());
    }

    private static NutritionValues SumNutrition(
        IReadOnlyList<MealEntry> entries)
    {
        NutritionValues total = new NutritionValues(0m, 0m, 0m, 0m);

        foreach (MealEntry entry in entries)
        {
            total = total.Add(entry.Nutrition);
        }

        return total;
    }
}
