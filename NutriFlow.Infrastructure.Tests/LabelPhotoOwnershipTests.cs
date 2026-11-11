using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;
using NutriFlow.Infrastructure.LabelPhotos;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Infrastructure.Tests;

public sealed class LabelPhotoOwnershipTests
{
    private static readonly byte[] PhotoContent = { 0xFF, 0xD8, 0xFF, 0x00 };

    [Theory]
    [InlineData(".jpg", "image/jpeg")]
    [InlineData(".png", "image/png")]
    [InlineData(".webp", "image/webp")]
    public async Task SaveAsync_PersistsOwnerAndSurvivesRestart(string extension, string mediaType)
    {
        await using TestDatabase database = new();
        await database.MigrateAsync();
        using PhotoDirectory directory = new();
        string reference;
        Guid ownerId;

        await using (NutriFlowDbContext context = database.CreateContext())
        {
            ownerId = await GetLocalOwnerAsync(context);
            LabelPhotoStore store = new(context, directory.Path);
            reference = await store.SaveAsync(new ValidatedLabelPhoto(PhotoContent, mediaType, extension));
            string fileName = reference["label-photo:".Length..];
            Assert.True(Guid.TryParseExact(System.IO.Path.GetFileNameWithoutExtension(fileName), "N", out _));
            Assert.Equal(ownerId, await context.Database.SqlQuery<Guid>($"""
                SELECT "UserId" AS "Value" FROM "LabelPhotos" WHERE "FileName" = {fileName}
                """).SingleAsync());
            Assert.NotEqual(default, await context.Database.SqlQuery<DateTimeOffset>($"""
                SELECT "RegisteredAtUtc" AS "Value" FROM "LabelPhotos" WHERE "FileName" = {fileName}
                """).SingleAsync());
        }

        await using NutriFlowDbContext restarted = database.CreateContext();
        StoredLabelPhoto photo = Assert.IsType<StoredLabelPhoto>(
            await new LabelPhotoStore(restarted, directory.Path, ownerId).FindAsync(reference));
        Assert.Equal(mediaType, photo.MediaType);
        Assert.Equal(PhotoContent, await File.ReadAllBytesAsync(photo.FilePath));
    }

    [Fact]
    public async Task FindAsync_TwoOwners_CannotReadEachOthersPhotos()
    {
        await using TestDatabase database = new();
        await database.MigrateAsync();
        using PhotoDirectory directory = new();
        await using NutriFlowDbContext firstContext = database.CreateContext();
        await using NutriFlowDbContext secondContext = database.CreateContext();
        Guid secondOwner = await AddOwnerAsync(secondContext);
        LabelPhotoStore firstStore = new(firstContext, directory.Path);
        LabelPhotoStore secondStore = new(secondContext, directory.Path, secondOwner);
        string firstReference = await firstStore.SaveAsync(CreatePhoto());
        string secondReference = await secondStore.SaveAsync(CreatePhoto());

        Assert.True(await firstStore.ContainsAsync(firstReference));
        Assert.True(await secondStore.ContainsAsync(secondReference));
        Assert.Null(await firstStore.FindAsync(secondReference));
        Assert.Null(await secondStore.FindAsync(firstReference));
        Assert.False(await firstStore.ContainsAsync(secondReference));
        Assert.False(await secondStore.ContainsAsync(firstReference));
        Assert.Equal(2, Directory.GetFiles(directory.Path).Length);
    }

