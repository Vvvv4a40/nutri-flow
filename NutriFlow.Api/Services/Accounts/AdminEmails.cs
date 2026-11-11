namespace NutriFlow.Api.Services.Accounts;

// the administrator is whoever owns an address from Admin:Emails; the list lives outside git
// (user-secrets in development, an environment variable on the server)
public sealed class AdminEmails
{
    private readonly HashSet<string> _emails;

    public AdminEmails(IEnumerable<string> emails)
    {
        _emails = emails
            .Where(email => !string.IsNullOrWhiteSpace(email))
            .Select(email => email.Trim())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    public bool Contains(string? email) => email is not null && _emails.Contains(email.Trim());
}
