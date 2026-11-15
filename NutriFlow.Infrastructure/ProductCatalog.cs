using System.Text;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using NutriFlow.Domain;
using NutriFlow.Infrastructure.Persistence;

namespace NutriFlow.Infrastructure;

// the shared catalog as one user sees it. Everything a user adds goes to the shared base; ProductMatcher decides
// whether it is already there. Nobody changes somebody else's record: a disagreement gives a personal version
public sealed partial class ProductCatalog
{
    public const string EstimateReference = "ai-estimate";
    // other users see this instead of the file name of the author's label photo, which stays private
    public const string PrivatePhotoReference = "label-photo";

    private const int MaximumRecentHints = 100;
    private const int MaximumMatchedHints = 50;
    private const int MaximumHintWords = 30;
    private const int MaximumMatchCandidates = 50;
    private const int MaximumRecent = 20;
    private const int MaximumAdded = 200;

    private readonly NutriFlowDbContext _dbContext;
    private readonly Guid _ownerId;
    private readonly CatalogSettings _settings;

    public ProductCatalog(NutriFlowDbContext dbContext, Guid ownerId, CatalogSettings? settings = null)
    {
        ArgumentNullException.ThrowIfNull(dbContext);

        if (ownerId == Guid.Empty)
        {
            throw new ArgumentException("An owner ID cannot be empty.", nameof(ownerId));
        }

        _dbContext = dbContext;
        _ownerId = ownerId;
        _settings = settings ?? new CatalogSettings();
        _settings.Validate();
    }

    // demo products belong to nobody, so every account finds them
    public static async Task<bool> AddSharedCatalogProductAsync(
        NutriFlowDbContext dbContext,
        Product product,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(dbContext);
        ArgumentNullException.ThrowIfNull(product);

        if (product.Source.Kind != NutritionSourceKind.NutriFlowCatalog)
        {
            throw new InvalidDataException("Only NutriFlow catalog products can be added without an owner.");
        }

        string key = ProductNameKey.Create(product.Name);
        bool exists = await dbContext.Products.AnyAsync(
            record => record.UserId == null && record.NameKey == key &&
                      record.SourceKind == NutritionSourceKind.NutriFlowCatalog &&
                      record.Calories == product.NutritionPer100Grams.Calories &&
                      record.ProteinGrams == product.NutritionPer100Grams.ProteinGrams &&
                      record.FatGrams == product.NutritionPer100Grams.FatGrams &&
                      record.CarbohydratesGrams == product.NutritionPer100Grams.CarbohydratesGrams,
            cancellationToken);
        if (exists)
        {
            return false;
        }

        dbContext.Products.Add(NewRecord(product, key, userId: null, createdBy: null));
        await dbContext.SaveChangesAsync(cancellationToken);
        dbContext.ChangeTracker.Clear();
        return true;
    }

