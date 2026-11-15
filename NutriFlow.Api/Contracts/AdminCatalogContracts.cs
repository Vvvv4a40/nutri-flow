namespace NutriFlow.Api.Contracts;

public sealed record AdminProductResponse(
    int Id,
    string Name,
    string? Barcode,
    decimal Calories,
    decimal ProteinGrams,
    decimal FatGrams,
    decimal CarbohydratesGrams,
    string SourceKind,
    string DataQuality,
    string SourceName,
    // Active, Hidden, Superseded or Deleted
    string Status,
    int WrongNutritionReports,
    int NotFoodReports,
    int DuplicateReports,
    DateTimeOffset? LastReportAtUtc,
    int UserCount,
    DateTimeOffset CreatedAtUtc);

public sealed record AdminDisagreementResponse(
    int Id,
    AdminProductResponse Product,
    string SubmittedName,
    NutritionResponse Submitted,
    DateTimeOffset CreatedAtUtc);

public sealed record AdminCatalogReviewResponse(
    IReadOnlyList<AdminProductResponse> Reported,
    IReadOnlyList<AdminDisagreementResponse> Disagreements);

public sealed record SetProductStatusRequest(string? Status);
