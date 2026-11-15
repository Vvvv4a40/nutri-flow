using System.Globalization;
using System.Net.Http.Headers;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using NutriFlow.Api.Endpoints;
using NutriFlow.Api.Services;
using NutriFlow.Api.Services.Accounts;
using NutriFlow.Domain;
using NutriFlow.Infrastructure;
using NutriFlow.Infrastructure.Ai;
using NutriFlow.Infrastructure.Audio;
using NutriFlow.Infrastructure.ExternalProducts;
using NutriFlow.Infrastructure.LabelPhotos;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Api.Configuration;

internal static class ServiceRegistration
{
    public static string AddNutriFlowServices(this WebApplicationBuilder builder)
    {
        string aiProvider = ConfigureAiProvider(builder);
        // a number in a request body must be a JSON number: the default also accepts "12.5", and the schema then says number or string
        builder.Services.ConfigureHttpJsonOptions(options =>
            options.SerializerOptions.NumberHandling = JsonNumberHandling.Strict);
        builder.Services.AddOpenApi(OpenApiConfiguration.Configure);
        builder.Services.AddProblemDetails(options =>
            options.CustomizeProblemDetails = context =>
                context.ProblemDetails.Extensions.TryAdd(
                    ApiProblems.CodeKey,
                    ApiProblems.DefaultCode(context.ProblemDetails.Status ?? context.HttpContext.Response.StatusCode)));
        builder.Services.AddHealthChecks()
            .AddCheck<DatabaseHealthCheck>(
                "database",
                tags: new[] { "ready" },
                timeout: TimeSpan.FromSeconds(5));
        ConfigureRateLimiting(builder);
        ConfigureStorage(builder);
        builder.AddNutriFlowAccounts();
        ConfigureExternalProducts(builder);
        return aiProvider;
    }

