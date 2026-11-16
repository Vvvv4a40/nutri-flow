using NutriFlow.Infrastructure.Ai;

namespace NutriFlow.Api.Services.Ai;

// the shared key has a few tokens a minute for everyone, so only a few requests go to the provider at once. A slot
// is held for one attempt only: a request that waits out a 429 lets the others through meanwhile
public sealed class SharedAiGate : IDisposable
{
    private static readonly TimeSpan RetryAfter = TimeSpan.FromSeconds(10);
    private readonly SemaphoreSlim _slots;
    private readonly TimeSpan _queueTimeout;

    public SharedAiGate(AiQuotaSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);

        _slots = new SemaphoreSlim(settings.SharedConcurrency, settings.SharedConcurrency);
        _queueTimeout = TimeSpan.FromSeconds(settings.SharedQueueSeconds);
    }

    public async Task<IDisposable> EnterAsync(CancellationToken cancellationToken)
    {
        if (!await _slots.WaitAsync(_queueTimeout, cancellationToken))
        {
            throw new AiBusyException(RetryAfter);
        }

        return new Slot(_slots);
    }

    public void Dispose() => _slots.Dispose();

    private sealed class Slot(SemaphoreSlim slots) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                slots.Release();
            }
        }
    }
}
