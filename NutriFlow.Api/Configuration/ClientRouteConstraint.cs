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
        return !values.TryGetValue(routeKey, out object? value) || !IsServerPath(value);
    }

    internal static bool IsServerPath(object? value)
    {
        string path = Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty;
        string firstSegment = path.Split('/', 2)[0];

        return ServerPrefixes.Contains(firstSegment, StringComparer.OrdinalIgnoreCase);
    }
}

// a path whose last segment has an extension is a file of the client, which the server either has or does not
internal sealed class ClientFileConstraint : IRouteConstraint
{
    public const string Name = "clientfile";

    public bool Match(
        HttpContext? httpContext,
        IRouter? route,
        string routeKey,
        RouteValueDictionary values,
        RouteDirection routeDirection)
    {
        if (!values.TryGetValue(routeKey, out object? value) || ClientRouteConstraint.IsServerPath(value))
        {
            return false;
        }

        string path = Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty;
        string lastSegment = path[(path.LastIndexOf('/') + 1)..];

        return lastSegment.Contains('.', StringComparison.Ordinal);
    }
}
