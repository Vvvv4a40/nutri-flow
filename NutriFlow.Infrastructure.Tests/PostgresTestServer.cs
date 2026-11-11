using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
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
