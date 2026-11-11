using System.Net;
using System.Text;
using Microsoft.AspNetCore.WebUtilities;

namespace NutriFlow.Api.Services.Email;

// links come from App:PublicUrl and never from the request Host header:
// otherwise a forged Host would put an attacker's address with a valid reset token into the email
public sealed class AccountEmails
{
    public const string ConfirmationKind = "confirmation";
    public const string AlreadyRegisteredKind = "already-registered";
    public const string PasswordResetKind = "password-reset";

    private readonly Uri _publicUrl;
    private readonly IEmailOutbox _outbox;

    public AccountEmails(PublicUrl publicUrl, IEmailOutbox outbox)
    {
        _publicUrl = publicUrl.Value;
        _outbox = outbox;
    }

    public void SendConfirmation(string to, Guid userId, string token)
    {
        string link = BuildLink("confirm-email", userId, token);
        _outbox.Enqueue(Build(
            to,
            "Подтвердите почту для NutriFlow",
            ConfirmationKind,
            "Чтобы войти в NutriFlow, подтвердите почту по ссылке:",
            link,
            "Подтвердить почту",
            "Ссылка действует сутки. Если вы не регистрировались в NutriFlow, просто удалите это письмо."));
    }

    public void SendAlreadyRegistered(string to)
    {
        string link = new Uri(_publicUrl, "forgot-password").ToString();
        _outbox.Enqueue(Build(
            to,
            "Аккаунт NutriFlow уже есть",
            AlreadyRegisteredKind,
            "Кто-то, возможно вы, попробовал зарегистрироваться в NutriFlow с этой почтой. Аккаунт с ней уже есть: войдите в приложении. Если забыли пароль, задайте новый:",
            link,
            "Задать новый пароль",
            "Если это были не вы, ничего делать не нужно."));
    }

    public void SendPasswordReset(string to, Guid userId, string token)
    {
        string link = BuildLink("reset-password", userId, token);
        _outbox.Enqueue(Build(
            to,
            "Новый пароль для NutriFlow",
            PasswordResetKind,
            "Чтобы задать новый пароль для NutriFlow, откройте ссылку:",
            link,
            "Задать новый пароль",
            "Ссылка действует сутки. Если вы не просили новый пароль, просто удалите это письмо: старый пароль продолжит работать."));
    }

    private string BuildLink(string path, Guid userId, string token)
    {
        // Identity tokens contain + and /, so they travel in the URL as base64url
        string encodedToken = WebEncoders.Base64UrlEncode(Encoding.UTF8.GetBytes(token));
        string relative = QueryHelpers.AddQueryString(
            path,
            new Dictionary<string, string?>
            {
                ["user"] = userId.ToString("D"),
                ["token"] = encodedToken
            });

        return new Uri(_publicUrl, relative).ToString();
    }

    public static string? DecodeToken(string? encodedToken)
    {
        if (string.IsNullOrWhiteSpace(encodedToken))
        {
            return null;
        }

        try
        {
            return Encoding.UTF8.GetString(WebEncoders.Base64UrlDecode(encodedToken));
        }
        catch (FormatException)
        {
            return null;
        }
    }

    private static EmailMessage Build(
        string to,
        string subject,
        string kind,
        string lead,
        string link,
        string action,
        string footer)
    {
        string text = $"""
            {lead}
            {link}

            {footer}

            NutriFlow
            """;
        string encodedLink = WebUtility.HtmlEncode(link);
        string html = $"""
            <p>{WebUtility.HtmlEncode(lead)}</p>
            <p><a href="{encodedLink}">{WebUtility.HtmlEncode(action)}</a></p>
            <p>Если кнопка не открывается, скопируйте адрес в браузер:<br>{encodedLink}</p>
            <p>{WebUtility.HtmlEncode(footer)}</p>
            <p>NutriFlow</p>
            """;

        return new EmailMessage(to, subject, text, html, kind);
    }
}

public sealed record PublicUrl(Uri Value);
