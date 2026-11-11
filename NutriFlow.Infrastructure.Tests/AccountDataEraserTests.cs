using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Accounts;
using NutriFlow.Infrastructure.Persistence;
using NutriFlow.Testing;

namespace NutriFlow.Infrastructure.Tests;

public sealed class AccountDataEraserTests
{
    [Fact]
    public async Task DeleteAsync_WaitsForAConfirmationThatHoldsItsCalculation()
    {
        await using TestDatabase database = new();
        Guid sessionId;
        await using (NutriFlowDbContext setup = database.CreateContext())
        {
            StoredMealSession session = await new MealSessionStore(setup, TestUsers.OwnerId).CreateAsync(
                ["Рагу"],
                new MealDraft(
                    [new DishDraft("Рагу", [new IngredientDraft("Рагу", 100m)], 100m, DataQuality.Exact, [new PortionDraft(100m)])],
                    []),
                "{}",
                new string('a', 64),
                MealSessionStatus.ReadyForConfirmation,
                new DateOnly(2026, 11, 11));
            sessionId = session.Id;
        }

        // a confirmation locks its calculation first and only then inserts rows that reference the user
        await using NutriFlowDbContext confirmation = database.CreateContext();
        await using IDbContextTransaction transaction = await confirmation.Database.BeginTransactionAsync();
        await confirmation.Database.ExecuteSqlInterpolatedAsync(
            $"""SELECT 1 FROM "MealSessions" WHERE "Id" = {sessionId} FOR UPDATE""");

        await using NutriFlowDbContext eraserContext = database.CreateContext();
        Task<IReadOnlyList<string>?> deletion = new AccountDataEraser(eraserContext).DeleteAsync(TestUsers.OwnerId);
        await Task.Delay(300);
        Assert.False(deletion.IsCompleted);

        // with the user locked first this insert would wait for the deletion while the deletion waits for the
        // calculation: PostgreSQL would abort one of them as a deadlock
        await confirmation.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "DailyGoals" ("UserId", "Date", "Calories", "ProteinGrams", "FatGrams", "CarbohydratesGrams")
            VALUES ({TestUsers.OwnerId}, {new DateOnly(2026, 11, 11)}, 2000, 100, 70, 250)
            """);
        await transaction.CommitAsync();

        Assert.NotNull(await deletion.WaitAsync(TimeSpan.FromSeconds(10)));
        await using NutriFlowDbContext check = database.CreateContext();
        Assert.False(await check.Users.AnyAsync(user => user.Id == TestUsers.OwnerId));
        Assert.Equal(0, await CountAsync(check, "MealSessions"));
        Assert.Equal(0, await CountAsync(check, "DailyGoals"));
    }

    [Fact]
    public async Task DeleteAsync_LeavesOtherAccountsAndReportsAMissingOne()
    {
        await using TestDatabase database = new();
        await using NutriFlowDbContext context = database.CreateContext();
        Guid other = await TestUsers.AddAsync(context, Guid.NewGuid());
        await context.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "DailyGoals" ("UserId", "Date", "Calories", "ProteinGrams", "FatGrams", "CarbohydratesGrams")
            VALUES ({other}, {new DateOnly(2026, 11, 11)}, 2000, 100, 70, 250)
            """);

        Assert.NotNull(await new AccountDataEraser(context).DeleteAsync(TestUsers.OwnerId));
        Assert.Null(await new AccountDataEraser(context).DeleteAsync(TestUsers.OwnerId));

        Assert.True(await context.Users.AnyAsync(user => user.Id == other));
        Assert.Equal(1, await CountAsync(context, "DailyGoals"));
    }

    // the table names are fixed in this file; only they reach the query text
    private static Task<int> CountAsync(NutriFlowDbContext context, string table) => table switch
    {
        "MealSessions" => context.Database.SqlQuery<int>($"""SELECT COUNT(*)::int AS "Value" FROM "MealSessions" """).SingleAsync(),
        "DailyGoals" => context.Database.SqlQuery<int>($"""SELECT COUNT(*)::int AS "Value" FROM "DailyGoals" """).SingleAsync(),
        _ => throw new ArgumentOutOfRangeException(nameof(table))
    };
}