    // what the user typed, read from a label or found by barcode: always ends in a product the user sees
    public async Task<StoredProduct> AddAsync(Product product, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(product);

        if (product.Source.Kind is not (NutritionSourceKind.ManualInput or NutritionSourceKind.LabelPhoto))
        {
            throw new InvalidDataException("Only a product entered by the user can be added on their behalf.");
        }

        string key = ProductNameKey.Create(product.Name);
        int id;
        await using (IDbContextTransaction transaction =
                     await _dbContext.Database.BeginTransactionAsync(cancellationToken))
        {
            await LockAsync(key, product.Barcode, cancellationToken);
            id = await AddLockedAsync(product, key, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        _dbContext.ChangeTracker.Clear();
        return await FindByIdAsync(id, cancellationToken)
            ?? throw new InvalidOperationException("The added product is not visible to its author.");
    }

    // an Open Food Facts product found by barcode: shared, and never replaces what is already there
    internal async Task AddSharedExternalProductAsync(
        Product product,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(product);

        if (product.Source.Kind != NutritionSourceKind.ExternalService ||
            product.Barcode is null ||
            !Uri.TryCreate(product.Source.Reference, UriKind.Absolute, out Uri? sourceUri) ||
            (sourceUri.Scheme != Uri.UriSchemeHttp &&
             sourceUri.Scheme != Uri.UriSchemeHttps))
        {
            throw new InvalidDataException(
                "A shared import requires an external product with a barcode and a public HTTP source.");
        }

        string key = ProductNameKey.Create(product.Name);
        await using IDbContextTransaction transaction =
            await _dbContext.Database.BeginTransactionAsync(cancellationToken);
        await LockAsync(key, product.Barcode, cancellationToken);
        bool taken = await _dbContext.Products.AnyAsync(
            record => record.UserId == null && record.Barcode == product.Barcode &&
                      record.Status != ProductStatus.Deleted,
            cancellationToken);
        if (!taken)
        {
            _dbContext.Products.Add(NewRecord(product, key, userId: null, createdBy: null));
            await _dbContext.SaveChangesAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        _dbContext.ChangeTracker.Clear();
    }

    // a model estimate is shared as well: the next user who names the same food gets it without asking the model.
    // Two estimates of one name at the same time keep the first (a partial unique index and ON CONFLICT DO NOTHING)
    public async Task AddEstimateAsync(Product estimate, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(estimate);

        if (estimate.Source.Kind != NutritionSourceKind.ExternalService ||
            estimate.Source.Quality != DataQuality.Estimated ||
            estimate.Source.Reference != EstimateReference ||
            estimate.Barcode is not null)
        {
            throw new InvalidDataException("An estimate needs the estimate source and no barcode.");
        }

        string key = ProductNameKey.Create(estimate.Name);
        DateTimeOffset now = DatabaseClock.UtcNow;
        NutritionValues nutrition = estimate.NutritionPer100Grams;
        await using IDbContextTransaction transaction =
            await _dbContext.Database.BeginTransactionAsync(cancellationToken);
        await LockAsync(key, null, cancellationToken);
        await _dbContext.Database.ExecuteSqlAsync(
            $"""
             INSERT INTO "Products" ("UserId", "CreatedByUserId", "Name", "NameKey", "Barcode", "Calories",
                 "ProteinGrams", "FatGrams", "CarbohydratesGrams", "SourceKind", "SourceQuality", "SubmittedQuality",
                 "SourceName", "SourceReference", "Status", "CreatedAtUtc")
             SELECT NULL, NULL, {estimate.Name}, {key}, NULL, {nutrition.Calories}, {nutrition.ProteinGrams},
                 {nutrition.FatGrams}, {nutrition.CarbohydratesGrams}, {(int)NutritionSourceKind.ExternalService},
                 {(int)DataQuality.Estimated}, {(int)DataQuality.Estimated}, {estimate.Source.Name},
                 {EstimateReference}, {(int)ProductStatus.Active}, {now}
             WHERE NOT EXISTS (
                 SELECT 1 FROM "Products" p
                 WHERE p."UserId" IS NULL AND p."NameKey" = {key} AND p."Status" = {(int)ProductStatus.Active})
             ON CONFLICT ("NameKey")
                 WHERE "UserId" IS NULL AND "Status" = 0 AND "SourceReference" = 'ai-estimate'
                 DO NOTHING
             """,
            cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    public async Task<Product> AddAliasByBarcodeAsync(
        string barcode,
        string alias,
        CancellationToken cancellationToken = default)
    {
        string normalizedBarcode = ProductBarcode.Normalize(barcode);
        string aliasKey = ProductNameKey.Create(alias);
        Row row = await Rows(Visible().Where(product => product.Barcode == normalizedBarcode))
            .FirstOrDefaultAsync(cancellationToken) ??
            throw new KeyNotFoundException($"Product with barcode '{normalizedBarcode}' was not found.");

        if (row.Record.NameKey != aliasKey)
        {
            await AddAliasAsync(row.Record.Id, alias.Trim(), aliasKey, cancellationToken);
            await MarkAddedAsync(row.Record.Id, cancellationToken);
        }

        return Map(row).Product;
    }

    // a hand-picked product: the alias makes the calculation lead to exactly this record, and the choice is kept,
    // so the same name picks it among namesakes later on
    public async Task<string> CreateSelectionAliasAsync(
        int productId,
        CancellationToken cancellationToken = default)
    {
        if (!await SelectAsync(productId, cancellationToken))
        {
            throw SelectionUnavailable();
        }

        string alias = $"selected-{Guid.NewGuid():N}";
        await AddAliasAsync(productId, alias, ProductNameKey.Create(alias), cancellationToken);
        return alias;
    }

    // "choose another product": the record goes first among its namesakes for this user from now on
    public async Task<bool> SelectAsync(int productId, CancellationToken cancellationToken = default)
    {
        if (!await Visible().AnyAsync(product => product.Id == productId, cancellationToken))
        {
            return false;
        }

        DateTimeOffset now = DatabaseClock.UtcNow;
        await _dbContext.Database.ExecuteSqlAsync(
            $"""
             INSERT INTO "UserProducts" ("UserId", "ProductId", "SelectedAtUtc") VALUES ({_ownerId}, {productId}, {now})
             ON CONFLICT ("UserId", "ProductId") DO UPDATE SET "SelectedAtUtc" = EXCLUDED."SelectedAtUtc"
             """,
            cancellationToken);
        return true;
    }

    // a confirmed meal: its products become "recent" and win among namesakes as "used before"
    public async Task MarkUsedAsync(IEnumerable<int> productIds, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(productIds);

        int[] ids = productIds.Distinct().Order().ToArray();
        if (ids.Length == 0)
        {
            return;
        }

        DateTimeOffset now = DatabaseClock.UtcNow;
        await _dbContext.Database.ExecuteSqlAsync(
            $"""
             INSERT INTO "UserProducts" ("UserId", "ProductId", "LastUsedAtUtc")
             SELECT {_ownerId}, p."Id", {now} FROM "Products" p
             WHERE p."Id" = ANY({ids}) AND (p."UserId" IS NULL OR p."UserId" = {_ownerId})
             ON CONFLICT ("UserId", "ProductId") DO UPDATE SET "LastUsedAtUtc" = EXCLUDED."LastUsedAtUtc"
             """,
            cancellationToken);
    }

    public async Task<IReadOnlyList<Product>> FindByNameAsync(
        string name,
        CancellationToken cancellationToken = default)
    {
        return (await FindStoredByNameAsync(name, cancellationToken))
            .Select(product => product.Product)
            .ToArray();
    }

    // every product this user may mean by the name, the one a calculation takes first (ProductChooser)
    public async Task<IReadOnlyList<StoredProduct>> FindStoredByNameAsync(
        string name,
        CancellationToken cancellationToken = default)
    {
        string key = ProductNameKey.Create(name);

        List<Row> rows = await Rows(VisibleWithOverridden()
                .Where(product =>
                    product.NameKey == key ||
                    product.Aliases.Any(alias => alias.UserId == _ownerId && alias.NameKey == key)))
            .ToListAsync(cancellationToken);

        string[] sharedBarcodes = rows
            .Where(row => row.Record.UserId is null && row.Record.Barcode is not null)
            .Select(row => row.Record.Barcode!)
            .ToArray();
        if (sharedBarcodes.Length > 0)
        {
            Dictionary<string, Row> personalVersions = (await Rows(_dbContext.Products.AsNoTracking()
                        .Where(product => product.UserId == _ownerId &&
                                          product.Barcode != null &&
                                          sharedBarcodes.Contains(product.Barcode)))
                    .ToListAsync(cancellationToken))
                .ToDictionary(row => row.Record.Barcode!);

            // a personal version of the same barcode keeps the name and the aliases of the shared record findable
            rows = rows
                .Select(row => row.Record.UserId is null && row.Record.Barcode is not null &&
                               personalVersions.TryGetValue(row.Record.Barcode, out Row? personal)
                    ? personal
                    : row)
                .DistinctBy(row => row.Record.Id)
                .ToList();
        }

        return Order(rows.Select(Map));
    }

    public async Task<IReadOnlyList<StoredProduct>> SearchStoredAsync(
        string query,
        int limit = 50,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(query);

        if (limit is < 1 or > 200)
        {
            throw new ArgumentOutOfRangeException(nameof(limit), "The search limit must be between 1 and 200.");
        }

        string key = ProductNameKey.Create(query);
        string escaped = EscapeLike(key);
        string startsWith = $"{escaped}%";
        string contains = $"%{escaped}%";
        string wordStartsWith = $"% {escaped}%";
        bool shortQuery = key.Length < 3;
        // a whole barcode typed into the search finds its product
        string? barcode = key.Length is 8 or 12 or 13 or 14 && key.All(char.IsAsciiDigit) ? key : null;

        // 1. names that start with the query: a btree index in byte order answers this without reading the
        //    thousands of rows a common word like "молоко" has
        List<SearchHit> hits = await Hits(Visible()
                .Where(product => EF.Functions.Like(EF.Functions.Collate(product.NameKey, "C"), startsWith, "\\"))
                .OrderBy(product => EF.Functions.Collate(product.NameKey, "C"))
                .ThenBy(product => product.Id)
                .Take(limit), key, startsWith)
            .ToListAsync(cancellationToken);

        // 2. the query inside a name or a whole barcode: the trigram index, only when the names that start
        //    with the query are not enough
        if (hits.Count < limit)
        {
            int[] found = hits.Select(hit => hit.Id).ToArray();
            hits.AddRange(await Hits(Visible()
                    .Where(product => !found.Contains(product.Id) &&
                                      (EF.Functions.Like(product.NameKey, shortQuery ? wordStartsWith : contains, "\\") ||
                                       (barcode != null && product.Barcode == barcode)))
                    .OrderByDescending(product => EF.Functions.TrigramsWordSimilarity(key, product.NameKey))
                    .ThenBy(product => product.Id)
                    .Take(limit - hits.Count), key, startsWith)
                .ToListAsync(cancellationToken));
        }

        // 3. words with a typo or in another order. Only the words are compared loosely: the trigrams of digits
        //    are in almost every name, so "2.5%" and "20%" must be in the name as typed
        string words = string.Join(' ', Letters().Matches(key).Select(match => match.Value));
        if (hits.Count < limit && words.Length >= 3)
        {
            int[] found = hits.Select(hit => hit.Id).ToArray();
            IQueryable<ProductRecord> similar = Visible().Where(product =>
                !found.Contains(product.Id) && EF.Functions.TrigramsAreWordSimilar(words, product.NameKey));
            foreach (string number in NumberToken().Matches(key).Select(match => match.Value))
            {
                string pattern = $"%{EscapeLike(number)}%";
                similar = similar.Where(product => EF.Functions.Like(product.NameKey, pattern, "\\"));
            }

            hits.AddRange(await Hits(similar
                    .OrderByDescending(product => EF.Functions.TrigramsWordSimilarity(key, product.NameKey))
                    .ThenBy(product => product.Id)
                    .Take(limit - hits.Count), key, startsWith)
                .ToListAsync(cancellationToken));
        }

        // 4. the user's own products and aliases that match, so they are not lost behind thousands of others
        IQueryable<int> ownIds = _dbContext.UserProducts
            .Where(link => link.UserId == _ownerId)
            .Select(link => link.ProductId)
            .Union(_dbContext.ProductAliases
                .Where(alias => alias.UserId == _ownerId &&
                                EF.Functions.Like(alias.NameKey, contains, "\\") &&
                                !alias.NameKey.StartsWith("selected "))
                .Select(alias => alias.ProductId));
        hits.AddRange(await Hits(Visible()
                .Where(product => ownIds.Contains(product.Id) &&
                                  (EF.Functions.Like(product.NameKey, shortQuery ? startsWith : contains, "\\") ||
                                   (shortQuery && EF.Functions.Like(product.NameKey, wordStartsWith, "\\")) ||
                                   product.Aliases.Any(alias => alias.UserId == _ownerId &&
                                                                EF.Functions.Like(alias.NameKey, contains, "\\"))))
                .OrderByDescending(product => EF.Functions.TrigramsWordSimilarity(key, product.NameKey))
                .ThenBy(product => product.Id)
                .Take(limit), key, startsWith)
            .ToListAsync(cancellationToken));

        Dictionary<int, SearchHit> candidates = hits.DistinctBy(hit => hit.Id).ToDictionary(hit => hit.Id);
        int[] ids = candidates.Keys.ToArray();
        List<Row> rows = await Rows(_dbContext.Products.AsNoTracking().Where(product => ids.Contains(product.Id)))
            .ToListAsync(cancellationToken);

        // exact names first, then names that start with the query, then the most similar; among equals
        // the user's own products and then those more people use
        return rows
            .Select(row => (Hit: candidates[row.Record.Id], Product: Map(row)))
            .OrderByDescending(item => item.Hit.Exact)
            .ThenByDescending(item => item.Hit.Prefix)
            .ThenByDescending(item => item.Hit.Similarity)
            .ThenByDescending(item => item.Product.IsPersonalVersion || item.Product.AddedByUser ||
                                      item.Product.LastUsedAtUtc is not null)
            .ThenByDescending(item => item.Product.UserCount)
            .ThenBy(item => item.Hit.NameKey, StringComparer.Ordinal)
            .ThenBy(item => item.Hit.Id)
            .Take(limit)
            .Select(item => item.Product)
            .ToArray();
    }

    // the products page without a query: recently eaten and everything the user added
    public async Task<MyProducts> GetMineAsync(CancellationToken cancellationToken = default)
    {
        List<Row> recent = await Rows(Visible()
                .Where(product => product.Users.Any(link => link.UserId == _ownerId && link.LastUsedAtUtc != null))
                .OrderByDescending(product => product.Users
                    .Where(link => link.UserId == _ownerId)
                    .Max(link => link.LastUsedAtUtc))
                .ThenBy(product => product.Id)
                .Take(MaximumRecent))
            .ToListAsync(cancellationToken);
        List<Row> added = await Rows(Visible()
                .Where(product => product.Users.Any(link => link.UserId == _ownerId && link.AddedAtUtc != null))
                .OrderByDescending(product => product.Users
                    .Where(link => link.UserId == _ownerId)
                    .Max(link => link.AddedAtUtc))
                .ThenBy(product => product.Id)
                .Take(MaximumAdded))
            .ToListAsync(cancellationToken);

        return new MyProducts(recent.Select(Map).ToArray(), added.Select(Map).ToArray());
    }

    public async Task<Product?> FindByBarcodeAsync(
        string barcode,
        CancellationToken cancellationToken = default)
    {
        return (await FindStoredByBarcodeAsync(barcode, cancellationToken))?.Product;
    }

    public async Task<StoredProduct?> FindStoredByBarcodeAsync(
        string barcode,
        CancellationToken cancellationToken = default)
    {
        string normalizedBarcode = ProductBarcode.Normalize(barcode);
        Row? row = await Rows(Visible()
                .Where(product => product.Barcode == normalizedBarcode)
                .OrderBy(product => product.UserId == null))
            .FirstOrDefaultAsync(cancellationToken);

        return row is null ? null : Map(row);
    }

    // a shared record hidden by a personal version of its barcode is not visible: the personal one replaces it
    public async Task<StoredProduct?> FindByIdAsync(
        int id,
        CancellationToken cancellationToken = default)
    {
        Row? row = await Rows(Visible().Where(product => product.Id == id))
            .SingleOrDefaultAsync(cancellationToken);

        return row is null ? null : Map(row);
    }

    // what the model is told about the catalog: what this user ate or added last, and names that look like
    // a word of the text. The whole shared catalog would cost tokens on every request and mean nothing
    public async Task<IReadOnlyList<string>> GetModelHintsAsync(
        string text,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(text);

        List<string> names = await Visible()
            .Where(product => product.Status == ProductStatus.Active &&
                              product.Users.Any(link => link.UserId == _ownerId))
            .OrderByDescending(product => product.Users
                .Where(link => link.UserId == _ownerId)
                .Max(link => link.LastUsedAtUtc ?? link.AddedAtUtc ?? link.SelectedAtUtc))
            .ThenByDescending(product => product.Id)
            .Select(product => product.Name)
            .Take(MaximumRecentHints)
            .ToListAsync(cancellationToken);
        HashSet<string> seen = new(StringComparer.Ordinal);
        names = names.Where(seen.Add).ToList();
        int matched = 0;

        foreach (string stem in HintStems(text))
        {
            string pattern = $"%{EscapeLike(stem)}%";
            List<string> found = await Visible()
                .Where(product => product.Status == ProductStatus.Active &&
                                  EF.Functions.Like(product.NameKey, pattern, "\\"))
                .OrderByDescending(product => product.Users.Count())
                .ThenByDescending(product => product.Id)
                .Select(product => product.Name)
                .Take(MaximumMatchedHints)
                .ToListAsync(cancellationToken);

            foreach (string name in found.Where(seen.Add))
            {
                names.Add(name);
                if (++matched == MaximumMatchedHints)
                {
                    return names;
                }
            }
        }

        return names;
    }

    public async Task<ProductReportResult> ReportAsync(
        int productId,
        ProductReportReason reason,
        CancellationToken cancellationToken = default)
    {
        if (!Enum.IsDefined(reason))
        {
            throw new ArgumentOutOfRangeException(nameof(reason));
        }

        await using IDbContextTransaction transaction =
            await _dbContext.Database.BeginTransactionAsync(cancellationToken);
        // the product row lock lines up reports of one product, so exactly one of them counts the third
        List<int> locked = await _dbContext.Database
            .SqlQuery<int>($"""
                SELECT "Id" AS "Value" FROM "Products"
                WHERE "Id" = {productId} AND "UserId" IS NULL AND "Status" IN (0, 1)
                FOR UPDATE
                """)
            .ToListAsync(cancellationToken);
        if (locked.Count == 0)
        {
            return ProductReportResult.NotFound;
        }

        // a repeated report is answered the same way even when the first ones have hidden the product meanwhile
        if (await _dbContext.ProductReports.AnyAsync(
                report => report.ProductId == productId && report.UserId == _ownerId, cancellationToken))
        {
            return ProductReportResult.AlreadyReported;
        }

        if (!await Visible().AnyAsync(product => product.Id == productId, cancellationToken))
        {
            return ProductReportResult.NotFound;
        }

        await LockKeysAsync([$"product-reports:{_ownerId:N}"], cancellationToken);

        DateTimeOffset now = DatabaseClock.UtcNow;
        int today = await _dbContext.ProductReports.CountAsync(
            report => report.UserId == _ownerId && report.CreatedAtUtc > now.AddDays(-1), cancellationToken);
        if (today >= _settings.ReportsPerDay)
        {
            return ProductReportResult.DailyLimitReached;
        }

        _dbContext.ProductReports.Add(new ProductReportRecord
        {
            ProductId = productId,
            UserId = _ownerId,
            Reason = reason,
            CreatedAtUtc = now
        });
        await _dbContext.SaveChangesAsync(cancellationToken);
        _dbContext.ChangeTracker.Clear();

        int open = await _dbContext.ProductReports.CountAsync(
            report => report.ProductId == productId && report.ResolvedAtUtc == null, cancellationToken);
        if (open >= _settings.ReportsToHide)
        {
            await _dbContext.Products
                .Where(product => product.Id == productId && product.Status == ProductStatus.Active)
                .ExecuteUpdateAsync(setters => setters.SetProperty(product => product.Status, ProductStatus.Hidden),
                    cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return ProductReportResult.Accepted;
    }

    private async Task<int> AddLockedAsync(Product product, string key, CancellationToken cancellationToken)
    {
        if (product.Barcode is not null)
        {
            ProductRecord? personal = await _dbContext.Products.SingleOrDefaultAsync(
                record => record.UserId == _ownerId && record.Barcode == product.Barcode, cancellationToken);
            if (personal is not null)
            {
                // the user's own version is theirs to correct
                Fill(personal, product, key, personal: true);
                await _dbContext.SaveChangesAsync(cancellationToken);
                await MarkAddedAsync(personal.Id, cancellationToken);
                return personal.Id;
            }
        }

        string? barcode = product.Barcode;
        List<ProductMatchCandidate> candidates = await _dbContext.Products
            .AsNoTracking()
            .Where(record => record.UserId == null &&
                             (record.Status == ProductStatus.Active || record.Status == ProductStatus.Hidden) &&
                             ((barcode != null && record.Barcode == barcode) ||
                              EF.Functions.TrigramsAreSimilar(record.NameKey, key)))
            .OrderByDescending(record => barcode != null && record.Barcode == barcode)
            .ThenByDescending(record => EF.Functions.TrigramsSimilarity(record.NameKey, key))
            .ThenBy(record => record.Id)
            .Take(MaximumMatchCandidates)
            .Select(record => new ProductMatchCandidate(
                record.Id,
                record.NameKey,
                record.Barcode,
                new NutritionValues(record.Calories, record.ProteinGrams, record.FatGrams, record.CarbohydratesGrams),
                record.SubmittedQuality,
                record.Status == ProductStatus.Hidden))
            .ToListAsync(cancellationToken);

        ProductMatch match = ProductMatcher.Match(
            new ProductSubmission(key, barcode, product.NutritionPer100Grams, product.Source.Quality),
            candidates,
            _settings.Match);

        switch (match.Outcome)
        {
            case ProductMatchOutcome.UseExisting:
                {
                    int existingId = match.ExistingId!.Value;
                    if (match.AttachBarcode)
                    {
                        await _dbContext.Products
                            .Where(record => record.Id == existingId && record.Barcode == null)
                            .ExecuteUpdateAsync(setters => setters.SetProperty(record => record.Barcode, barcode),
                                cancellationToken);
                    }

                    if (candidates.Single(candidate => candidate.Id == existingId).NameKey != key)
                    {
                        await AddAliasAsync(existingId, product.Name, key, cancellationToken);
                    }

                    await MarkAddedAsync(existingId, cancellationToken);
                    return existingId;
                }
            case ProductMatchOutcome.PersonalVersion:
                {
                    ProductRecord personal = NewRecord(product, key, userId: _ownerId, createdBy: _ownerId);
                    _dbContext.Products.Add(personal);
                    _dbContext.ProductDisagreements.Add(new ProductDisagreementRecord
                    {
                        ProductId = match.ExistingId!.Value,
                        UserId = _ownerId,
                        Name = product.Name,
                        Calories = product.NutritionPer100Grams.Calories,
                        ProteinGrams = product.NutritionPer100Grams.ProteinGrams,
                        FatGrams = product.NutritionPer100Grams.FatGrams,
                        CarbohydratesGrams = product.NutritionPer100Grams.CarbohydratesGrams,
                        CreatedAtUtc = DatabaseClock.UtcNow
                    });
                    await _dbContext.SaveChangesAsync(cancellationToken);
                    await MarkAddedAsync(personal.Id, cancellationToken);
                    return personal.Id;
                }
            default:
                {
                    ProductRecord created = NewRecord(product, key, userId: null, createdBy: _ownerId);
                    _dbContext.Products.Add(created);
                    await _dbContext.SaveChangesAsync(cancellationToken);
                    if (match.Outcome == ProductMatchOutcome.Supersede)
                    {
                        int estimateId = match.ExistingId!.Value;
                        await _dbContext.Products
                            .Where(record => record.Id == estimateId && record.Status == ProductStatus.Active)
                            .ExecuteUpdateAsync(
                                setters => setters.SetProperty(record => record.Status, ProductStatus.Superseded),
                                cancellationToken);
                    }

                    await MarkAddedAsync(created.Id, cancellationToken);
                    return created.Id;
                }
        }
    }

    // two adds of one product line up behind each other; keys are taken in one order, so they never deadlock.
    // Similar but different names can still make two records: the administrator removes such a duplicate
    private Task LockAsync(string key, string? barcode, CancellationToken cancellationToken) =>
        LockKeysAsync(barcode is null ? [$"product-name:{key}"] : [$"product-name:{key}", $"product-barcode:{barcode}"],
            cancellationToken);

    private async Task LockKeysAsync(IEnumerable<string> keys, CancellationToken cancellationToken)
    {
        foreach (string lockKey in keys.Order(StringComparer.Ordinal))
        {
            await _dbContext.Database.ExecuteSqlAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({lockKey}, 0))", cancellationToken);
        }
    }

    private async Task AddAliasAsync(int productId, string name, string key, CancellationToken cancellationToken)
    {
        await _dbContext.Database.ExecuteSqlAsync(
            $"""
             INSERT INTO "ProductAliases" ("UserId", "ProductId", "Name", "NameKey")
             VALUES ({_ownerId}, {productId}, {name.Trim()}, {key})
             ON CONFLICT ("UserId", "ProductId", "NameKey") DO NOTHING
             """,
            cancellationToken);
    }

    private async Task MarkAddedAsync(int productId, CancellationToken cancellationToken)
    {
        DateTimeOffset now = DatabaseClock.UtcNow;
        await _dbContext.Database.ExecuteSqlAsync(
            $"""
             INSERT INTO "UserProducts" ("UserId", "ProductId", "AddedAtUtc") VALUES ({_ownerId}, {productId}, {now})
             ON CONFLICT ("UserId", "ProductId")
                 DO UPDATE SET "AddedAtUtc" = COALESCE("UserProducts"."AddedAtUtc", EXCLUDED."AddedAtUtc")
             """,
            cancellationToken);
    }

    private static KeyNotFoundException SelectionUnavailable() =>
        new("Выбранный продукт недоступен или изменился. Обновите каталог и выберите его заново.");

    // shared records this user can see, and the user's personal versions; a shared record that the user replaced
    // with a personal version of its barcode is left out
    private IQueryable<ProductRecord> Visible() =>
        VisibleWithOverridden().Where(product =>
            product.UserId != null ||
            product.Barcode == null ||
            !_dbContext.Products.Any(personal => personal.UserId == _ownerId && personal.Barcode == product.Barcode));

    // a hidden record stays visible to those who added it: they vouched for its numbers themselves
    private IQueryable<ProductRecord> VisibleWithOverridden() =>
        _dbContext.Products
            .AsNoTracking()
            .Where(product =>
                product.UserId == _ownerId ||
                (product.UserId == null &&
                 (product.Status == ProductStatus.Active ||
                  (product.Status == ProductStatus.Hidden &&
                   product.Users.Any(link => link.UserId == _ownerId && link.AddedAtUtc != null)))));

    private IQueryable<Row> Rows(IQueryable<ProductRecord> products) =>
        products.Select(product => new Row(
            product,
            product.Users.Where(link => link.UserId == _ownerId).Select(link => link.AddedAtUtc).FirstOrDefault(),
            product.Users.Where(link => link.UserId == _ownerId).Select(link => link.LastUsedAtUtc).FirstOrDefault(),
            product.Users.Where(link => link.UserId == _ownerId).Select(link => link.SelectedAtUtc).FirstOrDefault(),
            product.Users.Count()));

    private StoredProduct Map(Row row)
    {
        ProductRecord record = row.Record;
        bool personal = record.UserId == _ownerId;
        bool author = personal || record.CreatedByUserId == _ownerId;
        string? reference = record.SourceKind == NutritionSourceKind.LabelPhoto && !author
            ? PrivatePhotoReference
            : record.SourceReference;
        NutritionSource source = new(
            record.SourceKind,
            author ? record.SubmittedQuality : record.SourceQuality,
            record.SourceName,
            reference);
        Product product = new(
            record.Name,
            new NutritionValues(record.Calories, record.ProteinGrams, record.FatGrams, record.CarbohydratesGrams),
            source,
            record.Barcode);

        return new StoredProduct(record.Id, product)
        {
            IsPersonalVersion = personal,
            AddedByOtherUser = !author && SharedProductQuality.IsFromUser(record.SourceKind),
            AddedByUser = author || row.AddedAtUtc is not null,
            IsHidden = record.Status == ProductStatus.Hidden,
            LastUsedAtUtc = row.LastUsedAtUtc,
            SelectedAtUtc = row.SelectedAtUtc,
            UserCount = row.UserCount
        };
    }

    private static IReadOnlyList<StoredProduct> Order(IEnumerable<StoredProduct> products)
    {
        StoredProduct[] all = products.ToArray();
        Dictionary<int, StoredProduct> byId = all.ToDictionary(product => product.Id);
        return ProductChooser.Order(all.Select(product => new ProductChoiceCandidate(
                product.Id,
                product.IsPersonalVersion,
                product.SelectedAtUtc,
                product.AddedByUser,
                product.LastUsedAtUtc,
                product.Product.Source.Quality,
                product.UserCount)))
            .Select(candidate => byId[candidate.Id])
            .ToArray();
    }

    private static ProductRecord NewRecord(Product product, string key, Guid? userId, Guid? createdBy)
    {
        ProductRecord record = new() { UserId = userId, CreatedByUserId = createdBy, CreatedAtUtc = DatabaseClock.UtcNow };
        Fill(record, product, key, personal: userId is not null);
        return record;
    }

    private static void Fill(ProductRecord record, Product product, string key, bool personal)
    {
        record.Name = product.Name;
        record.NameKey = key;
        record.Barcode = product.Barcode;
        record.Calories = product.NutritionPer100Grams.Calories;
        record.ProteinGrams = product.NutritionPer100Grams.ProteinGrams;
        record.FatGrams = product.NutritionPer100Grams.FatGrams;
        record.CarbohydratesGrams = product.NutritionPer100Grams.CarbohydratesGrams;
        record.SourceKind = product.Source.Kind;
        record.SubmittedQuality = product.Source.Quality;
        record.SourceQuality = personal
            ? product.Source.Quality
            : SharedProductQuality.ForOthers(product.Source.Kind, product.Source.Quality);
        record.SourceName = product.Source.Name;
        record.SourceReference = product.Source.Reference;
        record.Status = ProductStatus.Active;
    }

    private static string EscapeLike(string value) =>
        value.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_");

    private static IEnumerable<string> HintStems(string text)
    {
        // a short stem finds other forms of the word: "гречки" finds "гречка", "яйца" finds "яйцо"
        return Letters().Matches(text.Normalize(NormalizationForm.FormC).ToLowerInvariant().Replace('ё', 'е'))
            .Select(match => match.Value)
            .Where(word => word.Length >= 3)
            .Select(word => word[..Math.Max(3, Math.Min(5, word.Length - 1))])
            .Distinct(StringComparer.Ordinal)
            .Take(MaximumHintWords);
    }

    [GeneratedRegex(@"\p{L}+")]
    private static partial Regex Letters();

    [GeneratedRegex(@"\d+(?:\.\d+)?%?")]
    private static partial Regex NumberToken();

    private static IQueryable<SearchHit> Hits(IQueryable<ProductRecord> products, string key, string startsWith) =>
        products.Select(product => new SearchHit(
            product.Id,
            product.NameKey,
            product.NameKey == key,
            EF.Functions.Like(product.NameKey, startsWith, "\\"),
            EF.Functions.TrigramsWordSimilarity(key, product.NameKey)));

    private sealed record SearchHit(int Id, string NameKey, bool Exact, bool Prefix, double Similarity);

    private sealed record Row(
        ProductRecord Record,
        DateTimeOffset? AddedAtUtc,
        DateTimeOffset? LastUsedAtUtc,
        DateTimeOffset? SelectedAtUtc,
        int UserCount);
}
