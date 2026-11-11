using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using NutriFlow.Api.Services.Email;
using NutriFlow.Infrastructure.Accounts;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Api.Services.Accounts;

public enum RegistrationOutcome
{
    Accepted,
    InvalidInvite
}

public sealed class RegistrationService
{
    private readonly NutriFlowDbContext _dbContext;
    private readonly UserManager<AppUser> _users;
    private readonly InviteStore _invites;
    private readonly AdminEmails _adminEmails;
    private readonly AccountEmails _emails;

    public RegistrationService(
        NutriFlowDbContext dbContext,
        UserManager<AppUser> users,
        InviteStore invites,
        AdminEmails adminEmails,
        AccountEmails emails)
    {
        _dbContext = dbContext;
        _users = users;
        _invites = invites;
        _adminEmails = adminEmails;
        _emails = emails;
    }

    // the email and the password are already checked; the answer is the same whether the address
    // already has an account or not, and its owner learns which one from the email
    public async Task<RegistrationOutcome> RegisterAsync(
        string email,
        string password,
        string? inviteCode,
        CancellationToken cancellationToken)
    {
        await using IDbContextTransaction transaction =
            await _dbContext.Database.BeginTransactionAsync(cancellationToken);

        // the administrator has no code to give themselves, otherwise the first account could never appear;
        // a code is spent even for an existing address, so a second try with it does not reveal that address
        if (!_adminEmails.Contains(email) &&
            !await _invites.TryConsumeAsync(inviteCode, cancellationToken))
        {
            return RegistrationOutcome.InvalidInvite;
        }

        if (await _users.FindByEmailAsync(email) is not null)
        {
            // hashing takes as long as creating the account would, so the timing does not tell the two apart
            _users.PasswordHasher.HashPassword(new AppUser(), password);
            await transaction.CommitAsync(cancellationToken);
            _emails.SendAlreadyRegistered(email);
            return RegistrationOutcome.Accepted;
        }

        AppUser user = new()
        {
            Id = Guid.NewGuid(),
            UserName = email,
            Email = email,
            CreatedAtUtc = DatabaseClock.UtcNow
        };

        IdentityResult result;
        try
        {
            result = await _users.CreateAsync(user, password);
        }
        catch (DbUpdateException exception) when (DatabaseErrors.IsUniqueViolation(exception))
        {
            // a parallel registration took the address; SaveChanges rolled back to its savepoint,
            // so the transaction is still usable and keeps the spent code
            _dbContext.Entry(user).State = EntityState.Detached;
            await transaction.CommitAsync(cancellationToken);
            _emails.SendAlreadyRegistered(email);
            return RegistrationOutcome.Accepted;
        }

        if (!result.Succeeded)
        {
            if (result.Errors.Any(error => error.Code is "DuplicateEmail" or "DuplicateUserName"))
            {
                await transaction.CommitAsync(cancellationToken);
                _emails.SendAlreadyRegistered(email);
                return RegistrationOutcome.Accepted;
            }

            throw new InvalidOperationException(
                "The account was not created: " + string.Join(", ", result.Errors.Select(error => error.Code)));
        }

        string token = await _users.GenerateEmailConfirmationTokenAsync(user);
        await transaction.CommitAsync(cancellationToken);
        _emails.SendConfirmation(email, user.Id, token);
        return RegistrationOutcome.Accepted;
    }
}
