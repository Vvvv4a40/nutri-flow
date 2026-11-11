using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using NutriFlow.Api.Services.Email;
using NutriFlow.Infrastructure.Persistence;
using NutriFlow.Testing;

namespace NutriFlow.Api.Tests;

internal static partial class TestAuth
{
    public const string ClientHeader = "X-NutriFlow-Client";

    // a client that went through the real login endpoint and keeps the cookie it received
    public static async Task<HttpClient> CreateSignedInClientAsync(
        this WebApplicationFactory<Program> factory,
        string email = TestUsers.OwnerEmail,
        string password = TestUsers.Password)
    {
        HttpClient client = factory.CreateAnonymousClient();
        using HttpResponseMessage response = await client.PostAsJsonAsync(
            "/api/auth/login",
            new { email, password });

        if (response.StatusCode != HttpStatusCode.OK)
        {
            client.Dispose();
            throw new InvalidOperationException(
                $"Sign-in as {email} failed with {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        }

        return client;
    }

    public static HttpClient CreateAnonymousClient(this WebApplicationFactory<Program> factory, bool withClientHeader = true)
    {
        HttpClient client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost/")
        });

        client.DefaultRequestHeaders.Remove(ClientHeader);
        if (withClientHeader)
        {
            client.DefaultRequestHeaders.Add(ClientHeader, "tests");
        }

        return client;
    }

    public static async Task<Guid> AddUserAsync(this WebApplicationFactory<Program> factory, string? email = null)
    {
        await using AsyncServiceScope scope = factory.Services.CreateAsyncScope();
        NutriFlowDbContext dbContext = scope.ServiceProvider.GetRequiredService<NutriFlowDbContext>();
        return await TestUsers.AddAsync(dbContext, Guid.NewGuid(), email);
    }

    // stores are built for the signed-in user of the request; outside a request a test gives them one.
    // The method is synchronous on purpose: an AsyncLocal set here stays visible to the caller
    public static AsyncServiceScope CreateOwnerScope(this WebApplicationFactory<Program> factory, Guid? userId = null)
    {
        AsyncServiceScope scope = factory.Services.CreateAsyncScope();
        ClaimsIdentity identity = new(
            [new Claim(ClaimTypes.NameIdentifier, (userId ?? TestUsers.OwnerId).ToString("D"))],
            IdentityConstants.ApplicationScheme);
        scope.ServiceProvider.GetRequiredService<IHttpContextAccessor>().HttpContext = new DefaultHttpContext
        {
            RequestServices = scope.ServiceProvider,
            User = new ClaimsPrincipal(identity)
        };

        return scope;
    }

    // the link from an email, split into the parts the client sends back
    public static (Guid UserId, string Token) ReadLink(EmailMessage message, string path)
    {
        Match match = EmailLink().Match(message.TextBody);
        Assert.True(match.Success, "The email has no link.");
        Assert.Equal(path, match.Groups["path"].Value);
        return (Guid.Parse(match.Groups["user"].Value), match.Groups["token"].Value);
    }

    [GeneratedRegex(@"https://nutriflow\.test/(?<path>[a-z-]+)\?user=(?<user>[0-9a-f-]{36})&token=(?<token>[A-Za-z0-9_-]+)")]
    private static partial Regex EmailLink();
}

internal sealed class CapturingEmailOutbox : IEmailOutbox
{
    private readonly ConcurrentQueue<EmailMessage> _messages = new();

    public IReadOnlyList<EmailMessage> Messages => _messages.ToArray();

    public void Enqueue(EmailMessage message) => _messages.Enqueue(message);

    public EmailMessage Single(string to, string kind)
    {
        return Assert.Single(Messages, message => message.To == to && message.Kind == kind);
    }
}
