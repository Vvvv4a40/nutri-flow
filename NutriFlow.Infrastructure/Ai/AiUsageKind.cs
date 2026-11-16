namespace NutriFlow.Infrastructure.Ai;

// what a request to the shared key is spent on; each kind has its own daily limit
public enum AiUsageKind
{
    Text = 0,
    Photo = 1,
    Voice = 2
}
