using NutriFlow.Api.Configuration;
using NutriFlow.Api.Contracts;
using NutriFlow.Infrastructure;
using NutriFlow.Infrastructure.Accounts;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Api.Endpoints;

// the administration page: invite codes, reported products, barcode disagreements and actions on any product
internal static class AdminEndpoints
{
    private const int MaximumUses = 100;
    private const int MaximumLifetimeDays = 365;

    public static void MapAdminEndpoints(this WebApplication app)
    {
        RouteGroupBuilder admin = app.MapGroup("/api/admin")
            .WithTags("Administration")
            .RequireAuthorization(AccountsSetup.AdminPolicy);

        admin.MapPost("/invites", CreateInviteAsync)
            .WithName("CreateInvite")
            .WithSummary("Creates an invite code; the server picks a random code.")
            .Produces<InviteResponse>(StatusCodes.Status201Created)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status403Forbidden);

        admin.MapGet("/invites", ListInvitesAsync)
            .WithName("ListInvites")
            .WithSummary("Lists invite codes, newest first.")
            .Produces<IReadOnlyList<InviteResponse>>(StatusCodes.Status200OK)
            .ProducesProblem(StatusCodes.Status403Forbidden);

        admin.MapPost("/invites/{id:int}/disable", DisableInviteAsync)
            .WithName("DisableInvite")
            .WithSummary("Stops an invite code from being used again.")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesProblem(StatusCodes.Status403Forbidden)
            .ProducesProblem(StatusCodes.Status404NotFound);

        admin.MapGet("/catalog/review", ReviewCatalogAsync)
            .WithName("ReviewCatalog")
            .WithSummary("Lists reported or hidden products and barcode disagreements nobody has decided on.")
            .Produces<AdminCatalogReviewResponse>(StatusCodes.Status200OK)
            .ProducesProblem(StatusCodes.Status403Forbidden);

