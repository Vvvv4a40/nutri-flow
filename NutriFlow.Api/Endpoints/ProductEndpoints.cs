using NutriFlow.Api.Configuration;
using NutriFlow.Api.Contracts;
using NutriFlow.Domain;
using NutriFlow.Infrastructure;
using NutriFlow.Infrastructure.LabelPhotos;

namespace NutriFlow.Api.Endpoints;

internal static class ProductEndpoints
{
    private const int DefaultSearchLimit = 50;

    public static void MapProductEndpoints(this WebApplication app)
    {
        app.MapPost("/api/products", CreateManualProductAsync)
            .WithName("CreateProduct")
            .WithSummary("Adds typed nutrition to the shared catalog; a product that is already there is merged silently.")
            .WithTags("Products")
            .Produces<ProductResponse>(StatusCodes.Status200OK)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        app.MapPost("/api/products/from-label", CreateLabelProductAsync)
            .WithName("CreateLabelProduct")
            .WithSummary("Adds reviewed per-100-gram values from a saved label photo to the shared catalog.")
            .WithTags("Products")
            .Produces<ProductResponse>(StatusCodes.Status200OK)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        app.MapPost("/api/products/aliases", AddProductAliasAsync)
            .WithName("AddProductAlias")
            .WithSummary("Links a captured ingredient name to a product identified by barcode.")
            .WithTags("Products")
            .Produces<ProductResponse>(StatusCodes.Status200OK)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status404NotFound)
            .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        app.MapGet("/api/products", FindProductsAsync)
            .WithName("FindProducts")
            .WithSummary("Searches the shared catalog by q, or lists every product the user may mean by an exact name.")
            .WithTags("Products")
            .Produces<List<ProductResponse>>(StatusCodes.Status200OK)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest);

        app.MapGet("/api/products/mine", GetMyProductsAsync)
            .WithName("GetMyProducts")
            .WithSummary("Lists the products the user ate recently and the products the user added.")
            .WithTags("Products")
            .Produces<MyProductsResponse>(StatusCodes.Status200OK);

        app.MapPost("/api/products/{id:int}/reports", ReportProductAsync)
            .WithName("ReportProduct")
            .WithSummary("Reports a wrong shared product: WrongNutrition, NotFood or Duplicate.")
            .WithTags("Products")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status404NotFound)
            .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
            .ProducesProblem(StatusCodes.Status429TooManyRequests);

        app.MapGet("/api/products/barcode/{barcode}", FindProductByBarcodeAsync)
            .WithName("FindProductByBarcode")
            .RequireRateLimiting(ServiceRegistration.ExternalServicesRateLimitPolicy)
            .WithSummary("Finds a product in the catalog or retrieves and shares it from Open Food Facts.")
            .WithTags("Products")
            .Produces<ProductResponse>(StatusCodes.Status200OK)
            .ProducesValidationProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status404NotFound)
            .ProducesProblem(StatusCodes.Status422UnprocessableEntity)
            .ProducesProblem(StatusCodes.Status502BadGateway)
            .ProducesProblem(StatusCodes.Status504GatewayTimeout)
            .ProducesProblem(StatusCodes.Status429TooManyRequests);
    }

    private static async Task<IResult> CreateManualProductAsync(
        CreateManualProductRequest? request,
        ProductCatalog catalog,
        CancellationToken cancellationToken)
    {
        if (request is null)
        {
            return InvalidProduct("A product is required.");
        }

        if (request.IsEstimated is null)
        {
            return InvalidProduct("IsEstimated must be specified.");
        }

        try
        {
            NutritionValues nutrition = new NutritionValues(
                request.Calories,
                request.ProteinGrams,
                request.FatGrams,
                request.CarbohydratesGrams);
            NutritionSource source = new NutritionSource(
                NutritionSourceKind.ManualInput,
                request.IsEstimated.Value
                    ? DataQuality.Estimated
                    : DataQuality.Exact,
                "Ручной ввод пользователя");
            Product product = new Product(
                request.Name!,
                nutrition,
                source,
                request.Barcode);

            return Results.Ok(ResponseMapper.ToProductResponse(await catalog.AddAsync(product, cancellationToken)));
        }
        catch (ArgumentException exception)
        {
            return InvalidProduct(exception.Message);
        }
    }

    private static async Task<IResult> CreateLabelProductAsync(
        CreateLabelProductRequest? request,
        ProductCatalog catalog,
        LabelPhotoStore photoStore,
        CancellationToken cancellationToken)
    {
        if (request is null)
        {
            return InvalidProduct("A reviewed label product is required.");
        }

        if (request.Basis != NutritionBasis.Per100Grams)
        {
            return InvalidProduct(
                "Basis must be Per100Grams before label values can be saved.");
        }

        if (!await photoStore.ContainsAsync(request.PhotoReference!, cancellationToken))
        {
            return InvalidProduct(
                "PhotoReference must identify a label photo saved by NutriFlow.");
        }

        try
        {
            NutritionValues nutrition = new NutritionValues(
                request.Calories,
                request.ProteinGrams,
                request.FatGrams,
                request.CarbohydratesGrams);
            NutritionSource source = new NutritionSource(
                NutritionSourceKind.LabelPhoto,
                DataQuality.Verified,
                "Reviewed nutrition label",
                request.PhotoReference);
            Product product = new Product(
                request.Name!,
                nutrition,
                source,
                request.Barcode);

            return Results.Ok(ResponseMapper.ToProductResponse(await catalog.AddAsync(product, cancellationToken)));
        }
        catch (ArgumentException exception)
        {
            return InvalidProduct(exception.Message);
        }
    }

    private static async Task<IResult> FindProductByBarcodeAsync(
        string barcode,
        ProductLookupService lookupService,
        CancellationToken cancellationToken)
    {
        try
        {
            StoredProduct? product = await lookupService.FindStoredByBarcodeAsync(
                barcode,
                cancellationToken);

            return product is null
                ? ApiProblems.Problem(
                    StatusCodes.Status404NotFound,
                    "product_not_found",
                    "Product not found.",
                    "The product was not found in the local catalog or Open Food Facts.")
                : Results.Ok(ResponseMapper.ToProductResponse(product));
        }
        catch (ArgumentException exception)
        {
            return Results.ValidationProblem(
                new Dictionary<string, string[]>
                {
                    ["barcode"] = new[] { exception.Message }
                });
        }
        catch (InvalidDataException exception)
        {
            return Results.Problem(
                detail: exception.Message,
                statusCode: StatusCodes.Status422UnprocessableEntity,
                title: "External product data is incomplete.");
        }
        catch (HttpRequestException)
        {
            return Results.Problem(
                detail: "Open Food Facts is temporarily unavailable.",
                statusCode: StatusCodes.Status502BadGateway,
                title: "External product lookup failed.");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return Results.Problem(
                detail: "Open Food Facts did not respond before the timeout.",
                statusCode: StatusCodes.Status504GatewayTimeout,
                title: "External product lookup timed out.");
        }
    }

    private static async Task<IResult> AddProductAliasAsync(
        AddProductAliasRequest? request,
        ProductCatalog catalog,
        CancellationToken cancellationToken)
    {
        if (request is null)
        {
            return InvalidProduct("A product alias request is required.");
        }

        try
        {
            await catalog.AddAliasByBarcodeAsync(
                request.Barcode!,
                request.Alias!,
                cancellationToken);
            StoredProduct product = await catalog.FindStoredByBarcodeAsync(request.Barcode!, cancellationToken)
                ?? throw new KeyNotFoundException("The product disappeared while its alias was added.");

            return Results.Ok(ResponseMapper.ToProductResponse(product));
        }
        catch (ArgumentException exception)
        {
            return InvalidProduct(exception.Message);
        }
        catch (KeyNotFoundException exception)
        {
            return ApiProblems.Problem(
                StatusCodes.Status404NotFound,
                "product_not_found",
                "Product not found.",
                exception.Message);
        }
    }

    private static async Task<IResult> FindProductsAsync(
        string? name,
        string? q,
        int? limit,
        ProductCatalog catalog,
        CancellationToken cancellationToken)
    {
        try
        {
            if (name is null && string.IsNullOrWhiteSpace(q))
            {
                return ApiProblems.Invalid("q", "Give q to search, or name to list the products of one name.");
            }

            IReadOnlyList<StoredProduct> products = name is not null
                ? await catalog.FindStoredByNameAsync(name, cancellationToken)
                : await catalog.SearchStoredAsync(q!, limit ?? DefaultSearchLimit, cancellationToken);
            List<ProductResponse> response = products
                .Select(product => ResponseMapper.ToProductResponse(product))
                .ToList();

            return Results.Ok(response);
        }
        catch (ArgumentException exception)
        {
            return InvalidProduct(exception.Message);
        }
    }

    private static async Task<IResult> GetMyProductsAsync(ProductCatalog catalog, CancellationToken cancellationToken)
    {
        MyProducts mine = await catalog.GetMineAsync(cancellationToken);
        return Results.Ok(new MyProductsResponse(
            mine.Recent.Select(ResponseMapper.ToProductResponse).ToList(),
            mine.Added.Select(ResponseMapper.ToProductResponse).ToList()));
    }

    private static async Task<IResult> ReportProductAsync(
        int id,
        ProductReportRequest? request,
        ProductCatalog catalog,
        CancellationToken cancellationToken)
    {
        if (request?.Reason is not { } text ||
            !Enum.TryParse(text, ignoreCase: false, out ProductReportReason reason) ||
            !Enum.IsDefined(reason) || int.TryParse(text, out _))
        {
            return ApiProblems.Invalid("reason", "The reason must be WrongNutrition, NotFood or Duplicate.");
        }

        return await catalog.ReportAsync(id, reason, cancellationToken) switch
        {
            // a repeated report changes nothing and is not an error for the person who sends it
            ProductReportResult.Accepted or ProductReportResult.AlreadyReported => Results.NoContent(),
            ProductReportResult.DailyLimitReached => ApiProblems.Problem(
                StatusCodes.Status429TooManyRequests,
                "report_limit",
                "Too many reports today.",
                "На сегодня жалоб достаточно. Попробуйте завтра."),
            _ => ApiProblems.Problem(
                StatusCodes.Status404NotFound,
                "product_not_found",
                "Product not found.",
                "Этого продукта уже нет в общей базе.")
        };
    }

    private static IResult InvalidProduct(string message)
    {
        return ApiProblems.Invalid("product", message);
    }
}
