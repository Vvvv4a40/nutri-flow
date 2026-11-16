using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;

namespace NutriFlow.Api.Services.Ai;

// the user's own key is encrypted by data protection, whose keys live in their own folder (the dp-keys volume) and
// never in the database: a dump of the database alone does not reveal anyone's key. The purpose includes the user,
// so a ciphertext copied into another user's row does not decrypt there
public sealed class UserAiKeyProtector(IDataProtectionProvider provider)
{
    private const string Purpose = "NutriFlow.UserAiKey.v1";

    public string Protect(Guid userId, string apiKey)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(apiKey);

        return For(userId).Protect(apiKey);
    }

    // null when the keys that encrypted it are gone or the text was not encrypted for this user
    public string? TryUnprotect(Guid userId, string encryptedKey)
    {
        try
        {
            return For(userId).Unprotect(encryptedKey);
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    private IDataProtector For(Guid userId) =>
        provider.CreateProtector(Purpose, userId.ToString("D"));
}
