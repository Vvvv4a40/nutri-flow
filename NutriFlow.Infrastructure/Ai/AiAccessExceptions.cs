using System.Net;

namespace NutriFlow.Infrastructure.Ai;

// the provider refused the user's own key; the request is not repeated with the shared key, the user decides
public sealed class AiKeyRejectedException()
    : HttpRequestException("The AI provider rejected the user's own key.", null, HttpStatusCode.Unauthorized);

// every slot of the shared key stayed busy for longer than a request may wait
public sealed class AiBusyException(TimeSpan retryAfter)
    : HttpRequestException("Every request slot of the shared AI key is busy.", null, HttpStatusCode.ServiceUnavailable)
{
    public TimeSpan RetryAfter { get; } = retryAfter;
}
