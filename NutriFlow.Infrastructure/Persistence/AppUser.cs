using Microsoft.AspNetCore.Identity;

namespace NutriFlow.Infrastructure.Persistence;

// the account: password hash, email confirmation, lockout and security stamp come from Identity
public sealed class AppUser : IdentityUser<Guid>
{
    public DateTimeOffset CreatedAtUtc { get; set; }
}
