namespace NutriFlow.Infrastructure;

public enum ProductStatus
{
    Active = 0,
    // reports or the administrator took it out of search and of the model's list; those who added it still see it
    Hidden = 1,
    // an estimate replaced by exact data under the same name
    Superseded = 2,
    Deleted = 3
}

public enum ProductReportReason
{
    WrongNutrition = 1,
    NotFood = 2,
    Duplicate = 3
}
