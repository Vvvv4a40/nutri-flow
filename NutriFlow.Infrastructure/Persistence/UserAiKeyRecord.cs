namespace NutriFlow.Infrastructure.Persistence;

internal sealed class UserAiKeyRecord
{
    public Guid UserId { get; set; }
    // ciphertext of the data protection keys, which live outside the database
    public string EncryptedKey { get; set; } = string.Empty;
    public string Last4 { get; set; } = string.Empty;
    public DateTimeOffset UpdatedAtUtc { get; set; }
}
