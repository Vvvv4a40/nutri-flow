using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace NutriFlow.Domain;

// the form of a product name that the catalog compares: "Творог 5 процентов" and "творог 5%" give the same key
public static partial class ProductNameKey
{
    public const int MaximumLength = 200;

    public static string Create(string name)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);

        string key = name.Trim().Normalize(NormalizationForm.FormC).ToLowerInvariant().Replace('ё', 'е');
        key = DecimalComma().Replace(key, "$1.$2");
        key = PercentWord().Replace(key, "$1%");
        key = Punctuation().Replace(key, " ");
        key = Spaces().Replace(key, " ").Trim();
        key = SpaceBeforePercent().Replace(key, "$1%");

        if (key.Length == 0)
        {
            // a name of punctuation only still needs a key; it is compared as typed
            key = name.Trim().ToLowerInvariant();
        }

        if (key.Length > MaximumLength)
        {
            throw new ArgumentException($"A product name cannot exceed {MaximumLength} characters.", nameof(name));
        }

        return key;
    }

    // "молоко 2.5%" and "молоко 3.2%" are different products however similar the rest of the name is
    public static IReadOnlyList<decimal> Numbers(string key)
    {
        ArgumentNullException.ThrowIfNull(key);

        return Number().Matches(key)
            .Select(match => decimal.Parse(match.Value, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture))
            .Order()
            .ToArray();
    }

    public static bool HaveSameNumbers(string firstKey, string secondKey) =>
        Numbers(firstKey).SequenceEqual(Numbers(secondKey));

    [GeneratedRegex(@"(\d),(\d)")]
    private static partial Regex DecimalComma();

    [GeneratedRegex(@"(\d)\s*(?:процент[а-я]*|проц)(?![а-я])")]
    private static partial Regex PercentWord();

    // letters, digits, % and a point inside a number stay; everything else separates words
    [GeneratedRegex(@"[^\p{L}\p{Nd}%.\s]|(?<!\d)\.|\.(?!\d)")]
    private static partial Regex Punctuation();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"(\d) %")]
    private static partial Regex SpaceBeforePercent();

    [GeneratedRegex(@"\d+(?:\.\d+)?")]
    private static partial Regex Number();
}
