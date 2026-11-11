using System.Security.Claims;

namespace NutriFlow.Api.Services.Accounts;

// the owner every store filters by; the cookie handler has already checked the security stamp against the database
public sealed class CurrentUser
{
    private readonly IHttpContextAccessor _accessor;

    public CurrentUser(IHttpContextAccessor accessor)
    {
        _accessor = accessor;
    }

    public Guid Id
    {
        get
        {
            ClaimsPrincipal? principal = _accessor.HttpContext?.User;

            if (principal?.Identity?.IsAuthenticated == true &&
                Guid.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out Guid id))
            {
                return id;
            }

            throw new InvalidOperationException("The request has no signed-in user.");
        }
    }
}
