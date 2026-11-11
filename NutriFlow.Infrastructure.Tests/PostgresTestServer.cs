using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;
using NutriFlow.Infrastructure.Persistence;
using Testcontainers.PostgreSql;

namespace NutriFlow.Testing;

// One PostgreSQL container per test process. The migrations run once on a template database,
// and every test database is a copy of it: a clean schema without running the migrations again.
internal static partial class PostgresTestServer
{
    private const string TemplateName = "nutriflow_template";

    private static readonly Lazy<Server> Instance = new(Start, LazyThreadSafetyMode.ExecutionAndPublication);

    public static string Image => ReadComposeImage();

    public static string AdminConnectionString => Instance.Value.AdminConnectionString;

    // migrated: false gives an empty database, as before the first start of the server
    public static string CreateDatabase(bool migrated = true)
    {
        Server server = Instance.Value;
        string name = $"nf_{Guid.NewGuid():N}";
        Execute(server.AdminConnectionString, migrated
            ? $"CREATE DATABASE {name} TEMPLATE {TemplateName}"
            : $"CREATE DATABASE {name}");

        return new NpgsqlConnectionStringBuilder(server.AdminConnectionString)
        {
            Database = name
        }.ConnectionString;
    }

    // a database name nobody creates: a host using it fails as soon as it touches the database
    public static string MissingDatabaseConnectionString()
    {
        return new NpgsqlConnectionStringBuilder(Instance.Value.AdminConnectionString)
        {
            Database = $"nf_{Guid.NewGuid():N}"
        }.ConnectionString;
    }

    public static bool DatabaseExists(string connectionString)
    {
        string name = new NpgsqlConnectionStringBuilder(connectionString).Database!;
        using NpgsqlConnection connection = new(Instance.Value.AdminConnectionString);
        connection.Open();
        using NpgsqlCommand command = new("SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = @name)", connection);
        command.Parameters.AddWithValue("name", name);
        return (bool)command.ExecuteScalar()!;
    }

    public static void DropDatabase(string connectionString)
    {
        string name = new NpgsqlConnectionStringBuilder(connectionString).Database!;

        if (!DatabaseName().IsMatch(name))
        {
            throw new ArgumentException("Only databases created by the tests can be dropped.", nameof(connectionString));
        }

        using (NpgsqlConnection connection = new(connectionString))
        {
            NpgsqlConnection.ClearPool(connection);
        }

        Execute(Instance.Value.AdminConnectionString, $"DROP DATABASE IF EXISTS {name} WITH (FORCE)");
    }

    private static Server Start()
    {
        // Testcontainers starts asynchronously only; this runs once per test process
        return Task.Run(StartAsync).GetAwaiter().GetResult();
    }

    private static async Task<Server> StartAsync()
    {
        PostgreSqlContainer container = new PostgreSqlBuilder(Image)
            .WithEnvironment("POSTGRES_INITDB_ARGS", "--encoding=UTF8 --locale=en_US.utf8")
            .WithCommand("-c", "max_connections=300")
            .Build();
        await container.StartAsync();

        string adminConnectionString = container.GetConnectionString();
        Execute(adminConnectionString, $"CREATE DATABASE {TemplateName}");
        string templateConnectionString = new NpgsqlConnectionStringBuilder(adminConnectionString)
        {
            Database = TemplateName,
            Pooling = false
        }.ConnectionString;

        DbContextOptions<NutriFlowDbContext> options = new DbContextOptionsBuilder<NutriFlowDbContext>()
            .UseNpgsql(templateConnectionString)
            .Options;
        await using (NutriFlowDbContext context = new(options))
        {
            await context.Database.MigrateAsync();
            await TestUsers.AddAsync(context, TestUsers.OwnerId, TestUsers.OwnerEmail);
        }

        return new Server(container, adminConnectionString);
    }

    private static void Execute(string connectionString, string sql)
    {
        using NpgsqlConnection connection = new(connectionString);
        connection.Open();
        using NpgsqlCommand command = new(sql, connection);
        command.ExecuteNonQuery();
    }

    private static string ReadComposeImage()
    {
        DirectoryInfo? directory = new(AppContext.BaseDirectory);

        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "compose.dev.yml")))
        {
            directory = directory.Parent;
        }

        if (directory is null)
        {
            throw new InvalidOperationException("compose.dev.yml was not found above the test output directory.");
        }

        Match match = ComposeImage().Match(File.ReadAllText(Path.Combine(directory.FullName, "compose.dev.yml")));

        return match.Success
            ? match.Groups["image"].Value
            : throw new InvalidOperationException("compose.dev.yml has no postgres image.");
    }

    [GeneratedRegex(@"^\s*image:\s*(?<image>postgres:\S+)\s*$", RegexOptions.Multiline)]
    private static partial Regex ComposeImage();

    [GeneratedRegex("^nf_[0-9a-f]{32}$")]
    private static partial Regex DatabaseName();

    // the container lives until the process ends; Testcontainers removes it afterwards
    private sealed record Server(PostgreSqlContainer Container, string AdminConnectionString);
}

// every test database starts with this confirmed account: stores in the tests act for it,
// and the API tests sign in as it unless a test needs someone else
internal static class TestUsers
{
    public const string OwnerEmail = "owner@nutriflow.test";
    public const string Password = "correct horse battery staple";
    // a cheap hash keeps hundreds of sign-ins fast; the API tests set the same count, so nothing is rehashed
    public const int HashIterations = 1000;

    public static readonly Guid OwnerId = new("0b8f5a9e-7c41-4d2b-9e36-5f1a2c3d4e5f");

    private static readonly PasswordHasher<AppUser> Hasher = new(
        Options.Create(new PasswordHasherOptions { IterationCount = HashIterations }));

    public static async Task<Guid> AddAsync(NutriFlowDbContext context, Guid id, string? email = null)
    {
        email ??= $"user-{id:N}@nutriflow.test";
        AppUser user = new()
        {
            Id = id,
            UserName = email,
            NormalizedUserName = email.ToUpperInvariant(),
            Email = email,
            NormalizedEmail = email.ToUpperInvariant(),
            EmailConfirmed = true,
            LockoutEnabled = true,
            SecurityStamp = Guid.NewGuid().ToString("N"),
            ConcurrencyStamp = Guid.NewGuid().ToString(),
            CreatedAtUtc = DatabaseClock.UtcNow
        };
        user.PasswordHash = Hasher.HashPassword(user, Password);

        context.Users.Add(user);
        await context.SaveChangesAsync();
        context.Entry(user).State = EntityState.Detached;
        return id;
    }
}

internal sealed class PostgresTestDatabase : IDisposable, IAsyncDisposable
{
    private bool _disposed;

    public PostgresTestDatabase(bool migrated = true)
    {
        ConnectionString = PostgresTestServer.CreateDatabase(migrated);
    }

    public string ConnectionString { get; }

    public void Dispose()
    {
        if (!_disposed)
        {
            _disposed = true;
            PostgresTestServer.DropDatabase(ConnectionString);
        }
    }

    public ValueTask DisposeAsync()
    {
        Dispose();
        return ValueTask.CompletedTask;
    }
}
