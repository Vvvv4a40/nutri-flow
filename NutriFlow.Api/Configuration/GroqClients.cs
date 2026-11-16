using System.Net;
using System.Net.Http.Headers;
using NutriFlow.Api.Services.Ai;
using NutriFlow.Infrastructure.Ai;

namespace NutriFlow.Api.Configuration;

// two clients over one transport, as on the phone: the main text model gives up on its limit at once because the
// reserve answers instead, everything else may wait a little for the limit to pass
internal sealed class GroqClients : IDisposable
{
    public const string TransportName = "Groq";
    private static readonly TimeSpan RateLimitWait = TimeSpan.FromSeconds(25);

    public GroqClients(
        IHttpClientFactory httpClientFactory, Uri baseAddress, GroqRetryDelay? retryDelay, GroqKeys keys)
    {
        ArgumentNullException.ThrowIfNull(httpClientFactory);
        ArgumentNullException.ThrowIfNull(keys);
        Func<TimeSpan, CancellationToken, Task> delay = retryDelay is null ? Task.Delay : retryDelay.Invoke;
        Immediate = Create(httpClientFactory, baseAddress, TimeSpan.Zero, delay, keys);
        Waiting = Create(httpClientFactory, baseAddress, RateLimitWait, delay, keys);
    }

    public HttpClient Immediate { get; }

    public HttpClient Waiting { get; }

    public void Dispose()
    {
        Immediate.Dispose();
        Waiting.Dispose();
    }

    private static HttpClient Create(
        IHttpClientFactory httpClientFactory, Uri baseAddress, TimeSpan maximumRateLimitWait,
        Func<TimeSpan, CancellationToken, Task> delay, GroqKeys keys)
    {
        // the key goes on every attempt rather than on the transport: the transport is shared by all users
        HttpClient keyed = new(new GroqKeyHandler(httpClientFactory.CreateClient(TransportName), keys))
        {
            Timeout = Timeout.InfiniteTimeSpan
        };
        return new HttpClient(new GroqRetryHandler(keyed, maximumRateLimitWait, delay))
        {
            BaseAddress = baseAddress,
            // every attempt has the timeout of the transport, this one would cut the retries short
            Timeout = Timeout.InfiniteTimeSpan
        };
    }
}

// which key a request of this user carries: their own, or the shared one under the gate
internal sealed class GroqKeys(AiAccess access, string sharedKey, SharedAiGate gate)
{
    public AiAccess Access { get; } = access;

    public string SharedKey { get; } = sharedKey;

    public SharedAiGate Gate { get; } = gate;
}

internal sealed class GroqKeyHandler(HttpClient transport, GroqKeys keys) : HttpMessageHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage message, CancellationToken cancellationToken)
    {
        // the client in front has marked this message as sent, the transport needs its own
        HttpRequestMessage request = Copy(message);
        string? personalKey = await keys.Access.GetPersonalKeyAsync(cancellationToken);
        if (personalKey is not null)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", personalKey);
            HttpResponseMessage response = await transport.SendAsync(
                request, HttpCompletionOption.ResponseContentRead, cancellationToken);
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                // the user's key no longer works; falling back to the shared key would hide that from them
                response.Dispose();
                throw new AiKeyRejectedException();
            }

            return response;
        }

        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", keys.SharedKey);
        using IDisposable slot = await keys.Gate.EnterAsync(cancellationToken);
        return await transport.SendAsync(request, HttpCompletionOption.ResponseContentRead, cancellationToken);
    }

    // the content is shared and disposed with the original message, as in GroqRetryHandler
    private static HttpRequestMessage Copy(HttpRequestMessage message)
    {
        HttpRequestMessage copy = new(message.Method, message.RequestUri) { Content = message.Content };
        foreach ((string name, IEnumerable<string> values) in message.Headers)
        {
            copy.Headers.TryAddWithoutValidation(name, values);
        }

        return copy;
    }
}
