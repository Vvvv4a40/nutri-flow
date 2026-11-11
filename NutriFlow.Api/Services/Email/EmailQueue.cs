using System.Threading.Channels;

namespace NutriFlow.Api.Services.Email;

public sealed record EmailMessage(string To, string Subject, string TextBody, string HtmlBody, string Kind);

// the endpoints only enqueue: a response for an address with an account must take as long as one without,
// otherwise the time to answer would tell whether the address is registered
public interface IEmailOutbox
{
    void Enqueue(EmailMessage message);
}

public interface IEmailTransport
{
    Task SendAsync(EmailMessage message, CancellationToken cancellationToken);
}

public sealed class EmailQueue : IEmailOutbox
{
    private readonly Channel<EmailMessage> _channel = Channel.CreateBounded<EmailMessage>(
        new BoundedChannelOptions(500) { FullMode = BoundedChannelFullMode.DropWrite });
    private readonly ILogger<EmailQueue> _logger;

    public EmailQueue(ILogger<EmailQueue> logger)
    {
        _logger = logger;
    }

    public ChannelReader<EmailMessage> Reader => _channel.Reader;

    public void Enqueue(EmailMessage message)
    {
        ArgumentNullException.ThrowIfNull(message);

        if (!_channel.Writer.TryWrite(message))
        {
            _logger.LogError("The email queue is full; a {Kind} email was dropped.", message.Kind);
        }
    }
}

public sealed class EmailDeliveryService : BackgroundService
{
    private static readonly TimeSpan SendTimeout = TimeSpan.FromSeconds(30);
    private readonly EmailQueue _queue;
    private readonly IEmailTransport _transport;
    private readonly ILogger<EmailDeliveryService> _logger;

    public EmailDeliveryService(
        EmailQueue queue,
        IEmailTransport transport,
        ILogger<EmailDeliveryService> logger)
    {
        _queue = queue;
        _transport = transport;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (EmailMessage message in _queue.Reader.ReadAllAsync(stoppingToken))
        {
            using CancellationTokenSource timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
            timeout.CancelAfter(SendTimeout);

            try
            {
                await _transport.SendAsync(message, timeout.Token);
            }
            catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
            {
                // the address and the link stay out of the log: only the fact of the failure and its kind
                _logger.LogError(
                    "A {Kind} email was not delivered: {ErrorType}.",
                    message.Kind,
                    exception.GetType().Name);
            }
        }
    }
}
