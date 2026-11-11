using System.Text.Json;
using NutriFlow.Api.Contracts;
using NutriFlow.Domain;

namespace NutriFlow.Api.Services;

internal static class MealSessionJson
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNameCaseInsensitive = true
    };
}

// the calculation of a session as it is stored and shown: questions for the user, problems found, and the dishes
public sealed record MealPreviewDocument(
    IReadOnlyList<string> ClarificationQuestions,
    IReadOnlyList<WorkflowIssueResponse> Issues,
    IReadOnlyList<DishPreviewResponse> Dishes)
{
    public static MealPreviewDocument Parse(string json)
    {
        try
        {
            using JsonDocument document = JsonDocument.Parse(json);
            MealPreviewValidator.Validate(document.RootElement);

            return document.RootElement.Deserialize<MealPreviewDocument>(MealSessionJson.Options)
                ?? throw new InvalidDataException("Stored meal preview is incomplete.");
        }
        catch (JsonException exception)
        {
            throw new InvalidDataException(
                "Stored meal preview JSON is invalid.",
                exception);
        }
    }
}

public sealed record MealEvaluation(
    MealPreviewDocument Document,
    string PreviewJson,
    string PreviewToken,
    MealSessionStatus Status,
    IReadOnlyList<MealEntry> Entries);
