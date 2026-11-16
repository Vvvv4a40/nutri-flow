using Microsoft.EntityFrameworkCore;
using NutriFlow.Infrastructure.Accounts;
using NutriFlow.Infrastructure.Ai;
using NutriFlow.Infrastructure.Persistence;
using NutriFlow.Testing;
using static NutriFlow.Infrastructure.Tests.CatalogTestKit;

namespace NutriFlow.Infrastructure.Tests;

public sealed class AiUsageStoreTests
{
    private static readonly DateOnly Day = new(2026, 11, 15);

    // a read of the count followed by an update would let every one of these through: they all read 4 before
    // anyone writes 5. The single conditional statement makes them queue on the row and recheck the count
    [Fact]
    public async Task ParallelRequestsOnTheLastAttempt_LetExactlyOneThrough()
    {
        await using TestDatabase database = new();

        for (int round = 0; round < 10; round++)
        {
            DateOnly day = Day.AddDays(round);
            await using (NutriFlowDbContext setup = database.CreateContext())
            {
                AiUsageStore store = new(setup, TestUsers.OwnerId);
                for (int spent = 0; spent < 4; spent++)
                {
                    Assert.NotNull(await store.TryConsumeAsync(day, AiUsageKind.Text, 5));
                }
            }

            int?[] results = await Task.WhenAll(Enumerable.Range(0, 10).Select(async _ =>
            {
                await using NutriFlowDbContext context = database.CreateContext();
                return await new AiUsageStore(context, TestUsers.OwnerId).TryConsumeAsync(day, AiUsageKind.Text, 5);
            }));

            Assert.Equal(5, Assert.Single(results, result => result is not null));
            Assert.Equal(5, await CountAsync(database, TestUsers.OwnerId, day, AiUsageKind.Text));
        }
    }

    // the first attempts of a day race on the insert of the row itself
    [Fact]
    public async Task ParallelFirstRequestsOfTheDay_NeverExceedTheLimit()
    {
        await using TestDatabase database = new();

        for (int round = 0; round < 10; round++)
        {
            DateOnly day = Day.AddDays(round);
            int?[] results = await Task.WhenAll(Enumerable.Range(0, 20).Select(async _ =>
            {
                await using NutriFlowDbContext context = database.CreateContext();
                return await new AiUsageStore(context, TestUsers.OwnerId).TryConsumeAsync(day, AiUsageKind.Photo, 3);
            }));

            Assert.Equal([1, 2, 3], results.OfType<int>().Order());
            Assert.Equal(3, await CountAsync(database, TestUsers.OwnerId, day, AiUsageKind.Photo));
        }
    }

    [Fact]
    public async Task Refund_GivesTheAttemptBackButNeverGoesBelowZero()
    {
        await using TestDatabase database = new();
        await using NutriFlowDbContext context = database.CreateContext();
        AiUsageStore store = new(context, TestUsers.OwnerId);

        Assert.Equal(1, await store.TryConsumeAsync(Day, AiUsageKind.Voice, 1));
        Assert.Null(await store.TryConsumeAsync(Day, AiUsageKind.Voice, 1));
        await store.RefundAsync(Day, AiUsageKind.Voice);
        Assert.Equal(1, await store.TryConsumeAsync(Day, AiUsageKind.Voice, 1));

        await store.RefundAsync(Day, AiUsageKind.Voice);
        await store.RefundAsync(Day, AiUsageKind.Voice);
        await store.RefundAsync(Day.AddDays(1), AiUsageKind.Voice);
        Assert.Equal(0, await CountAsync(database, TestUsers.OwnerId, Day, AiUsageKind.Voice));
        Assert.Empty(await store.GetAsync(Day.AddDays(1)));
    }

