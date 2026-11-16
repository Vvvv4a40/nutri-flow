using NutriFlow.Infrastructure.Ai;

namespace NutriFlow.Api.Services.Ai;

// the stored key could not be decrypted, usually because the data protection keys were lost. The shared key is not
// used instead: the user chose their own key and should know it no longer works
public sealed class AiKeyUnreadableException()
    : Exception("The saved AI key of the user cannot be decrypted.");

// whose key serves the requests of this user: their own when they saved one, otherwise the shared one with limits.
// Read once per request
public sealed class AiAccess(UserAiKeyStore keys, UserAiKeyProtector protector)
{
    private Task<string?>? _personalKey;

    public Task<string?> GetPersonalKeyAsync(CancellationToken cancellationToken = default) =>
        _personalKey ??= LoadAsync(cancellationToken);

    private async Task<string?> LoadAsync(CancellationToken cancellationToken)
    {
        StoredUserAiKey? stored = await keys.FindAsync(cancellationToken);
        if (stored is null)
        {
            return null;
        }

        return protector.TryUnprotect(keys.OwnerId, stored.EncryptedKey) ?? throw new AiKeyUnreadableException();
    }
}