        admin.MapGet("/products", SearchProductsAsync)
            .WithName("SearchAdminProducts")
            .WithSummary("Finds shared products in every status by name, barcode or number.")
            .Produces<IReadOnlyList<AdminProductResponse>>(StatusCodes.Status200OK)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status403Forbidden);

        admin.MapPut("/products/{id:int}/status", SetProductStatusAsync)
            .WithName("SetProductStatus")
            .WithSummary("Restores (Active), hides (Hidden) or deletes (Deleted) a shared product.")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status403Forbidden)
            .ProducesProblem(StatusCodes.Status404NotFound)
            .ProducesProblem(StatusCodes.Status409Conflict)
            .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        admin.MapPost("/disagreements/{id:int}/resolve", ResolveDisagreementAsync)
            .WithName("ResolveDisagreement")
            .WithSummary("Marks a barcode disagreement as seen; the shared product stays as it is.")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesProblem(StatusCodes.Status403Forbidden)
            .ProducesProblem(StatusCodes.Status404NotFound);
    }

    private static async Task<IResult> ReviewCatalogAsync(
        ProductModerationStore moderation,
        CancellationToken cancellationToken)
    {
        IReadOnlyList<ModeratedProduct> reported = await moderation.ListReportedAsync(cancellationToken);
        IReadOnlyList<ModeratedDisagreement> disagreements = await moderation.ListDisagreementsAsync(cancellationToken);

        return Results.Ok(new AdminCatalogReviewResponse(
            reported.Select(Map).ToList(),
            disagreements.Select(disagreement => new AdminDisagreementResponse(
                disagreement.Id,
                Map(disagreement.Product),
                disagreement.SubmittedName,
                ResponseMapper.ToNutritionResponse(disagreement.Submitted),
                disagreement.CreatedAtUtc)).ToList()));
    }

    private static async Task<IResult> SearchProductsAsync(
        string? q,
        ProductModerationStore moderation,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(q))
        {
            return ApiProblems.Invalid("q", "Type a name, a barcode or a product number.");
        }

        try
        {
            IReadOnlyList<ModeratedProduct> products = await moderation.SearchAsync(q, cancellationToken);
            return Results.Ok(products.Select(Map).ToList());
        }
        catch (ArgumentException exception)
        {
            return ApiProblems.Invalid("q", exception.Message);
        }
    }

    private static async Task<IResult> SetProductStatusAsync(
        int id,
        SetProductStatusRequest? request,
        ProductModerationStore moderation,
        CancellationToken cancellationToken)
    {
        if (request?.Status is not { } text ||
            !Enum.TryParse(text, ignoreCase: false, out ProductStatus status) ||
            int.TryParse(text, out _) ||
            status is not (ProductStatus.Active or ProductStatus.Hidden or ProductStatus.Deleted))
        {
            return ApiProblems.Invalid("status", "The status must be Active, Hidden or Deleted.");
        }

        try
        {
            return await moderation.SetStatusAsync(id, status, cancellationToken)
                ? Results.NoContent()
                : ApiProblems.Problem(StatusCodes.Status404NotFound, "product_not_found", "Product not found.");
        }
        catch (ProductStatusConflictException)
        {
            return ApiProblems.Problem(
                StatusCodes.Status409Conflict,
                "product_status_conflict",
                "Another product holds the barcode or the name of this one.",
                "Штрихкод или название этого продукта уже заняты другим продуктом. Чтобы вернуть этот, сначала удалите тот.");
        }
    }

    private static async Task<IResult> ResolveDisagreementAsync(
        int id,
        ProductModerationStore moderation,
        CancellationToken cancellationToken)
    {
        return await moderation.ResolveDisagreementAsync(id, cancellationToken)
            ? Results.NoContent()
            : ApiProblems.Problem(StatusCodes.Status404NotFound, "not_found", "Disagreement not found.");
    }

    private static AdminProductResponse Map(ModeratedProduct product) => new(
        product.Id,
        product.Name,
        product.Barcode,
        product.Nutrition.Calories,
        product.Nutrition.ProteinGrams,
        product.Nutrition.FatGrams,
        product.Nutrition.CarbohydratesGrams,
        product.SourceKind.ToString(),
        product.Quality.ToString(),
        product.SourceName,
        product.Status.ToString(),
        product.WrongNutritionReports,
        product.NotFoodReports,
        product.DuplicateReports,
        product.LastReportAtUtc,
        product.UserCount,
        product.CreatedAtUtc);

    private static async Task<IResult> CreateInviteAsync(
        CreateInviteRequest? request,
        InviteStore invites,
        CancellationToken cancellationToken)
    {
        int maxUses = request?.MaxUses ?? 1;
        if (maxUses is < 1 or > MaximumUses)
        {
            return ApiProblems.Invalid("maxUses", $"An invite can be used from 1 to {MaximumUses} times.");
        }

        int days = request?.ExpiresInDays ?? 14;
        if (days is < 1 or > MaximumLifetimeDays)
        {
            return ApiProblems.Invalid("expiresInDays", $"An invite lives from 1 to {MaximumLifetimeDays} days.");
        }

        string? note = request?.Note;
        if (note is { Length: > 200 })
        {
            return ApiProblems.Invalid("note", "The note must be at most 200 characters.");
        }

        StoredInvite invite = await invites.CreateAsync(
            maxUses,
            DatabaseClock.UtcNow.AddDays(days),
            note,
            cancellationToken);

        return Results.Created($"/api/admin/invites/{invite.Id}", Map(invite));
    }

    private static async Task<IResult> ListInvitesAsync(
        InviteStore invites,
        CancellationToken cancellationToken)
    {
        IReadOnlyList<StoredInvite> list = await invites.ListAsync(cancellationToken);
        return Results.Ok(list.Select(Map).ToList());
    }

    private static async Task<IResult> DisableInviteAsync(
        int id,
        InviteStore invites,
        CancellationToken cancellationToken)
    {
        return await invites.DisableAsync(id, cancellationToken)
            ? Results.NoContent()
            : Results.NotFound();
    }

    // shown in groups of four, the way it is easiest to read out and type
    private static InviteResponse Map(StoredInvite invite)
    {
        string code = string.Join('-', invite.Code.Chunk(4).Select(chunk => new string(chunk)));

        return new InviteResponse(
            invite.Id,
            code,
            invite.MaxUses,
            invite.UsedCount,
            invite.ExpiresAtUtc,
            invite.Note,
            invite.IsDisabled,
            invite.CreatedAtUtc);
    }
}