    [Fact]
    public async Task DaysKindsAndUsers_AreCountedSeparately()
    {
        await using TestDatabase database = new();
        Guid other = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        AiUsageStore owner = new(context, TestUsers.OwnerId);
        AiUsageStore second = new(context, other);

        Assert.Equal(1, await owner.TryConsumeAsync(Day, AiUsageKind.Text, 1));
        Assert.Null(await owner.TryConsumeAsync(Day, AiUsageKind.Text, 1));
        Assert.Equal(1, await owner.TryConsumeAsync(Day.AddDays(1), AiUsageKind.Text, 1));
        Assert.Equal(1, await owner.TryConsumeAsync(Day, AiUsageKind.Photo, 1));
        Assert.Equal(1, await second.TryConsumeAsync(Day, AiUsageKind.Text, 1));
        await second.RefundAsync(Day, AiUsageKind.Text);

        Assert.Equal(
            new Dictionary<AiUsageKind, int> { [AiUsageKind.Text] = 1, [AiUsageKind.Photo] = 1 },
            await owner.GetAsync(Day));
        Assert.Equal(new Dictionary<AiUsageKind, int> { [AiUsageKind.Text] = 0 }, await second.GetAsync(Day));
    }

    [Fact]
    public async Task ZeroLimit_LetsNothingThrough()
    {
        await using TestDatabase database = new();
        await using NutriFlowDbContext context = database.CreateContext();

        Assert.Null(await new AiUsageStore(context, TestUsers.OwnerId).TryConsumeAsync(Day, AiUsageKind.Text, 0));
        Assert.Empty(await new AiUsageStore(context, TestUsers.OwnerId).GetAsync(Day));
    }

    [Fact]
    public async Task UserKeys_AreSeparatedReplacedAndDeleted()
    {
        await using TestDatabase database = new();
        Guid other = await CreateUserAsync(database);
        await using NutriFlowDbContext context = database.CreateContext();
        UserAiKeyStore owner = new(context, TestUsers.OwnerId);
        UserAiKeyStore second = new(context, other);

        await owner.SetAsync("cipher-1", "abcd");
        await owner.SetAsync("cipher-2", "efgh");
        await second.SetAsync("cipher-3", "ijkl");

        Assert.Equal(("cipher-2", "efgh"), await ReadAsync(owner));
        Assert.Equal(("cipher-3", "ijkl"), await ReadAsync(second));
        Assert.True(await owner.DeleteAsync());
        Assert.False(await owner.DeleteAsync());
        Assert.Null(await owner.FindAsync());
        Assert.Equal(("cipher-3", "ijkl"), await ReadAsync(second));
    }

    [Fact]
    public async Task DeletingTheAccount_RemovesItsKeyAndCountersOnly()
    {
        await using TestDatabase database = new();
        Guid other = await CreateUserAsync(database);
        await using (NutriFlowDbContext setup = database.CreateContext())
        {
            await new UserAiKeyStore(setup, TestUsers.OwnerId).SetAsync("cipher-owner", "abcd");
            await new UserAiKeyStore(setup, other).SetAsync("cipher-other", "efgh");
            await new AiUsageStore(setup, TestUsers.OwnerId).TryConsumeAsync(Day, AiUsageKind.Text, 30);
            await new AiUsageStore(setup, other).TryConsumeAsync(Day, AiUsageKind.Text, 30);
        }

        await using NutriFlowDbContext context = database.CreateContext();
        Assert.NotNull(await new AccountDataEraser(context).DeleteAsync(TestUsers.OwnerId));

        Assert.Equal([other], await context.UserAiKeys.Select(key => key.UserId).ToListAsync());
        Assert.Equal([other], await context.AiUsage.Select(usage => usage.UserId).ToListAsync());
    }

    private static async Task<int> CountAsync(TestDatabase database, Guid userId, DateOnly day, AiUsageKind kind)
    {
        await using NutriFlowDbContext context = database.CreateContext();
        return (await new AiUsageStore(context, userId).GetAsync(day)).GetValueOrDefault(kind);
    }

    private static async Task<(string, string)?> ReadAsync(UserAiKeyStore store) =>
        await store.FindAsync() is { } stored ? (stored.EncryptedKey, stored.Last4) : null;
}
