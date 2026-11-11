using System.ComponentModel.DataAnnotations;

namespace NutriFlow.Api.Services.Accounts;

internal static class AccountRules
{
    public const int MinimumPasswordLength = 10;
    // long enough for any passphrase, short enough that hashing it stays cheap
    public const int MaximumPasswordLength = 256;
    public const int MaximumEmailLength = 256;

    private static readonly EmailAddressAttribute EmailAddress = new();

    public static string? NormalizeEmail(string? email)
    {
        string? trimmed = email?.Trim();

        return string.IsNullOrEmpty(trimmed) ||
               trimmed.Length > MaximumEmailLength ||
               !EmailAddress.IsValid(trimmed)
            ? null
            : trimmed;
    }

    public static string? DescribePasswordProblem(string? password)
    {
        if (string.IsNullOrEmpty(password) || password.Length < MinimumPasswordLength)
        {
            return $"Пароль должен быть не короче {MinimumPasswordLength} символов.";
        }

        return password.Length > MaximumPasswordLength
            ? $"Пароль должен быть не длиннее {MaximumPasswordLength} символов."
            : null;
    }
}
