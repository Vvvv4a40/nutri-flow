using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Infrastructure;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using NutriFlow.Testing;

namespace NutriFlow.Api.Tests;

public sealed class EndpointSecurityTests
{
    // everything else needs a signed-in user; a new open endpoint has to be added here on purpose
    private static readonly string[] OpenEndpoints =
    [
        "POST /api/auth/register",
        "POST /api/auth/login",
        "POST /api/auth/confirm-email",
        "POST /api/auth/resend-confirmation",
        "POST /api/auth/forgot-password",
        "POST /api/auth/reset-password",
        "POST /api/auth/logout",
        "GET /api/auth/operator",
        "* /health/live",
        "* /health/ready",
        "GET /openapi/{documentName}.json",
        "GET,HEAD {*path:clientfile}",
        "GET,HEAD {*path:nonfile:clientroute}"
    ];

    [Fact]
    public async Task EveryEndpoint_RequiresSignInUnlessItIsOnTheOpenList()
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient _ = factory.CreateClient();
        IAuthorizationPolicyProvider policies = factory.Services.GetRequiredService<IAuthorizationPolicyProvider>();
        RouteEndpoint[] endpoints = factory.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .OfType<RouteEndpoint>()
            .ToArray();
        List<string> open = [];

        foreach (RouteEndpoint endpoint in endpoints)
        {
            string methods = endpoint.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods is { Count: > 0 } list
                ? string.Join(",", list)
                : "*";
            string name = $"{methods} {endpoint.RoutePattern.RawText}";

            if (endpoint.Metadata.GetMetadata<IAllowAnonymous>() is not null)
            {
                open.Add(name);
                continue;
            }

            // the same combination the authorization middleware makes: no rule of its own means the fallback policy
            AuthorizationPolicy? policy = await AuthorizationPolicy.CombineAsync(
                policies,
                endpoint.Metadata.GetOrderedMetadata<IAuthorizeData>(),
                endpoint.Metadata.GetOrderedMetadata<AuthorizationPolicy>());
            Assert.True(
                policy?.Requirements.OfType<DenyAnonymousAuthorizationRequirement>().Any() == true,
                $"{name} is open to anonymous requests.");
        }

