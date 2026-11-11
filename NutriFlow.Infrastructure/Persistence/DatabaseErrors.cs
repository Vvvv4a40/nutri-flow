using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace NutriFlow.Infrastructure.Persistence;

internal static class DatabaseErrors
{
    // after this error PostgreSQL rejects every further command of the same transaction,
    // so a caller may query again only once that transaction has ended
    public static bool IsUniqueViolation(DbUpdateException exception) =>
        exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation };
}
