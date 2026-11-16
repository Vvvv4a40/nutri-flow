namespace NutriFlow.Api.Services.Accounts;

// Operator:Name, Operator:Contact and Operator:HostingCountry; see AccountsSetup.ConfigureOperator
public sealed record OperatorInfo(string Name, string Contact, string HostingCountry);