        Assert.Equal(OpenEndpoints.Order(), open.Distinct().Order());
        Assert.Contains(endpoints, endpoint => endpoint.RoutePattern.RawText == "/api/admin/invites");
    }

    [Theory]
    [InlineData("GET", "/api/auth/me")]
    [InlineData("GET", "/api/capabilities")]
    [InlineData("GET", "/api/daily-progress/2026-10-05")]
    [InlineData("GET", "/api/products?q=a")]
    [InlineData("GET", "/api/saved-dishes")]
    [InlineData("GET", "/api/account/settings")]
    [InlineData("DELETE", "/api/account")]
    [InlineData("POST", "/api/meal-sessions")]
    [InlineData("GET", "/api/admin/invites")]
    [InlineData("GET", "/api/unknown")]
    [InlineData("POST", "/api/unknown")]
    public async Task AnonymousRequest_ToServerPath_GetsProblem401(string method, string path)
    {
        await using TestApiFactory factory = new(seedDemoData: false);
        using HttpClient client = factory.CreateAnonymousClient();

        using HttpResponseMessage response = await client.SendAsync(new HttpRequestMessage(new HttpMethod(method), path)
        {
            Content = method == "GET" ? null : JsonContent.Create(new { })
        });

        await AccountApiTests.AssertProblemAsync(response, HttpStatusCode.Unauthorized, "unauthorized");
    }

    [Fact]
    public async Task ClientRoutes_OpenWithoutSignInButServerPathsDoNot()
    {
        string webRoot = Directory.CreateTempSubdirectory("nutriflow-webroot-").FullName;
        await File.WriteAllTextAsync(Path.Combine(webRoot, "index.html"), "<!doctype html><title>NutriFlow</title>");

        try
        {
            await using TestApiFactory factory = new(
                seedDemoData: false,
                settings: new Dictionary<string, string?> { [WebHostDefaults.WebRootKey] = webRoot });
            using HttpClient anonymous = factory.CreateAnonymousClient();

            foreach (string path in new[] { "/", "/reset-password?user=1&token=2", "/confirm-email", "/products" })
            {
                using HttpResponseMessage page = await anonymous.GetAsync(path);
                Assert.Equal(HttpStatusCode.OK, page.StatusCode);
                Assert.Equal("text/html", page.Content.Headers.ContentType?.MediaType);
                // an installed app must not keep an old index.html that points to files of a removed version
                Assert.True(page.Headers.CacheControl?.NoCache, path);
            }

            Assert.Equal(HttpStatusCode.NotFound, (await anonymous.GetAsync("/assets/missing-1234.js")).StatusCode);
            await AccountApiTests.AssertProblemAsync(await anonymous.GetAsync("/api/unknown"), HttpStatusCode.Unauthorized, "unauthorized");

            using HttpClient signedIn = await factory.CreateSignedInClientAsync();
            using JsonDocument missing = await AccountApiTests.AssertProblemAsync(
                await signedIn.GetAsync("/api/unknown"), HttpStatusCode.NotFound, "not_found");
            // a known path keeps the answers routing gives it instead of turning into the page or a 404
            Assert.Equal(HttpStatusCode.MethodNotAllowed, (await signedIn.DeleteAsync("/api/capabilities")).StatusCode);
        }
        finally
        {
            Directory.Delete(webRoot, recursive: true);
        }
    }

    [Fact]
    public async Task SignInRateLimit_CountsRequestsPerAddress()
    {
        await using TestApiFactory factory = CreateLimitedFactory();
        using HttpClient client = factory.CreateAnonymousClient();

        for (int attempt = 0; attempt < 3; attempt++)
        {
            using HttpResponseMessage allowed = await LoginFromAsync(client, "198.51.100.7", forwardedFor: null);
            Assert.Equal(HttpStatusCode.Unauthorized, allowed.StatusCode);
        }

        using JsonDocument limited = await AccountApiTests.AssertProblemAsync(
            await LoginFromAsync(client, "198.51.100.7", forwardedFor: null), HttpStatusCode.TooManyRequests, "too_many_requests");
        Assert.Equal(HttpStatusCode.Unauthorized, (await LoginFromAsync(client, "198.51.100.8", forwardedFor: null)).StatusCode);
        // registration and the reset share the same limit, so they cannot be used to keep guessing
        Assert.Equal(HttpStatusCode.TooManyRequests, (await client.SendAsync(WithAddress(
            new HttpRequestMessage(HttpMethod.Post, "/api/auth/forgot-password") { Content = JsonContent.Create(new { email = "a@b.test" }) },
            "198.51.100.7",
            null))).StatusCode);
    }

    [Fact]
    public async Task SignInRateLimit_BehindTrustedProxy_SeesEachClient()
    {
        await using TestApiFactory factory = CreateLimitedFactory();
        using HttpClient client = factory.CreateAnonymousClient();

        for (int attempt = 0; attempt < 3; attempt++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await LoginFromAsync(client, "10.20.0.2", "203.0.113.1")).StatusCode);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await LoginFromAsync(client, "10.20.0.2", "203.0.113.1")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await LoginFromAsync(client, "10.20.0.2", "203.0.113.2")).StatusCode);
    }

    [Fact]
    public async Task SignInRateLimit_IgnoresForwardedHeadersFromUntrustedAddresses()
    {
        await using TestApiFactory factory = CreateLimitedFactory();
        using HttpClient client = factory.CreateAnonymousClient();

        // a client cannot get a fresh limit by inventing a new X-Forwarded-For on every request
        for (int attempt = 0; attempt < 3; attempt++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized,
                (await LoginFromAsync(client, "198.51.100.9", $"203.0.113.{attempt + 10}")).StatusCode);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await LoginFromAsync(client, "198.51.100.9", "203.0.113.99")).StatusCode);
    }

    private static TestApiFactory CreateLimitedFactory()
    {
        return new TestApiFactory(
            seedDemoData: false,
            settings: new Dictionary<string, string?>
            {
                ["Auth:RateLimit:PermitLimit"] = "3",
                ["Auth:RateLimit:WindowSeconds"] = "600",
                ["ForwardedHeaders:KnownNetworks:0"] = "10.20.0.0/24"
            },
            configureServices: services => services.AddSingleton<IStartupFilter, RemoteAddressFilter>());
    }

    private static Task<HttpResponseMessage> LoginFromAsync(HttpClient client, string address, string? forwardedFor)
    {
        HttpRequestMessage request = new(HttpMethod.Post, "/api/auth/login")
        {
            Content = JsonContent.Create(new { email = TestUsers.OwnerEmail, password = "not the password" })
        };
        return client.SendAsync(WithAddress(request, address, forwardedFor));
    }

    private static HttpRequestMessage WithAddress(HttpRequestMessage request, string address, string? forwardedFor)
    {
        request.Headers.Add(RemoteAddressFilter.Header, address);
        if (forwardedFor is not null)
        {
            request.Headers.Add("X-Forwarded-For", forwardedFor);
            request.Headers.Add("X-Forwarded-Proto", "https");
        }

        return request;
    }

    // the in-memory server has no network connection: the test says which address the request comes from
    private sealed class RemoteAddressFilter : IStartupFilter
    {
        public const string Header = "X-Test-Remote-Address";

        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
        {
            return app =>
            {
                app.Use(async (context, nextMiddleware) =>
                {
                    if (IPAddress.TryParse(context.Request.Headers[Header], out IPAddress? address))
                    {
                        context.Connection.RemoteIpAddress = address;
                    }

                    await nextMiddleware(context);
                });
                next(app);
            };
        }
    }
}
