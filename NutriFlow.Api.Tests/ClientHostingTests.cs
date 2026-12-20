using System.Net;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;

namespace NutriFlow.Api.Tests;

// what the server adds around the client files; the container check (scripts/Test-Compose.ps1) covers the same
// behind Caddy, because the static asset manifest exists only in a published build
public sealed class ClientHostingTests
{
    [Fact]
    public async Task ContentSecurityPolicy_AllowsWhatTheClientNeedsAndNothingMore()
    {
        using WebRoot webRoot = new();
        await using TestApiFactory factory = webRoot.CreateFactory();
        using HttpClient anonymous = factory.CreateAnonymousClient();

        foreach (string path in new[] { "/", "/reset-password", "/health/live", "/api/capabilities" })
        {
            using HttpResponseMessage response = await anonymous.GetAsync(path);
            string policy = Assert.Single(response.Headers.GetValues("Content-Security-Policy"));

            Assert.Contains("default-src 'self'", policy, StringComparison.Ordinal);
            // the barcode reader compiles WebAssembly; plain script evaluation stays forbidden
            Assert.Contains("script-src 'self' 'wasm-unsafe-eval';", policy, StringComparison.Ordinal);
            Assert.Contains("worker-src 'self';", policy, StringComparison.Ordinal);
            Assert.Contains("connect-src 'self';", policy, StringComparison.Ordinal);
            Assert.Contains("media-src 'self' blob:;", policy, StringComparison.Ordinal);
            Assert.Contains("frame-ancestors 'none'", policy, StringComparison.Ordinal);
            Assert.DoesNotContain("'unsafe-inline'", policy, StringComparison.Ordinal);
            Assert.DoesNotMatch(new Regex("(?<!wasm-)unsafe-eval"), policy);
            Assert.DoesNotContain("http:", policy, StringComparison.Ordinal);
            Assert.DoesNotContain("https:", policy, StringComparison.Ordinal);
        }
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/reset-password")]
    [InlineData("/register")]
    public async Task ClientRoute_ReturnsThePageWithoutAuthentication(string path)
    {
        using WebRoot webRoot = new();
        await using TestApiFactory factory = webRoot.CreateFactory();
        using HttpClient anonymous = factory.CreateAnonymousClient();

        using HttpResponseMessage response = await anonymous.GetAsync(path);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
        Assert.Contains("<title>NutriFlow</title>", await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("/missing.png")]
    [InlineData("/icons/missing.png")]
    [InlineData("/service-worker.js")]
    [InlineData("/assets/missing-1234.js")]
    [InlineData("/assets/missing-1234.wasm")]
    public async Task MissingFileWithExtension_IsNotFoundInsteadOfThePage(string path)
    {
        using WebRoot webRoot = new();
        await using TestApiFactory factory = webRoot.CreateFactory();
        using HttpClient anonymous = factory.CreateAnonymousClient();

        // the page here would pass for a file, and an installed app would then fail its integrity check
        using HttpResponseMessage response = await anonymous.GetAsync(path);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.NotEqual("text/html", response.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public void AppSettings_LeaveGroqModelsToTheCodeDefaults()
    {
        // a model named here would win over GroqModels, and the production server would keep using a retired one
        IConfiguration settings = new ConfigurationBuilder()
            .AddJsonFile(Path.Combine(AppContext.BaseDirectory, "appsettings.json"))
            .Build();

        Assert.Null(settings["Ai:Groq:TextModel"]);
        Assert.Null(settings["Ai:Groq:ReserveTextModel"]);
        Assert.Null(settings["Ai:Groq:VisionModel"]);
    }

    private sealed class WebRoot : IDisposable
    {
        private readonly string _path = Directory.CreateTempSubdirectory("nutriflow-webroot-").FullName;

        public WebRoot()
        {
            File.WriteAllText(Path.Combine(_path, "index.html"), "<!doctype html><title>NutriFlow</title>");
        }

        public TestApiFactory CreateFactory() => new(
            seedDemoData: false,
            settings: new Dictionary<string, string?> { [WebHostDefaults.WebRootKey] = _path });

        public void Dispose() => Directory.Delete(_path, recursive: true);
    }
}
