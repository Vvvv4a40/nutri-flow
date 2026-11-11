using System.Security.Cryptography;
using System.Text.Json;
using NutriFlow.Api.Contracts;
using NutriFlow.Domain;
using NutriFlow.Infrastructure;

namespace NutriFlow.Api.Services;

// turns a parsed draft into the calculation the user reviews: picks a catalog product for every ingredient, counts
// nutrition on decimals, takes the worst data quality of the inputs, and signs the result with a version token
public sealed class MealPreviewBuilder(LocalProductCatalog catalog, SavedDishStore savedDishStore)
{
    public async Task<MealEvaluation> EvaluateAsync(
        MealDraft draft,
        IReadOnlyList<string> messages,
        CancellationToken cancellationToken,
        MealSessionPurpose purpose)
    {
        List<WorkflowIssueResponse> issues = new List<WorkflowIssueResponse>();
        List<DishPreviewResponse> dishPreviews = new List<DishPreviewResponse>();
        List<MealEntry> entries = new List<MealEntry>();
        Dictionary<string, ProductSelection> productSelections = new(StringComparer.Ordinal);
        bool hasMissingFacts = draft.RequiresClarification;
        bool hasProductIssue = false;

        if (purpose == MealSessionPurpose.CreateDish && draft.Dishes.Count != 1)
        {
            hasMissingFacts = true;
            issues.Add(new WorkflowIssueResponse(
                "single_dish_required",
                draft.Dishes[0].Name,
                null,
                "Describe one named dish to save its composition."));
        }

        foreach (DishDraft dish in draft.Dishes)
        {
            List<IngredientPreviewResponse> ingredientPreviews =
                new List<IngredientPreviewResponse>();
            List<DishIngredient> resolvedIngredients =
                new List<DishIngredient>();
            List<DataQuality> ingredientNutritionQualities =
                new List<DataQuality>();
            bool ingredientsCanBeCalculated = true;

            foreach (IngredientDraft ingredient in dish.Ingredients)
            {
                string productKey = ingredient.ProductName.Trim().Normalize().ToUpperInvariant();
                if (!productSelections.TryGetValue(productKey, out ProductSelection? selection))
                {
                    selection = await ResolveProductAsync(ingredient.ProductName, cancellationToken);
                    productSelections.Add(productKey, selection);
                }

                if (selection.Product is null)
                {
                    hasProductIssue = true;
                    ingredientsCanBeCalculated = false;
                    issues.Add(new WorkflowIssueResponse(
                        selection.IsAmbiguous
                            ? "product_ambiguous"
                            : "product_not_found",
                        dish.Name,
                        ingredient.ProductName,
                        selection.IsAmbiguous
                            ? "Several equally reliable products have different nutrition values."
                            : "The product is not available in the local catalog."));
                }

                if (ingredient.WeightInGrams is null)
                {
                    hasMissingFacts = true;
                    ingredientsCanBeCalculated = false;
                    issues.Add(new WorkflowIssueResponse(
                        "ingredient_weight_missing",
                        dish.Name,
                        ingredient.ProductName,
                        "The ingredient weight is required for calculation."));
                }

                if (ingredient.RemovedWeightInGrams is null)
                {
                    hasMissingFacts = true;
                    ingredientsCanBeCalculated = false;
                    issues.Add(new WorkflowIssueResponse(
                        "removed_weight_missing",
                        dish.Name,
                        ingredient.ProductName,
                        "The removed ingredient weight is required for calculation."));
                }

                NutritionValues? ingredientNutrition = null;

                if (selection.Product is not null &&
                    ingredient.WeightInGrams is not null &&
                    ingredient.RemovedWeightInGrams is not null)
                {
                    DishIngredient resolvedIngredient = new DishIngredient(
                        selection.Product,
                        ingredient.WeightInGrams.Value,
                        ingredient.RemovedWeightInGrams.Value);
                    resolvedIngredients.Add(resolvedIngredient);
                    ingredientNutritionQualities.Add(WorstQuality(
                        [
                            selection.Product.Source.Quality,
                            ingredient.WeightQuality,
                            ingredient.RemovedWeightQuality
                        ]));
                    ingredientNutrition = resolvedIngredient.CalculateNutrition();
                }

                ingredientPreviews.Add(new IngredientPreviewResponse(
                    ingredient.ProductName,
                    ingredient.WeightInGrams,
                    ingredient.WeightQuality.ToString(),
                    ingredient.RemovedWeightInGrams,
                    ingredient.RemovedWeightQuality.ToString(),
                    ingredient.IncludedWeightInGrams,
                    selection.Product is null
                        ? null
                        : ResponseMapper.ToProductResponse(selection.Product, selection.ProductId),
                    ingredientNutrition is null
                        ? null
                        : ResponseMapper.ToNutritionResponse(ingredientNutrition)));
            }

            if (dish.FinalWeightInGrams is null)
            {
                hasMissingFacts = true;
                issues.Add(new WorkflowIssueResponse(
                    "final_weight_missing",
                    dish.Name,
                    null,
                    "The final dish weight is required for portion calculation."));
            }

            if (purpose == MealSessionPurpose.Diary && dish.Portions.Count == 0)
            {
                hasMissingFacts = true;
                issues.Add(new WorkflowIssueResponse(
                    "portion_missing",
                    dish.Name,
                    null,
                    "At least one eaten portion is required before confirmation."));
            }

            NutritionValues? totalNutrition = null;
            DataQuality? totalNutritionQuality = null;
            NutritionValues? nutritionPer100Grams = null;
            DataQuality? nutritionPer100GramsQuality = null;
            List<PortionPreviewResponse> portionPreviews =
                new List<PortionPreviewResponse>();

            DishBatch? batch = null;

            if (ingredientsCanBeCalculated)
            {
                totalNutrition = SumNutrition(resolvedIngredients);
                totalNutritionQuality = WorstQuality(
                    ingredientNutritionQualities);

                if (dish.FinalWeightInGrams is not null)
                {
                    batch = new DishBatch(
                        dish.Name,
                        resolvedIngredients,
                        dish.FinalWeightInGrams.Value);
                    nutritionPer100Grams = batch.CalculateNutritionPer100Grams();
                    nutritionPer100GramsQuality = WorstQuality(
                        totalNutritionQuality.Value,
                        dish.FinalWeightQuality);

                    if (purpose == MealSessionPurpose.CreateDish)
                    {
                        try
                        {
                            string normalizedDishName = dish.Name.Trim().Normalize();

                            if (normalizedDishName.ToUpperInvariant().Length > 200)
                            {
                                throw new ArgumentException("The normalized dish name is too long.");
                            }

                            _ = new Product(normalizedDishName, nutritionPer100Grams,
                                new NutritionSource(NutritionSourceKind.SavedDish,
                                    nutritionPer100GramsQuality.Value, "Saved NutriFlow dish", "saved-dish:preview"));
                        }
                        catch (ArgumentException)
                        {
                            hasMissingFacts = true;
                            issues.Add(new WorkflowIssueResponse("saved_dish_invalid", dish.Name, null,
                                "Check the dish name and final weight: the calculated nutrition exceeds product limits."));
                        }
                    }
                }
            }

            for (int portionIndex = 0;
                 purpose == MealSessionPurpose.Diary && portionIndex < dish.Portions.Count;
                 portionIndex++)
            {
                PortionDraft portion = dish.Portions[portionIndex];
                decimal? portionWeight = dish.FinalWeightInGrams is null
                    ? portion.WeightInGrams
                    : portion.ResolveWeightInGrams(
                        dish.FinalWeightInGrams.Value);
                NutritionValues? portionNutrition = batch is null ||
                                                    portionWeight is null
                    ? null
                    : batch.CalculatePortionNutrition(portionWeight.Value);
                DataQuality? portionNutritionQuality = portionNutrition is null
                    ? null
                    : portion.FractionOfDish is not null
                        ? WorstQuality(
                            totalNutritionQuality!.Value,
                            portion.WeightQuality)
                        : WorstQuality(
                            nutritionPer100GramsQuality!.Value,
                            portion.WeightQuality);
                portionPreviews.Add(new PortionPreviewResponse(
                    portionWeight,
                    portion.FractionOfDish,
                    portion.WeightQuality.ToString(),
                    portionNutrition is null
                        ? null
                        : ResponseMapper.ToNutritionResponse(portionNutrition),
                    portionNutritionQuality?.ToString()));

                if (portionNutrition is not null)
                {
                    string entryName = dish.Portions.Count == 1
                        ? dish.Name
                        : $"{dish.Name} — порция {portionIndex + 1}";
                    entries.Add(new MealEntry(
                        entryName,
                        portionWeight!.Value,
                        portionNutrition,
                        WorstQuality(
                            ingredientNutritionQualities
                                .Append(dish.FinalWeightQuality)
                                .Append(portion.WeightQuality))));
                }
            }

            dishPreviews.Add(new DishPreviewResponse(
                dish.Name,
                dish.FinalWeightInGrams,
                dish.FinalWeightQuality.ToString(),
                totalNutrition is null ? null : ResponseMapper.ToNutritionResponse(totalNutrition),
                totalNutritionQuality?.ToString(),
                nutritionPer100Grams is null
                    ? null
                    : ResponseMapper.ToNutritionResponse(nutritionPer100Grams),
                nutritionPer100GramsQuality?.ToString(),
                ingredientPreviews,
                portionPreviews));
        }

        MealSessionStatus status = hasMissingFacts
            ? MealSessionStatus.NeedsClarification
            : hasProductIssue
                ? MealSessionStatus.NeedsProducts
                : MealSessionStatus.ReadyForConfirmation;
        MealPreviewDocument document = new MealPreviewDocument(
            draft.ClarificationQuestions.ToArray(),
            issues,
            dishPreviews);
        string previewJson = JsonSerializer.Serialize(
            document,
            MealSessionJson.Options);
        // новые сообщения меняют версию, даже если расчёт остался прежним
        object preview = purpose == MealSessionPurpose.Diary
            ? new { Messages = messages, Preview = document }
            : (object)new { Messages = messages, Preview = document, Purpose = purpose };
        string previewToken = Convert.ToHexString(
            SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(
                preview,
                MealSessionJson.Options)));

