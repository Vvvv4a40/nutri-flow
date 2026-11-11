namespace NutriFlow.Api.Endpoints;

internal static class AccountProblems
{
    public static IResult InvalidCredentials() => ApiProblems.Problem(
        StatusCodes.Status401Unauthorized,
        "invalid_credentials",
        "Sign-in failed.",
        "Неверная почта или пароль.");

    public static IResult LockedOut() => ApiProblems.Problem(
        StatusCodes.Status403Forbidden,
        "account_locked",
        "Too many attempts.",
        "Слишком много попыток. Повторите через 15 минут.");

    public static IResult EmailNotConfirmed(string email) => ApiProblems.Problem(
        StatusCodes.Status403Forbidden,
        "email_not_confirmed",
        "The email is not confirmed.",
        $"Сначала подтвердите почту. Письмо отправлено на {email}.");

    public static IResult InvalidInvite() => ApiProblems.Problem(
        StatusCodes.Status400BadRequest,
        "invite_invalid",
        "The invite code is not valid.",
        "Код не подошёл. Проверьте его или попросите новый.");

    public static IResult LinkExpired() => ApiProblems.Problem(
        StatusCodes.Status400BadRequest,
        "link_expired",
        "The link is no longer valid.",
        "Ссылка устарела. Запросите новое письмо.");

    public static IResult PasswordIncorrect() => ApiProblems.Problem(
        StatusCodes.Status400BadRequest,
        "password_incorrect",
        "The password is incorrect.",
        "Неверный пароль.");
}
