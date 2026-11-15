namespace NutriFlow.Domain;

// the similarity() of the PostgreSQL pg_trgm extension, so the database can pick candidates and C# can decide.
// Every word is padded with two spaces in front and one behind and cut into three-letter pieces; the result is the
// share of common pieces among all pieces of both names. Word order does not matter
public static class ProductNameSimilarity
{
    public static double Of(string first, string second)
    {
        ArgumentNullException.ThrowIfNull(first);
        ArgumentNullException.ThrowIfNull(second);

        HashSet<string> firstTrigrams = Trigrams(first);
        HashSet<string> secondTrigrams = Trigrams(second);
        if (firstTrigrams.Count == 0 || secondTrigrams.Count == 0)
        {
            return 0;
        }

        int common = firstTrigrams.Count(secondTrigrams.Contains);
        return (double)common / (firstTrigrams.Count + secondTrigrams.Count - common);
    }

    internal static HashSet<string> Trigrams(string text)
    {
        HashSet<string> trigrams = new(StringComparer.Ordinal);
        foreach (string word in Words(text.ToLowerInvariant()))
        {
            string padded = $"  {word} ";
            for (int index = 0; index + 3 <= padded.Length; index++)
            {
                trigrams.Add(padded.Substring(index, 3));
            }
        }

        return trigrams;
    }

    private static IEnumerable<string> Words(string text)
    {
        int start = -1;
        for (int index = 0; index <= text.Length; index++)
        {
            bool partOfWord = index < text.Length && char.IsLetterOrDigit(text[index]);
            if (partOfWord && start < 0)
            {
                start = index;
            }
            else if (!partOfWord && start >= 0)
            {
                yield return text[start..index];
                start = -1;
            }
        }
    }
}
