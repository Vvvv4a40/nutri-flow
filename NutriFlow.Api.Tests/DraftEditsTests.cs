using NutriFlow.Api.Services;
using NutriFlow.Domain;

namespace NutriFlow.Api.Tests;

public sealed class DraftEditsTests
{
    private static IngredientDraft Ingredient(string name, decimal? grams, DataQuality quality = DataQuality.Exact) =>
        new(name, grams, grams is null ? DataQuality.Unknown : quality);

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ANewWeightOfAFoodOnItsOwnChangesTheWholeLine(bool useFraction)
    {
        PortionDraft portion = useFraction ? PortionDraft.FromFraction(1m) : new PortionDraft(200m, DataQuality.Estimated);
        DishDraft dish = new("Гречка", [Ingredient("Гречка", 200m, DataQuality.Estimated)], 200m, DataQuality.Estimated, [portion]);

        DishDraft result = DraftEdits.SetWeight(new MealDraft([dish], []), 0, 150m).Dishes[0];

        Assert.Equal(150m, result.Ingredients[0].WeightInGrams);
        Assert.Equal(DataQuality.Exact, result.Ingredients[0].WeightQuality);
        Assert.Equal(150m, result.FinalWeightInGrams);
        Assert.Equal(150m, Assert.Single(result.Portions).WeightInGrams);
    }

    [Fact]
    public void ANewWeightCanFillInAPlainFoodWithNoMeasurements()
    {
        DishDraft dish = new("Яблоко", [Ingredient("Яблоко", null)], null, DataQuality.Unknown, []);

        DishDraft result = DraftEdits.SetWeight(new MealDraft([dish], []), 0, 150m).Dishes[0];

        Assert.Equal(150m, Assert.Single(result.Ingredients).WeightInGrams);
        Assert.Equal(150m, result.FinalWeightInGrams);
        Assert.Equal(150m, Assert.Single(result.Portions).WeightInGrams);
    }

    [Theory]
    [InlineData(125, 0, "whole")]     // cooked weight differs from the original ingredient weight
    [InlineData(200, 50, "whole")]    // the discarded part of the ingredient is known
    [InlineData(200, 0, "fraction")]  // only part of the original batch was eaten
    [InlineData(200, 0, "weighed")]
    [InlineData(200, 0, "multiple")]
    public void ANewPortionOfASingleIngredientBatchDoesNotRewriteItsComposition(int finalGrams, int removedGrams, string portionType)
    {
        IngredientDraft ingredient = new("Курица", 200m, DataQuality.Exact, removedGrams, DataQuality.Exact);
        PortionDraft[] portions = portionType switch
        {
            "fraction" => [PortionDraft.FromFraction(0.5m)],
            "weighed" => [new PortionDraft(finalGrams / 2m)],
            "multiple" => [new PortionDraft(finalGrams / 2m), PortionDraft.FromFraction(0.5m)],
            _ => [new PortionDraft(finalGrams)]
        };
        DishDraft dish = new("Курица", [ingredient], finalGrams, DataQuality.Exact, portions);
        MealDraft draft = new([dish], []);

        DishDraft result = DraftEdits.SetWeight(draft, 0, 70m).Dishes[0];
        IngredientDraft updatedIngredient = Assert.Single(result.Ingredients);
        PortionDraft updatedPortion = Assert.Single(result.Portions);

        Assert.Equal(ingredient.ProductName, updatedIngredient.ProductName);
        Assert.Equal(ingredient.WeightInGrams, updatedIngredient.WeightInGrams);
        Assert.Equal(ingredient.RemovedWeightInGrams, updatedIngredient.RemovedWeightInGrams);
        Assert.Equal((decimal)finalGrams, result.FinalWeightInGrams);
        Assert.Equal(DataQuality.Exact, result.FinalWeightQuality);
        Assert.Equal(70m, updatedPortion.WeightInGrams);
        Assert.Null(updatedPortion.FractionOfDish);
        Assert.Contains("Состав и готовый вес не изменились", DraftEdits.DescribeWeight(draft, 0, 70m));
        Assert.Throws<ArgumentException>(() => DraftEdits.SetWeight(draft, 0, finalGrams + 1m));
    }

    [Fact]
    public void ANewPortionOfADishCannotBeLargerThanTheDish()
    {
        DishDraft dish = new("Суп", [Ingredient("Вода", 800m), Ingredient("Курица", 200m)], 900m, DataQuality.Exact, [new PortionDraft(300m)]);
        MealDraft draft = new([dish], []);

        Assert.Equal(400m, Assert.Single(DraftEdits.SetWeight(draft, 0, 400m).Dishes[0].Portions).WeightInGrams);
        Assert.Contains("больше всего блюда", Assert.Throws<ArgumentException>(() => DraftEdits.SetWeight(draft, 0, 1000m)).Message);
    }

    [Fact]
    public void ARemovedLineLeavesTheOthers()
    {
        MealDraft draft = new([
            new DishDraft("А", [Ingredient("А", 100m)], 100m, DataQuality.Exact, [new PortionDraft(100m)]),
            new DishDraft("Б", [Ingredient("Б", 100m)], 100m, DataQuality.Exact, [new PortionDraft(100m)])], []);

        Assert.Equal("Б", Assert.Single(DraftEdits.Remove(draft, 0).Dishes).Name);
    }
}
