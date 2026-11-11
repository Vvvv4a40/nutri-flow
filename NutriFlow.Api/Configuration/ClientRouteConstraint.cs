namespace NutriFlow.Api.Configuration;

// the client owns every path without an extension except the ones the server answers itself
internal sealed class ClientRouteConstraint : IRouteConstraint
{
    public const string Name = "clientroute";

    private static readonly string[] ServerPrefixes = ["api", "health", "openapi", "swagger"];

    public bool Match(
        HttpContext? httpContext,
        IRouter? route,
        string routeKey,
        RouteValueDictionary values,
        RouteDirection routeDirection)
    {
        if (!values.TryGetValue(routeKey, out object? value))
        {
            return true;
        }

        string path = Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty;
        string firstSegment = path.Split('/', 2)[0];

        return !ServerPrefixes.Contains(firstSegment, StringComparer.OrdinalIgnoreCase);
    }
}