    [Fact]
    public async Task FindAsync_UnregisteredOrMissingFile_ReturnsNull()
    {
        await using TestDatabase database = new();
        await database.MigrateAsync();
        using PhotoDirectory directory = new();
        await using NutriFlowDbContext context = database.CreateContext();
        LabelPhotoStore store = new(context, directory.Path);
        string unregisteredName = $"{Guid.NewGuid():N}.jpg";
        await File.WriteAllBytesAsync(System.IO.Path.Combine(directory.Path, unregisteredName), PhotoContent);

        Assert.Null(await store.FindAsync($"label-photo:{unregisteredName}"));
        Assert.False(await store.ContainsAsync($"label-photo:{unregisteredName}"));
        string reference = await store.SaveAsync(CreatePhoto());
        File.Delete(Assert.IsType<StoredLabelPhoto>(await store.FindAsync(reference)).FilePath);
        Assert.Null(await store.FindAsync(reference));
        Assert.False(await store.ContainsAsync(reference));
        Assert.Equal(1, await PhotoCountAsync(context));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" ")]
    [InlineData("LABEL-PHOTO:0123456789abcdef0123456789abcdef.jpg")]
    [InlineData("label-photo:../0123456789abcdef0123456789abcdef.jpg")]
    [InlineData("label-photo:..\\0123456789abcdef0123456789abcdef.jpg")]
    [InlineData("label-photo:nested/0123456789abcdef0123456789abcdef.jpg")]
    [InlineData("label-photo:nested\\0123456789abcdef0123456789abcdef.jpg")]
    [InlineData("label-photo:01234567-89ab-cdef-0123-456789abcdef.jpg")]
    [InlineData("label-photo:0123456789ABCDEF0123456789ABCDEF.jpg")]
    [InlineData("label-photo:0123456789abcdef0123456789abcdef.JPG")]
    [InlineData("label-photo:0123456789abcdef0123456789abcdef.txt")]
    [InlineData("label-photo:existing.jpg")]
    [InlineData("label-photo:0123456789abcdef0123456789abcdef.jpg:other")]
    public async Task FindAsync_InvalidReference_ReturnsNull(string? reference)
    {
        await using TestDatabase database = new();
        await database.MigrateAsync();
        using PhotoDirectory directory = new();
        await using NutriFlowDbContext context = database.CreateContext();
        LabelPhotoStore store = new(context, directory.Path);

        Assert.Null(await store.FindAsync(reference!));
        Assert.False(await store.ContainsAsync(reference!));
    }

    [Theory]
    [InlineData("existing.jpg")]
    [InlineData("0123456789ABCDEF0123456789ABCDEF.jpg")]
    [InlineData("0123456789abcdef0123456789abcdef.JPG")]
    [InlineData("0123456789abcdef0123456789abcdef.txt")]
    public async Task FindAsync_InvalidFileNameWithMetadataAndFile_StillReturnsNull(string fileName)
    {
        await using TestDatabase database = new();
        await database.MigrateAsync();
        using PhotoDirectory directory = new();
        string filePath = System.IO.Path.Combine(directory.Path, fileName);
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(filePath)!);
        await File.WriteAllBytesAsync(filePath, PhotoContent);
        await using NutriFlowDbContext context = database.CreateContext();
        await InsertMetadataAsync(context, fileName, await GetLocalOwnerAsync(context));
        LabelPhotoStore store = new(context, directory.Path);

        Assert.Null(await store.FindAsync($"label-photo:{fileName}"));
        Assert.False(await store.ContainsAsync($"label-photo:{fileName}"));
        Assert.Equal(1, await PhotoCountAsync(context));
        Assert.Equal(PhotoContent, await File.ReadAllBytesAsync(filePath));
    }

    [Fact]
    public async Task SaveAsync_UnknownOwner_DoesNotLeaveFileOrMetadata()
    {
        await using TestDatabase database = new();
        await database.MigrateAsync();
        using PhotoDirectory directory = new();
        await using NutriFlowDbContext context = database.CreateContext();
        LabelPhotoStore store = new(context, directory.Path, Guid.NewGuid());

        await Assert.ThrowsAsync<DbUpdateException>(() => store.SaveAsync(CreatePhoto()));

        Assert.Empty(Directory.GetFiles(directory.Path));
        Assert.Equal(0, await PhotoCountAsync(context));
    }

    [Theory]
    [InlineData(".exe", null)]
    [InlineData(".exe", "image/jpeg")]
    [InlineData(".jpg", "image/png")]
    [InlineData("/../secret.jpg", "image/jpeg")]
    public async Task SaveAsync_InvalidPublicPhotoFormat_DoesNotCreateFileOrMetadata(
        string extension,
        string? mediaType)
    {
        await using TestDatabase database = new();
        await database.MigrateAsync();
        using PhotoDirectory directory = new();
        await using NutriFlowDbContext context = database.CreateContext();
        LabelPhotoStore store = new(context, directory.Path);
        ValidatedLabelPhoto photo = new(PhotoContent, mediaType!, extension);

        await Assert.ThrowsAsync<ArgumentException>(() => store.SaveAsync(photo));

        Assert.Empty(Directory.GetFiles(directory.Path));
        Assert.Equal(0, await PhotoCountAsync(context));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SaveAsync_MetadataFails_RemovesOnlyOwnFileAndAllowsRetry(bool cancelSave)
    {
        await using TestDatabase database = new();
        await database.MigrateAsync();
        using PhotoDirectory directory = new();
        string existingReference;
        string existingPath;
        await using (NutriFlowDbContext context = database.CreateContext())
        {
            LabelPhotoStore store = new(context, directory.Path);
            existingReference = await store.SaveAsync(CreatePhoto());
            existingPath = Assert.IsType<StoredLabelPhoto>(await store.FindAsync(existingReference)).FilePath;
        }

        using CancellationTokenSource cancellation = new();
        PhotoSaveFailureInterceptor interceptor = new(directory.Path, cancelSave ? cancellation : null);
        await using NutriFlowDbContext failedContext = CreateInterceptedContext(database, interceptor);
        LabelPhotoStore failedStore = new(failedContext, directory.Path);

        if (cancelSave)
        {
            await Assert.ThrowsAnyAsync<OperationCanceledException>(
                () => failedStore.SaveAsync(CreatePhoto(), cancellation.Token));
        }
        else
        {
            await Assert.ThrowsAsync<DbUpdateException>(() => failedStore.SaveAsync(CreatePhoto()));
        }

        Assert.True(interceptor.FileWasClosed);
        Assert.Equal(existingPath, Assert.Single(Directory.GetFiles(directory.Path)));
        Assert.Equal(PhotoContent, await File.ReadAllBytesAsync(existingPath));
        Assert.Equal(1, await PhotoCountAsync(failedContext));
        Assert.True(await failedStore.ContainsAsync(existingReference));
        Assert.Null(failedContext.Database.CurrentTransaction);
        string retriedReference = await failedStore.SaveAsync(CreatePhoto());
        Assert.True(await failedStore.ContainsAsync(retriedReference));
        Assert.Equal(2, await PhotoCountAsync(failedContext));
        Assert.Equal(2, Directory.GetFiles(directory.Path).Length);
    }

    [Fact]
    public async Task Schema_EnforcesPhotoMetadataConstraints()
    {
        await using TestDatabase database = new();
        await using NutriFlowDbContext context = database.CreateContext();
        Guid localOwner = await GetLocalOwnerAsync(context);
        Guid otherOwner = await AddOwnerAsync(context);
        string fileName = $"{Guid.NewGuid():N}.jpg";
        await InsertMetadataAsync(context, fileName, localOwner);

        PostgresException duplicate = await Assert.ThrowsAsync<PostgresException>(
            () => InsertMetadataAsync(context, fileName, otherOwner));
        PostgresException unknownOwner = await Assert.ThrowsAsync<PostgresException>(
            () => InsertMetadataAsync(context, $"{Guid.NewGuid():N}.jpg", Guid.NewGuid()));
        PostgresException ownerDeletion = await Assert.ThrowsAsync<PostgresException>(
            () => context.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM \"Users\" WHERE \"Id\" = {localOwner}"));
        PostgresException missingOwner = await Assert.ThrowsAsync<PostgresException>(
            () => context.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO "LabelPhotos" ("FileName", "UserId", "RegisteredAtUtc")
                VALUES ({$"{Guid.NewGuid():N}.jpg"}, NULL, {DateTimeOffset.UtcNow})
                """));

        Assert.Equal(PostgresErrorCodes.UniqueViolation, duplicate.SqlState);
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, unknownOwner.SqlState);
        Assert.Equal(PostgresErrorCodes.RestrictViolation, ownerDeletion.SqlState);
        Assert.Equal(PostgresErrorCodes.NotNullViolation, missingOwner.SqlState);
        Assert.Equal(1, await PhotoCountAsync(context));
        Assert.Equal(2, await context.Database.SqlQueryRaw<int>(
            "SELECT COUNT(*)::int AS \"Value\" FROM \"Users\"").SingleAsync());
    }

    private static ValidatedLabelPhoto CreatePhoto() => new(PhotoContent, "image/jpeg", ".jpg");

    private static async Task<Guid> GetLocalOwnerAsync(NutriFlowDbContext context)
    {
        return await context.Database.SqlQueryRaw<Guid>(
            "SELECT \"Id\" AS \"Value\" FROM \"Users\" WHERE \"IsLegacyLocal\"").SingleAsync();
    }

    private static async Task<Guid> AddOwnerAsync(NutriFlowDbContext context)
    {
        Guid ownerId = Guid.NewGuid();
        await context.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "Users" ("Id", "CreatedAtUtc", "IsLegacyLocal")
            VALUES ({ownerId}, {DateTimeOffset.UtcNow}, {false})
            """);
        return ownerId;
    }

    private static Task<int> InsertMetadataAsync(NutriFlowDbContext context, string fileName, Guid ownerId)
    {
        return context.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "LabelPhotos" ("FileName", "UserId", "RegisteredAtUtc")
            VALUES ({fileName}, {ownerId}, {DateTimeOffset.UtcNow})
            """);
    }

    private static Task<int> PhotoCountAsync(NutriFlowDbContext context) =>
        context.Database.SqlQueryRaw<int>("SELECT COUNT(*)::int AS \"Value\" FROM \"LabelPhotos\"").SingleAsync();

    private static NutriFlowDbContext CreateInterceptedContext(TestDatabase database, IInterceptor interceptor)
    {
        DbContextOptions<NutriFlowDbContext> options = new DbContextOptionsBuilder<NutriFlowDbContext>()
            .UseNpgsql(database.ConnectionString)
            .AddInterceptors(interceptor)
            .Options;
        return new NutriFlowDbContext(options);
    }

    private sealed class PhotoSaveFailureInterceptor : SaveChangesInterceptor
    {
        private readonly string _directoryPath;
        private readonly CancellationTokenSource? _cancellation;
        private bool _failed;

        public PhotoSaveFailureInterceptor(string directoryPath, CancellationTokenSource? cancellation)
        {
            _directoryPath = directoryPath;
            _cancellation = cancellation;
        }

        public bool FileWasClosed { get; private set; }

        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData,
            InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (!_failed && eventData.Context!.ChangeTracker.Entries().Any(entry =>
                    entry.State == EntityState.Added && entry.Metadata.GetTableName() == "LabelPhotos"))
            {
                _failed = true;
                foreach (string filePath in Directory.GetFiles(_directoryPath))
                {
                    using FileStream stream = new(filePath, FileMode.Open, FileAccess.Read, FileShare.None);
                    Assert.Equal(PhotoContent.Length, stream.Length);
                }

                FileWasClosed = true;
                _cancellation?.Cancel();
                cancellationToken.ThrowIfCancellationRequested();
                throw new DbUpdateException("Simulated photo metadata save failure.");
            }

            return ValueTask.FromResult(result);
        }
    }

    private sealed class PhotoDirectory : IDisposable
    {
        public PhotoDirectory()
        {
            Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), $"nutriflow-photo-owner-{Guid.NewGuid():N}");
            Directory.CreateDirectory(Path);
        }

        public string Path { get; }

        public void Dispose() => Directory.Delete(Path, recursive: true);
    }
}
