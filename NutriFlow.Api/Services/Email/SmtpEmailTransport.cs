using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;
using MimeKit.Utils;

namespace NutriFlow.Api.Services.Email;

public sealed record SmtpSettings(
    string Host,
    int Port,
    SecureSocketOptions Security,
    string? UserName,
    string? Password,
    string From);

// MailKit instead of System.Net.Mail.SmtpClient, which Microsoft no longer recommends for new code
public sealed class SmtpEmailTransport : IEmailTransport
{
    private readonly SmtpSettings _settings;

    public SmtpEmailTransport(SmtpSettings settings)
    {
        _settings = settings;
    }

    public async Task SendAsync(EmailMessage message, CancellationToken cancellationToken)
    {
        MailboxAddress from = MailboxAddress.Parse(_settings.From);
        MimeMessage mime = new()
        {
            // the sender domain instead of the machine name, which would otherwise end up in every email
            MessageId = MimeUtils.GenerateMessageId(from.Domain)
        };
        mime.From.Add(from);
        mime.To.Add(MailboxAddress.Parse(message.To));
        mime.Subject = message.Subject;
        mime.Body = new BodyBuilder
        {
            TextBody = message.TextBody,
            HtmlBody = message.HtmlBody
        }.ToMessageBody();

        using SmtpClient client = new();
        await client.ConnectAsync(_settings.Host, _settings.Port, _settings.Security, cancellationToken);

        if (!string.IsNullOrEmpty(_settings.UserName))
        {
            await client.AuthenticateAsync(_settings.UserName, _settings.Password ?? string.Empty, cancellationToken);
        }

        await client.SendAsync(mime, cancellationToken);
        await client.DisconnectAsync(true, cancellationToken);
    }
}
