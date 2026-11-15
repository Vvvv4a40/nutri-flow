namespace NutriFlow.Infrastructure;

// a deleted product cannot come back while another active record holds its barcode or its estimate key
public sealed class ProductStatusConflictException : InvalidOperationException
{
    public ProductStatusConflictException(Exception innerException)
        : base("Another product holds the barcode or the name of this one.", innerException)
    {
    }
}
