using NutriFlow.Api.Configuration;
using NutriFlow.Api.Contracts;
using NutriFlow.Infrastructure.Accounts;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Api.Endpoints;

// invite codes without a screen until the administration page arrives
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
    }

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
