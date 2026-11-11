using Microsoft.EntityFrameworkCore;
using NutriFlow.Infrastructure.Persistence;
using NutriFlow.Testing;

namespace NutriFlow.Infrastructure.Tests;

internal sealed class TestDatabase : IAsyncDisposable
{
    private readonly PostgresTestDatabase _database = new();

    public string ConnectionString => _database.ConnectionString;

    public NutriFlowDbContext CreateContext()
    {
        DbContextOptions<NutriFlowDbContext> options =
            new DbContextOptionsBuilder<NutriFlowDbContext>()
                .UseNpgsql(_database.ConnectionString)
                .Options;

        return new NutriFlowDbContext(options);
    }

    // the database is a copy of the migrated template, so this only confirms nothing is pending
    public async Task MigrateAsync()
    {
        await using NutriFlowDbContext context = CreateContext();
        await context.Database.MigrateAsync();
    }

    public ValueTask DisposeAsync() => _database.DisposeAsync();
}
