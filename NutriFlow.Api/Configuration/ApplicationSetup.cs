using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.EntityFrameworkCore;
using NutriFlow.Api.Services;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Api.Configuration;

internal static class ApplicationSetup
{
    // the client talks only to this origin; wasm-unsafe-eval lets zxing-wasm compile the barcode reader,
    // blob: covers the camera and microphone previews, and the worker script comes from the same origin
    internal const string ContentSecurityPolicy =
        "default-src 'self'; " +
        "script-src 'self' 'wasm-unsafe-eval'; " +
        "worker-src 'self'; " +
        "style-src 'self'; " +
        "img-src 'self' data: blob:; " +
        "media-src 'self' blob:; " +
        "connect-src 'self'; " +
        "object-src 'none'; " +
        "frame-ancestors 'none'; " +
        "base-uri 'self'; " +
        "form-action 'self'";

    public static async Task ConfigureNutriFlowAsync(
        this WebApplication app,
        string aiProvider,
        bool seedDemoData)
    {
        // behind the reverse proxy the connection comes from the proxy: the client address and https
        // are taken from its headers, but only when the proxy is in ForwardedHeaders:KnownNetworks
        app.UseForwardedHeaders();

        app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments("/api"))
            {
                context.Response.OnStarting(() =>
                {
                    context.Response.Headers.CacheControl = "private, no-store";
                    return Task.CompletedTask;
                });
            }

            await next(context);
        });

        app.UseExceptionHandler(new ExceptionHandlerOptions
        {
            StatusCodeSelector = exception => exception is BadHttpRequestException badRequest
                ? badRequest.StatusCode
                : StatusCodes.Status500InternalServerError
        });

        app.UseStatusCodePages(async statusCodeContext =>
        {
            HttpContext context = statusCodeContext.HttpContext;
            if (context.Request.Path.StartsWithSegments("/api"))
            {
                await Results.Problem(statusCode: context.Response.StatusCode)
                    .ExecuteAsync(context);
            }
        });

        if (app.Configuration.GetValue(
                "Database:ApplyMigrationsOnStartup",
                true))
        {
            await ApplyDatabaseMigrationsAsync(app);
        }

        if (aiProvider.Equals("Fake", StringComparison.OrdinalIgnoreCase) && seedDemoData)
        {
            await SeedDemoDataAsync(app.Services);
        }

        app.Use(async (context, next) =>
        {
            context.Response.Headers["X-Content-Type-Options"] = "nosniff";
            context.Response.Headers["Referrer-Policy"] = "no-referrer";
            context.Response.Headers["Permissions-Policy"] =
                "camera=(), geolocation=(), microphone=(self)";

            bool isDevelopmentSwagger = app.Environment.IsDevelopment() &&
                                        context.Request.Path.StartsWithSegments("/swagger");
            if (!isDevelopmentSwagger)
            {
                context.Response.Headers["Content-Security-Policy"] = ContentSecurityPolicy;
            }

            await next(context);
        });

        app.UseClientHeaderCheck();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseRateLimiter();

        if (app.Environment.IsDevelopment())
        {
            app.MapOpenApi().AllowAnonymous();
            app.UseSwaggerUI(options =>
            {
                options.SwaggerEndpoint("/openapi/v1.json", "NutriFlow API v1");
                // Swagger then passes the same check as the client, and the browser adds the cookie itself
                options.UseRequestInterceptor(
                    $"(request) => {{ request.headers['{AccountsSetup.ClientHeaderName}'] = 'swagger'; return request; }}");
            });
        }

        app.MapHealthChecks(
                "/health/live",
                new HealthCheckOptions
                {
                    Predicate = _ => false
                })
            .AllowAnonymous();
        app.MapHealthChecks(
                "/health/ready",
                new HealthCheckOptions
                {
                    Predicate = registration => registration.Tags.Contains("ready")
                })
            .AllowAnonymous();

        MapClientRoutes(app);
    }

    // the fallback policy would close the client files and its routes too: the sign-in screen and the link
    // from a reset email must open without a cookie. Server paths stay out of the client route instead of
    // getting a catch-all of their own: a catch-all under /api would win over the 405 and 415 that routing
    // gives a known path, while without any endpoint the fallback policy answers 401 and routing 404
    private static void MapClientRoutes(WebApplication app)
    {
        // the manifest is named after this assembly, also when a host (such as a test) renames the application
        string manifest = Path.Combine(
            AppContext.BaseDirectory,
            $"{typeof(ApplicationSetup).Assembly.GetName().Name}.staticwebassets.endpoints.json");
        app.MapStaticAssets(manifest).Add(endpoint => endpoint.Metadata.Add(new AllowAnonymousAttribute()));
        // a stale installed app asks for files of its old version: it needs a 404, not a 401 or the page.
        // without a route of its own a missing file would meet the fallback policy and get a 401
        // limited to GET and HEAD: a catch-all for every method would take the place of the 405 that routing gives
        // a known path called with another method
        app.MapFallback($"{{*path:{ClientFileConstraint.Name}}}", () => Results.NotFound())
            .WithMetadata(new HttpMethodMetadata(["GET", "HEAD"]))
            .ExcludeFromDescription()
            .AllowAnonymous();
        app.MapFallbackToFile(
                $"{{*path:nonfile:{ClientRouteConstraint.Name}}}",
                "index.html",
                new StaticFileOptions
                {
                    OnPrepareResponse = file => file.Context.Response.Headers.CacheControl = "no-cache"
                })
            .AllowAnonymous();
    }

    private static async Task ApplyDatabaseMigrationsAsync(WebApplication app)
    {
        await using AsyncServiceScope scope = app.Services.CreateAsyncScope();
        NutriFlowDbContext dbContext =
            scope.ServiceProvider.GetRequiredService<NutriFlowDbContext>();

        await dbContext.Database.MigrateAsync();
    }

    private static async Task SeedDemoDataAsync(IServiceProvider services)
    {
        await using AsyncServiceScope scope = services.CreateAsyncScope();
        NutriFlowDbContext dbContext =
            scope.ServiceProvider.GetRequiredService<NutriFlowDbContext>();

        await DemoCatalogSeeder.SeedAsync(dbContext);
    }
}