        return new MealEvaluation(
            document,
            previewJson,
            previewToken,
            status,
            entries);
    }

    private async Task<ProductSelection> ResolveProductAsync(
        string productName,
        CancellationToken cancellationToken)
    {
        IReadOnlyList<StoredProduct> storedMatches = await catalog.FindStoredByNameAsync(
            productName,
            cancellationToken);
        Product[] matches = storedMatches.Select(match => match.Product).ToArray();
        StoredSavedDish? savedDish = await savedDishStore.FindByNameAsync(productName, cancellationToken);

        if (savedDish is not null)
        {
            NutritionValues savedNutrition = savedDish.Product.NutritionPer100Grams;
            bool conflictingProduct = matches.Any(product =>
                product.NutritionPer100Grams.Calories != savedNutrition.Calories ||
                product.NutritionPer100Grams.ProteinGrams != savedNutrition.ProteinGrams ||
                product.NutritionPer100Grams.FatGrams != savedNutrition.FatGrams ||
                product.NutritionPer100Grams.CarbohydratesGrams != savedNutrition.CarbohydratesGrams);

            return conflictingProduct
                ? new ProductSelection(null, IsAmbiguous: true)
                : new ProductSelection(savedDish.Product, IsAmbiguous: false, ProductId: null);
        }

        if (matches.Length == 0)
        {
            return new ProductSelection(null, IsAmbiguous: false);
        }

        int bestQuality = matches.Max(product => QualityRank(
            product.Source.Quality));
        Product[] bestMatches = matches
            .Where(product => QualityRank(product.Source.Quality) == bestQuality)
            .ToArray();
        int distinctNutritionCount = bestMatches
            .Select(product => new
            {
                product.NutritionPer100Grams.Calories,
                product.NutritionPer100Grams.ProteinGrams,
                product.NutritionPer100Grams.FatGrams,
                product.NutritionPer100Grams.CarbohydratesGrams
            })
            .Distinct()
            .Count();

        if (distinctNutritionCount > 1)
        {
            return new ProductSelection(null, IsAmbiguous: true);
        }

        Product selected = bestMatches
            .OrderBy(product => SourceRank(product.Source.Kind))
            .ThenBy(product => product.Source.Name, StringComparer.Ordinal)
            .First();

        return new ProductSelection(selected, IsAmbiguous: false,
            storedMatches[Array.IndexOf(matches, selected)].Id);
    }

    private static NutritionValues SumNutrition(
        IReadOnlyList<DishIngredient> ingredients)
    {
        NutritionValues total = new NutritionValues(0m, 0m, 0m, 0m);

        foreach (DishIngredient ingredient in ingredients)
        {
            total = total.Add(ingredient.CalculateNutrition());
        }

        return total;
    }

    private static int QualityRank(DataQuality quality)
    {
        return quality switch
        {
            DataQuality.Exact => 3,
            DataQuality.Verified => 2,
            DataQuality.Estimated => 1,
            _ => 0
        };
    }

    private static DataQuality WorstQuality(
        DataQuality first,
        DataQuality second)
    {
        return QualityRank(first) <= QualityRank(second) ? first : second;
    }

    private static DataQuality WorstQuality(IEnumerable<DataQuality> qualities)
    {
        return qualities.Aggregate(WorstQuality);
    }

    private static int SourceRank(NutritionSourceKind kind)
    {
        return kind switch
        {
            NutritionSourceKind.LabelPhoto => 0,
            NutritionSourceKind.ManualInput => 1,
            NutritionSourceKind.NutriFlowCatalog => 2,
            NutritionSourceKind.WebPage => 3,
            NutritionSourceKind.ExternalService => 4,
            NutritionSourceKind.DishPhoto => 5,
            _ => 6
        };
    }

    private sealed record ProductSelection(Product? Product, bool IsAmbiguous, int? ProductId = null);
}
