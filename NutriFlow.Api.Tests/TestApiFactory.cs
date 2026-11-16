using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using NutriFlow.Api.Services.Email;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Audio;
using NutriFlow.Testing;

namespace NutriFlow.Api.Tests;

internal sealed class TestApiFactory : WebApplicationFactory<Program>
{
    private readonly bool _applyMigrations;
    private readonly string _directoryPath = Path.Combine(
        Path.GetTempPath(),
        $"nutriflow-api-{Guid.NewGuid():N}");
    private readonly bool _seedDemoData;
    private readonly IMealParser? _parser;
    private readonly string _aiProvider;
    private readonly ISpeechTranscriber? _transcriber;
    private readonly string _connectionString;
    private readonly PostgresTestDatabase? _ownedDatabase;
    private readonly string _environment;
    private readonly string? _labelPhotoPath;
    private readonly IReadOnlyDictionary<string, string?> _settings;
    private readonly Action<IServiceCollection>? _configureServices;

    public TestApiFactory(
        bool applyMigrations = true,
        bool seedDemoData = true,
        IMealParser? parser = null,
        string aiProvider = "Fake",
        ISpeechTranscriber? transcriber = null,
        string? connectionString = null,
        string environment = "Development",
        string? labelPhotoPath = null,
        IReadOnlyDictionary<string, string?>? settings = null,
        Action<IServiceCollection>? configureServices = null)
    {
        _applyMigrations = applyMigrations;
        _seedDemoData = seedDemoData;
        _parser = parser;
        _aiProvider = aiProvider;
        _transcriber = transcriber;
        // a factory without a given database gets its own and drops it on disposal
        _ownedDatabase = connectionString is null ? new PostgresTestDatabase() : null;
        _connectionString = connectionString ?? _ownedDatabase!.ConnectionString;
        _environment = environment;
        _labelPhotoPath = labelPhotoPath;
        _settings = settings ?? new Dictionary<string, string?>();
        _configureServices = configureServices;
        // the sign-in cookie is Secure: the test client keeps and sends it only over https
        ClientOptions.BaseAddress = new Uri("https://localhost/");
    }

    // what the server would have sent; the SMTP transport is not used in tests
    public CapturingEmailOutbox Emails { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        Directory.CreateDirectory(_directoryPath);
        builder.UseEnvironment(_environment);
        builder.ConfigureLogging(logging =>
        {
            logging.ClearProviders();
            logging.Services.AddSingleton<TestErrorLogProvider>();
            logging.Services.AddSingleton<ILoggerProvider>(services =>
                services.GetRequiredService<TestErrorLogProvider>());
        });
        builder.UseSetting("ConnectionStrings:NutriFlow", _connectionString);
        builder.UseSetting(
            "Database:ApplyMigrationsOnStartup",
            _applyMigrations.ToString());
        builder.UseSetting(
            "Storage:LabelPhotosPath",
            _labelPhotoPath ?? Path.Combine(_directoryPath, "label-photos"));
        builder.UseSetting("Ai:Provider", _aiProvider);
        builder.UseSetting("Ai:Groq:ApiKey", "test-key");
        builder.UseSetting("Ai:Groq:BaseUrl", "https://api.groq.test/openai/v1");
        builder.UseSetting("Ai:Groq:TextModel", "qwen-test");
        builder.UseSetting("Ai:Groq:VisionModel", "qwen-vision-test");
        builder.UseSetting("Ai:Groq:SpeechModel", "whisper-test");
        builder.UseSetting("Demo:SeedData", _seedDemoData.ToString());
        builder.UseSetting("App:PublicUrl", "https://nutriflow.test/");
        builder.UseSetting("Email:Smtp:Host", "smtp.nutriflow.test");
        builder.UseSetting("Email:From", "NutriFlow <no-reply@nutriflow.test>");
        builder.UseSetting("Operator:Name", "Test Operator");
        builder.UseSetting("Operator:Contact", "privacy@nutriflow.test");
        builder.UseSetting("Operator:HostingCountry", "Testland");
        builder.UseSetting("DataProtection:KeysPath", Path.Combine(_directoryPath, "dp-keys"));
        // tests sign in far more often than a person could; the rate limit tests set their own limit
        builder.UseSetting("Auth:RateLimit:PermitLimit", "100000");

        foreach ((string key, string? value) in _settings)
        {
            builder.UseSetting(key, value);
        }

        builder.ConfigureServices(services =>
        {
            services.RemoveAll<IEmailOutbox>();
            services.AddSingleton<IEmailOutbox>(Emails);
            services.Configure<PasswordHasherOptions>(options =>
                options.IterationCount = TestUsers.HashIterations);
            _configureServices?.Invoke(services);
        });

        if (_parser is not null)
        {
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IMealParser>();
                services.AddSingleton(_parser);
            });
        }

        if (_transcriber is not null)
        {
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<ISpeechTranscriber>();
                services.AddSingleton(_transcriber);
            });
        }
    }

    protected override void ConfigureClient(HttpClient client)
    {
        base.ConfigureClient(client);
        client.DefaultRequestHeaders.Add(TestAuth.ClientHeader, "tests");
    }

    public override async ValueTask DisposeAsync()
    {
        await base.DisposeAsync();
        _ownedDatabase?.Dispose();

        if (Directory.Exists(_directoryPath))
        {
            Directory.Delete(_directoryPath, recursive: true);
        }
    }
}
