namespace NutriFlow.Api.Contracts;

public sealed record ProductResponse(
    string Name,
    decimal Calories,
    decimal ProteinGrams,
    decimal FatGrams,
    decimal CarbohydratesGrams,
    string SourceKind,
    string DataQuality,
    string SourceName,
    string? SourceReference,
    string? Barcode,
    // absent for a saved dish used as an ingredient: it is not a catalog product
    int? Id = null,
    // the user's own version of a barcode whose shared record has other numbers
    bool IsPersonalVersion = false,
    // typed or read from a label by somebody else; who it was is never shown
    bool AddedByOtherUser = false,
    // reports or the administrator took it out of the search; only those who added it still see it
    bool IsHidden = false);

public sealed record MyProductsResponse(
    IReadOnlyList<ProductResponse> Recent,
    IReadOnlyList<ProductResponse> Added);

public sealed record ProductReportRequest(string? Reason);
