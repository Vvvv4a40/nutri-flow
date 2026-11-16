using System.Net;
using System.Net.Http.Headers;

namespace NutriFlow.Infrastructure.Ai;

public enum AiKeyCheck
{
    Accepted,
    Rejected
}

// a key is saved only after groq accepted it: listing the models costs no tokens. A 429 still proves the key, groq
// checks it before the limits. Any other failure says nothing about the key and is thrown as unavailable
public sealed class GroqKeyVerifier(HttpClient transport)
{
    public async Task<AiKeyCheck> VerifyAsync(string apiKey, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(apiKey);

        using HttpRequestMessage request = new(HttpMethod.Get, "models");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
        using HttpResponseMessage response = await transport.SendAsync(
            request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);

        return response.StatusCode switch
        {
            HttpStatusCode.OK or HttpStatusCode.TooManyRequests => AiKeyCheck.Accepted,
            HttpStatusCode.Unauthorized => AiKeyCheck.Rejected,
            _ => throw new HttpRequestException("The AI provider could not check the key.", null, response.StatusCode)
        };
    }
}
