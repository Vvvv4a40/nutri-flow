using System.Globalization;
using NutriFlow.Domain;

namespace NutriFlow.Api.Services;

// a change of one line of the calculation made by hand, without another request to the model
public static class DraftEdits
{
    public static MealDraft SetWeight(MealDraft draft, int dishIndex, decimal grams)
    {
        ArgumentNullException.ThrowIfNull(draft);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(grams);
        DishDraft dish = draft.Dishes[dishIndex];
        DishDraft changed;
        if (dish.Ingredients is [{ } only] && IsWholeFood(dish, only))
        {
            // A plain food eaten whole has only one weight to correct. A batch can have one ingredient too.
            IngredientDraft ingredient = new(only.ProductName, grams, DataQuality.Exact);
            changed = new DishDraft(dish.Name, [ingredient], grams, DataQuality.Exact, [new PortionDraft(grams)]);
        }
        else
        {
            if (dish.FinalWeightInGrams is { } final && grams > final)
            {
                throw new ArgumentException($"Это больше всего блюда: в нём {final:0.##} г. Уточните состав текстом ниже.");
            }

            // A portion can reach the full dish weight and still be a serving of the same batch.
            changed = new DishDraft(dish.Name, dish.Ingredients, dish.FinalWeightInGrams, dish.FinalWeightQuality,
                [new PortionDraft(grams)], preserveComposition: true);
        }

        return new MealDraft(draft.Dishes.Select((item, index) => index == dishIndex ? changed : item).ToArray(), draft.ClarificationQuestions);
    }

    private static bool IsWholeFood(DishDraft dish, IngredientDraft ingredient)
    {
        if (dish.PreserveComposition || ingredient.RemovedWeightInGrams != 0m || ingredient.RemovedWeightQuality != DataQuality.Exact ||
            (ingredient.WeightInGrams is { } raw && dish.FinalWeightInGrams is { } final && raw != final))
        {
            return false;
        }

        decimal? wholeWeight = dish.FinalWeightInGrams ?? ingredient.WeightInGrams;
        return dish.Portions switch
        {
            [] => true,
            [{ FractionOfDish: 1m }] => true,
            [{ WeightInGrams: { } portionWeight }] => wholeWeight is null || portionWeight == wholeWeight,
            _ => false
        };
    }

    public static MealDraft Remove(MealDraft draft, int dishIndex)
    {
        ArgumentNullException.ThrowIfNull(draft);
        return new MealDraft(draft.Dishes.Where((_, index) => index != dishIndex).ToArray(), draft.ClarificationQuestions);
    }

    // the note joins the messages, so the next parse of all messages keeps the change
    public static string DescribeWeight(MealDraft draft, int dishIndex, decimal grams)
    {
        DishDraft dish = draft.Dishes[dishIndex];
        string weight = grams.ToString("G29", CultureInfo.InvariantCulture);
        return dish.Ingredients is [{ } only] && IsWholeFood(dish, only)
            ? $"Исправлено вручную: «{dish.Name}» — {weight} г."
            : $"Исправлено вручную: съеденная порция «{dish.Name}» — {weight} г. Состав и готовый вес не изменились.";
    }

    public static string DescribeRemoval(MealDraft draft, int dishIndex) =>
        $"Исправлено вручную: «{draft.Dishes[dishIndex].Name}» не ели, убрать.";
}
