namespace NutriFlow.Domain.Tests;

public sealed class ProductNameKeyTests
{
    [Theory]
    [InlineData("Творог 5%", "творог 5%")]
    [InlineData("творог 5 процентов", "творог 5%")]
    [InlineData("Творог 5 проц.", "творог 5%")]
    [InlineData("Творог 5 %", "творог 5%")]
    [InlineData("Молоко 2,5%", "молоко 2.5%")]
    [InlineData("молоко 2,5 процента", "молоко 2.5%")]
    [InlineData("Гречка варёная", "гречка вареная")]
    [InlineData("  Гречка,   варёная!  ", "гречка вареная")]
    [InlineData("Сыр «Российский»", "сыр российский")]
    [InlineData("Хлеб 7-злаковый", "хлеб 7 злаковый")]
    [InlineData("Йогурт. Клубника", "йогурт клубника")]
    [InlineData("Яйцо С0", "яйцо с0")]
    // a word that only starts like "процент" is left alone
    [InlineData("Профитроли 3 шт", "профитроли 3 шт")]
    [InlineData("!!!", "!!!")]
    public void NameBecomesComparableKey(string name, string key)
    {
        Assert.Equal(key, ProductNameKey.Create(name));
    }

    [Theory]
    [InlineData("творог 5%", "творог 5%", true)]
    [InlineData("творог 5%", "творог 9%", false)]
    [InlineData("молоко 2.5%", "молоко 2.50%", true)]
    [InlineData("молоко 2.5%", "молоко 3.2%", false)]
    [InlineData("хлеб 7 злаков", "хлеб злаковый", false)]
    [InlineData("гречка вареная", "вареная гречка", true)]
    public void NumbersInNamesAreCompared(string first, string second, bool same)
    {
        Assert.Equal(same, ProductNameKey.HaveSameNumbers(first, second));
    }

    [Fact]
    public void TooLongNameIsRejected()
    {
        Assert.Throws<ArgumentException>(() => ProductNameKey.Create(new string('а', 201)));
    }
}

public sealed class ProductNameSimilarityTests
{
    // the same values pg_trgm gave on PostgreSQL 18 (similarity(), rounded); CatalogTrigramTests checks the database itself
    [Theory]
    [InlineData("гречка вареная", "вареная гречка", 1.00)]
    [InlineData("гречка вареная", "гречка варенная", 0.82)]
    [InlineData("рис белый вареный", "рис бурый вареный", 0.62)]
    [InlineData("гречка вареная", "гречка отварная", 0.48)]
    [InlineData("сыр российский", "сыр голландский", 0.29)]
    [InlineData("творог 5%", "творог 9%", 0.64)]
    [InlineData("куриная грудка", "куриная грудка вареная", 0.71)]
    [InlineData("огурец", "огурцы", 0.40)]
    public void SimilarityMatchesPgTrgm(string first, string second, double expected)
    {
        Assert.Equal(expected, Math.Round(ProductNameSimilarity.Of(first, second), 2));
        Assert.Equal(expected, Math.Round(ProductNameSimilarity.Of(second, first), 2));
    }

    [Fact]
    public void NameWithoutLettersOrDigitsIsSimilarToNothing()
    {
        Assert.Equal(0, ProductNameSimilarity.Of("!!!", "!!!"));
    }
}