    private static void ConfigureRateLimiting(WebApplicationBuilder builder)
    {
        int authPermitLimit = builder.Configuration.GetValue("Auth:RateLimit:PermitLimit", 10);
        TimeSpan authWindow = TimeSpan.FromSeconds(
            builder.Configuration.GetValue("Auth:RateLimit:WindowSeconds", 60));

        builder.Services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = async (context, cancellationToken) =>
            {
                if (context.Lease.TryGetMetadata(
                        MetadataName.RetryAfter,
                        out TimeSpan retryAfter))
                {
                    context.HttpContext.Response.Headers["Retry-After"] =
                        Math.Ceiling(retryAfter.TotalSeconds)
                            .ToString(CultureInfo.InvariantCulture);
                }

                await Results.Problem(
                        statusCode: StatusCodes.Status429TooManyRequests,
                        title: "Too many requests",
                        detail: "Wait before sending this request again.")
                    .ExecuteAsync(context.HttpContext);
            };
            options.AddPolicy(
                "external-services",
                context => RateLimitPartition.GetFixedWindowLimiter(
                    context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                    _ => new FixedWindowRateLimiterOptions
                    {
                        PermitLimit = 12,
                        Window = TimeSpan.FromMinutes(1),
                        QueueLimit = 0,
                        AutoReplenishment = true
                    }));
            // password guessing and code guessing from one address; the per-account lockout covers the rest
            options.AddPolicy(
                AccountsSetup.AuthRateLimitPolicy,
                context => RateLimitPartition.GetFixedWindowLimiter(
                    context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                    _ => new FixedWindowRateLimiterOptions
                    {
                        PermitLimit = authPermitLimit,
                        Window = authWindow,
                        QueueLimit = 0,
                        AutoReplenishment = true
                    }));
        });
    }

    private static void ConfigureStorage(WebApplicationBuilder builder)
    {
        string? connectionString = builder.Configuration.GetConnectionString("NutriFlow");

        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException("ConnectionStrings:NutriFlow must be configured.");
        }

        builder.Services.AddDbContext<NutriFlowDbContext>(
            options => options.UseNpgsql(connectionString));
        // thresholds of the duplicate check and of reports; a wrong value stops the start instead of merging wrongly
        CatalogSettings catalogSettings = builder.Configuration.GetSection("Catalog").Get<CatalogSettings>() ?? new();
        catalogSettings.Validate();
        builder.Services.AddSingleton(catalogSettings);
        // every store is built for the signed-in user and filters by them; there is no constructor without an owner
        builder.Services.AddScoped(serviceProvider => new ProductCatalog(
            serviceProvider.GetRequiredService<NutriFlowDbContext>(),
            serviceProvider.GetRequiredService<CurrentUser>().Id,
            serviceProvider.GetRequiredService<CatalogSettings>()));
        builder.Services.AddScoped<ProductModerationStore>();
        builder.Services.AddScoped<ProductLookupService>();
        builder.Services.AddScoped(serviceProvider => new MealSessionStore(
            serviceProvider.GetRequiredService<NutriFlowDbContext>(),
            serviceProvider.GetRequiredService<CurrentUser>().Id));
        builder.Services.AddScoped(serviceProvider => new DailyDiaryStore(
            serviceProvider.GetRequiredService<NutriFlowDbContext>(),
            serviceProvider.GetRequiredService<CurrentUser>().Id));
        builder.Services.AddScoped(serviceProvider => new SavedDishStore(
            serviceProvider.GetRequiredService<NutriFlowDbContext>(),
            serviceProvider.GetRequiredService<CurrentUser>().Id));
        builder.Services.AddScoped<MealPreviewBuilder>();
        builder.Services.AddScoped<MealSessionService>();
        builder.Services.AddScoped<DailyDiaryService>();
        builder.Services.AddScoped<SavedDishService>();
        builder.Services.AddScoped<ManualMealService>();
        builder.Services.AddScoped<MealDraftEditService>();
        builder.Services.Configure<FormOptions>(options =>
        {
            options.MultipartBodyLengthLimit =
                Math.Max(
                    LabelPhotoValidator.MaximumFileSizeInBytes,
                    AudioUploadValidator.MaximumFileSizeInBytes) + 64 * 1024;
        });

        string configuredLabelPhotoPath =
            builder.Configuration["Storage:LabelPhotosPath"] ??
            "data/label-photos";
        string labelPhotoPath = Path.GetFullPath(
            configuredLabelPhotoPath,
            builder.Environment.ContentRootPath);
        builder.Services.AddScoped(serviceProvider => new LabelPhotoStore(
            serviceProvider.GetRequiredService<NutriFlowDbContext>(),
            labelPhotoPath,
            serviceProvider.GetRequiredService<CurrentUser>().Id));
    }

    private static void ConfigureExternalProducts(WebApplicationBuilder builder)
    {
        string openFoodFactsBaseUrl =
            builder.Configuration["OpenFoodFacts:BaseUrl"] ??
            "https://world.openfoodfacts.org/";
        string openFoodFactsUserAgent =
            builder.Configuration["OpenFoodFacts:UserAgent"] ??
            "NutriFlow/1.0 (https://github.com/Vvvv4a40/NutriFlow)";

        builder.Services.AddHttpClient<IExternalProductProvider, OpenFoodFactsClient>(
            client =>
            {
                client.BaseAddress = new Uri(openFoodFactsBaseUrl, UriKind.Absolute);
                client.Timeout = TimeSpan.FromSeconds(10);
                client.DefaultRequestHeaders.TryAddWithoutValidation(
                    "User-Agent",
                    openFoodFactsUserAgent);
            });
    }

    private static string ConfigureAiProvider(WebApplicationBuilder builder)
    {
        string? configuredAiProvider = builder.Configuration["Ai:Provider"];

        if (string.IsNullOrWhiteSpace(configuredAiProvider))
        {
            throw new InvalidOperationException(
                "Ai:Provider must be configured. Use 'Fake' or 'Groq'.");
        }

        if (configuredAiProvider.Equals("Fake", StringComparison.OrdinalIgnoreCase))
        {
            builder.Services.AddSingleton<IMealParser, FakeMealParser>();
            builder.Services.AddSingleton<INutritionEstimator,
                UnavailableNutritionEstimator>();
            builder.Services.AddSingleton<INutritionLabelReader,
                UnavailableNutritionLabelReader>();
            builder.Services.AddSingleton<ISpeechTranscriber,
                UnavailableSpeechTranscriber>();
            return "Fake";
        }

        if (configuredAiProvider.Equals("Groq", StringComparison.OrdinalIgnoreCase))
        {
            ConfigureGroq(builder);
            return "Groq";
        }

        throw new InvalidOperationException(
            "Unsupported AI provider. Use 'Fake' or 'Groq'.");
    }

    // the same chain as on the phone: the main text model gives way to the reserve one on a 429, failures are repeated,
    // and a food the catalog does not know gets an estimate that stays in the catalog
    private static void ConfigureGroq(WebApplicationBuilder builder)
    {
        string? apiKey = builder.Configuration["Ai:Groq:ApiKey"];

        if (string.IsNullOrWhiteSpace(apiKey))
        {
            throw new InvalidOperationException(
                "Ai:Groq:ApiKey must be configured when the Groq provider is enabled.");
        }

        string groqBaseUrl =
            builder.Configuration["Ai:Groq:BaseUrl"] ??
            "https://api.groq.com/openai/v1/";
        Uri groqBaseAddress = new Uri(
            $"{groqBaseUrl.TrimEnd('/')}/",
            UriKind.Absolute);
        string textModel =
            builder.Configuration["Ai:Groq:TextModel"] ?? GroqModels.DefaultText;
        string reserveTextModel =
            builder.Configuration["Ai:Groq:ReserveTextModel"] ?? GroqModels.ReserveFor(textModel);
        string visionModel =
            builder.Configuration["Ai:Groq:VisionModel"] ?? GroqModels.Vision;
        string speechModel =
            builder.Configuration["Ai:Groq:SpeechModel"] ?? GroqModels.Speech;
        string? speechLanguage =
            builder.Configuration["Ai:Groq:SpeechLanguage"];

        builder.Services.AddHttpClient(
            GroqClients.TransportName,
            client =>
            {
                client.BaseAddress = groqBaseAddress;
                client.Timeout = TimeSpan.FromSeconds(45);
                client.DefaultRequestHeaders.Authorization =
                    new AuthenticationHeaderValue("Bearer", apiKey);
            });
        builder.Services.AddScoped(serviceProvider => new GroqClients(
            serviceProvider.GetRequiredService<IHttpClientFactory>(),
            groqBaseAddress,
            serviceProvider.GetService<GroqRetryDelay>()));
        builder.Services.AddScoped(serviceProvider =>
        {
            GroqClients clients = serviceProvider.GetRequiredService<GroqClients>();
            return new GroqTextChain(clients.Immediate, textModel, clients.Waiting, reserveTextModel);
        });
        builder.Services.AddScoped(serviceProvider =>
            serviceProvider.GetRequiredService<GroqTextChain>().CreateEstimator());
        builder.Services.AddScoped<IMealParser>(serviceProvider =>
        {
            ProductCatalog catalog = serviceProvider.GetRequiredService<ProductCatalog>();
            return new AutoNutritionMealParser(
                new CatalogAwareMealParser(serviceProvider.GetRequiredService<GroqTextChain>(), catalog),
                catalog,
                serviceProvider.GetRequiredService<SavedDishStore>(),
                serviceProvider.GetRequiredService<INutritionEstimator>());
        });
        builder.Services.AddScoped<INutritionLabelReader>(serviceProvider =>
            new GroqNutritionLabelReader(
                serviceProvider.GetRequiredService<GroqClients>().Waiting,
                visionModel));
        builder.Services.AddScoped<ISpeechTranscriber>(serviceProvider =>
            new GroqSpeechTranscriber(
                serviceProvider.GetRequiredService<GroqClients>().Waiting,
                speechModel,
                speechLanguage));
    }
}
