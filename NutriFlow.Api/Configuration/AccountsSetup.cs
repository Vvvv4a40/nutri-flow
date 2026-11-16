using System.Security.Claims;
using MailKit.Security;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;
using NutriFlow.Api.Endpoints;
using NutriFlow.Api.Services.Accounts;
using NutriFlow.Api.Services.Email;
using NutriFlow.Infrastructure.Accounts;
using NutriFlow.Infrastructure.Persistence;
using IPNetwork = System.Net.IPNetwork;

namespace NutriFlow.Api.Configuration;

internal static class AccountsSetup
{
    public const string AdminPolicy = "Admin";
    public const string AuthRateLimitPolicy = "auth";
    public const string ClientHeaderName = "X-NutriFlow-Client";
    public const string CookieName = "NutriFlow.Auth";

    public static void AddNutriFlowAccounts(this WebApplicationBuilder builder)
    {
        IServiceCollection services = builder.Services;

        services.AddIdentityCore<AppUser>(options =>
            {
                // length instead of composition rules: they lead to Password1! rather than to strong passwords
                options.Password.RequiredLength = AccountRules.MinimumPasswordLength;
                options.Password.RequireDigit = false;
                options.Password.RequireLowercase = false;
                options.Password.RequireUppercase = false;
                options.Password.RequireNonAlphanumeric = false;
                options.Password.RequiredUniqueChars = 1;
                options.Lockout.MaxFailedAccessAttempts = 5;
                options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
                options.Lockout.AllowedForNewUsers = true;
                options.User.RequireUniqueEmail = true;
                // the user name is the email, which the endpoints have already checked
                options.User.AllowedUserNameCharacters = string.Empty;
                // checked by the login endpoint after the password, so the reply does not reveal the address to strangers
                options.SignIn.RequireConfirmedEmail = false;
            })
            .AddEntityFrameworkStores<NutriFlowDbContext>()
            .AddSignInManager()
            .AddDefaultTokenProviders();

        services.AddAuthentication(IdentityConstants.ApplicationScheme)
            .AddIdentityCookies();
        services.ConfigureApplicationCookie(options =>
        {
            options.Cookie.Name = CookieName;
            // scripts cannot read the cookie, so an XSS cannot steal the sign-in
            options.Cookie.HttpOnly = true;
            options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
            // not sent with cross-site POSTs; the client header below covers the rest
            options.Cookie.SameSite = SameSiteMode.Lax;
            options.ExpireTimeSpan = TimeSpan.FromDays(30);
            options.SlidingExpiration = true;
            // an API answers with a status instead of redirecting to a login page
            options.Events.OnRedirectToLogin = context =>
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return Task.CompletedTask;
            };
            options.Events.OnRedirectToAccessDenied = context =>
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return Task.CompletedTask;
            };
            options.Events.OnValidatePrincipal = ValidateSecurityStampAsync;
        });

        // the keys sign the cookies; without a folder that outlives the process every restart signs everyone out
        string keysPath = Path.GetFullPath(
            builder.Configuration["DataProtection:KeysPath"] ?? "data/dp-keys",
            builder.Environment.ContentRootPath);
        services.AddDataProtection()
            .SetApplicationName("NutriFlow")
            .PersistKeysToFileSystem(new DirectoryInfo(keysPath));

        AdminEmails adminEmails = new(
            builder.Configuration.GetSection("Admin:Emails").Get<string[]>() ?? []);
        services.AddSingleton(adminEmails);
        // any endpoint without its own rule requires a signed-in user, so a new endpoint is closed by default
        services.AddAuthorizationBuilder()
            .SetFallbackPolicy(new AuthorizationPolicyBuilder()
                .RequireAuthenticatedUser()
                .Build())
            .AddPolicy(AdminPolicy, policy => policy
                .RequireAuthenticatedUser()
                .RequireAssertion(context => adminEmails.Contains(context.User.FindFirstValue(ClaimTypes.Email))));

        services.Configure<ForwardedHeadersOptions>(options =>
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
            // only the reverse proxy may say who the client is; headers from anyone else are ignored
            foreach (string network in builder.Configuration.GetSection("ForwardedHeaders:KnownNetworks").Get<string[]>() ?? [])
            {
                options.KnownIPNetworks.Add(IPNetwork.Parse(network));
            }
        });

        services.Configure<RouteOptions>(options =>
        {
            options.SetParameterPolicy<ClientRouteConstraint>(ClientRouteConstraint.Name);
            options.SetParameterPolicy<ClientFileConstraint>(ClientFileConstraint.Name);
        });
        services.AddHttpContextAccessor();
        services.AddScoped<CurrentUser>();
        services.AddScoped<InviteStore>();
        services.AddScoped<AccountDataEraser>();
        services.AddScoped<RegistrationService>();
        services.AddScoped(serviceProvider => new UserSettingsStore(
            serviceProvider.GetRequiredService<NutriFlowDbContext>(),
            serviceProvider.GetRequiredService<CurrentUser>().Id));
        services.AddSingleton(serviceProvider => new DummyPasswordHash(
            new PasswordHasher<AppUser>(serviceProvider.GetRequiredService<IOptions<PasswordHasherOptions>>())
                .HashPassword(new AppUser(), Guid.NewGuid().ToString("N"))));

        ConfigureEmail(builder);
        ConfigureOperator(builder);
    }

    // the policy must name the operator and the contact, and they are a person's data: they come from the server
    // settings, not from the public repository. outside development an unset value stops the start
    private static void ConfigureOperator(WebApplicationBuilder builder)
    {
        bool isDevelopment = builder.Environment.IsDevelopment();

        string Read(string key)
        {
            string? value = builder.Configuration[$"Operator:{key}"];
            if (!string.IsNullOrWhiteSpace(value))
            {
                return value.Trim();
            }

            return isDevelopment
                ? $"[set Operator:{key}]"
                : throw new InvalidOperationException($"Operator:{key} must be configured: the privacy policy shows it.");
        }

        builder.Services.AddSingleton(new OperatorInfo(Read("Name"), Read("Contact"), Read("HostingCountry")));
    }

    private static void ConfigureEmail(WebApplicationBuilder builder)
    {
        IConfiguration configuration = builder.Configuration;
        bool isDevelopment = builder.Environment.IsDevelopment();

        // Mailpit from compose.dev.yml catches the development emails
        string? publicUrl = configuration["App:PublicUrl"] ?? (isDevelopment ? "http://localhost:5173/" : null);
        if (publicUrl is null ||
            !Uri.TryCreate(publicUrl.EndsWith('/') ? publicUrl : publicUrl + "/", UriKind.Absolute, out Uri? publicUri) ||
            (publicUri.Scheme != Uri.UriSchemeHttps && publicUri.Scheme != Uri.UriSchemeHttp))
        {
            throw new InvalidOperationException("App:PublicUrl must be the absolute address the emails link to.");
        }

        string? host = configuration["Email:Smtp:Host"] ?? (isDevelopment ? "127.0.0.1" : null);
        string? from = configuration["Email:From"] ?? (isDevelopment ? "NutriFlow <no-reply@nutriflow.localhost>" : null);
        if (string.IsNullOrWhiteSpace(host) || string.IsNullOrWhiteSpace(from))
        {
            throw new InvalidOperationException("Email:Smtp:Host and Email:From must be configured.");
        }

        SmtpSettings smtp = new(
            host,
            configuration.GetValue("Email:Smtp:Port", isDevelopment ? 1025 : 587),
            configuration.GetValue(
                "Email:Smtp:Security",
                isDevelopment ? SecureSocketOptions.None : SecureSocketOptions.StartTls),
            configuration["Email:Smtp:UserName"],
            configuration["Email:Smtp:Password"],
            from);

        builder.Services.AddSingleton(new PublicUrl(publicUri));
        builder.Services.AddSingleton(smtp);
        builder.Services.AddSingleton<IEmailTransport, SmtpEmailTransport>();
        builder.Services.AddSingleton<EmailQueue>();
        builder.Services.AddSingleton<IEmailOutbox>(serviceProvider => serviceProvider.GetRequiredService<EmailQueue>());
        builder.Services.AddHostedService<EmailDeliveryService>();
        builder.Services.AddScoped<AccountEmails>();
    }

    // every request compares the security stamp in the cookie with the database, so a password reset or a deleted
    // account signs out other devices at once. the stock validator would also reissue the cookie on each request:
    // a slow answer to a signed-out account could then write its cookie back over the next person's sign-in
    private static async Task ValidateSecurityStampAsync(CookieValidatePrincipalContext context)
    {
        IServiceProvider services = context.HttpContext.RequestServices;
        UserManager<AppUser> users = services.GetRequiredService<UserManager<AppUser>>();
        string stampClaim = services.GetRequiredService<IOptions<IdentityOptions>>().Value.ClaimsIdentity.SecurityStampClaimType;
        string? userId = context.Principal is null ? null : users.GetUserId(context.Principal);
        AppUser? user = userId is null ? null : await users.FindByIdAsync(userId);

        if (user is null ||
            context.Principal?.FindFirstValue(stampClaim) is not { } stamp ||
            stamp != await users.GetSecurityStampAsync(user))
        {
            context.RejectPrincipal();
            await context.HttpContext.SignOutAsync(IdentityConstants.ApplicationScheme);
        }
    }

    // a page of another site can submit a form or an image request with the cookie, but it cannot add
    // a custom header without a CORS preflight, which this API never allows
    public static void UseClientHeaderCheck(this WebApplication app)
    {
        app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments("/api") &&
                !HttpMethods.IsGet(context.Request.Method) &&
                !HttpMethods.IsHead(context.Request.Method) &&
                !HttpMethods.IsOptions(context.Request.Method) &&
                string.IsNullOrWhiteSpace(context.Request.Headers[ClientHeaderName]))
            {
                await ApiProblems.Problem(
                        StatusCodes.Status400BadRequest,
                        "client_header_required",
                        "The client header is missing.",
                        $"A request that changes data must carry the {ClientHeaderName} header.")
                    .ExecuteAsync(context);
                return;
            }

            await next(context);
        });
    }
}
