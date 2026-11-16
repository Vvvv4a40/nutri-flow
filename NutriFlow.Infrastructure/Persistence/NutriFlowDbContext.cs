using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using NutriFlow.Domain;

namespace NutriFlow.Infrastructure.Persistence;

// users, logins and tokens come from Identity; roles are not used, the administrator is chosen by configuration
public sealed class NutriFlowDbContext : IdentityUserContext<AppUser, Guid>
{
    public NutriFlowDbContext(DbContextOptions<NutriFlowDbContext> options)
        : base(options)
    {
    }

    internal DbSet<ProductRecord> Products => Set<ProductRecord>();
    internal DbSet<ProductAliasRecord> ProductAliases => Set<ProductAliasRecord>();
    internal DbSet<UserProductRecord> UserProducts => Set<UserProductRecord>();
    internal DbSet<ProductReportRecord> ProductReports => Set<ProductReportRecord>();
    internal DbSet<ProductDisagreementRecord> ProductDisagreements => Set<ProductDisagreementRecord>();
    internal DbSet<MealSessionRecord> MealSessions => Set<MealSessionRecord>();
    internal DbSet<MealEntryRecord> MealEntries => Set<MealEntryRecord>();
    internal DbSet<MealEntryAdjustmentRecord> MealEntryAdjustments => Set<MealEntryAdjustmentRecord>();
    internal DbSet<DailyGoalRecord> DailyGoals => Set<DailyGoalRecord>();
    internal DbSet<LabelPhotoRecord> LabelPhotos => Set<LabelPhotoRecord>();
    internal DbSet<SavedDishRecord> SavedDishes => Set<SavedDishRecord>();
    internal DbSet<InviteRecord> Invites => Set<InviteRecord>();
    internal DbSet<UserSettingsRecord> UserSettings => Set<UserSettingsRecord>();
    internal DbSet<AiUsageRecord> AiUsage => Set<AiUsageRecord>();
    internal DbSet<UserAiKeyRecord> UserAiKeys => Set<UserAiKeyRecord>();

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        // numeric without precision keeps every digit the domain computed; rounding happens only on display
        configurationBuilder.Properties<decimal>().HaveColumnType("numeric");
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<AppUser>(entity =>
        {
            entity.ToTable("Users");
            // Identity checks uniqueness in code; the index closes the race of two registrations with one address
            entity.HasIndex(user => user.NormalizedEmail).IsUnique();
        });
        modelBuilder.Entity<IdentityUserClaim<Guid>>().ToTable("UserClaims");
        modelBuilder.Entity<IdentityUserLogin<Guid>>().ToTable("UserLogins");
        modelBuilder.Entity<IdentityUserToken<Guid>>().ToTable("UserTokens");

        modelBuilder.Entity<InviteRecord>(entity =>
        {
            entity.ToTable("Invites");
            entity.HasKey(invite => invite.Id);
            entity.Property(invite => invite.Code)
                .HasMaxLength(32)
                .IsRequired();
            entity.HasIndex(invite => invite.Code).IsUnique();
            entity.Property(invite => invite.Note).HasMaxLength(200);
        });

        modelBuilder.Entity<UserSettingsRecord>(entity =>
        {
            entity.ToTable("UserSettings");
            entity.HasKey(settings => settings.UserId);
            entity.Property(settings => settings.Theme).HasMaxLength(32);
            entity.HasOne<AppUser>()
                .WithOne()
                .HasForeignKey<UserSettingsRecord>(settings => settings.UserId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<AiUsageRecord>(entity =>
        {
            entity.ToTable("AiUsage");
            entity.HasKey(usage => new { usage.UserId, usage.Day, usage.Kind });
            entity.Property(usage => usage.Kind).HasConversion<int>();
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(usage => usage.UserId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.ToTable(table => table.HasCheckConstraint("CK_AiUsage_Count", "\"Count\" >= 0"));
        });

        modelBuilder.Entity<UserAiKeyRecord>(entity =>
        {
            entity.ToTable("UserAiKeys");
            entity.HasKey(key => key.UserId);
            entity.Property(key => key.EncryptedKey).IsRequired();
            entity.Property(key => key.Last4).HasMaxLength(4).IsRequired();
            entity.HasOne<AppUser>()
                .WithOne()
                .HasForeignKey<UserAiKeyRecord>(key => key.UserId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<LabelPhotoRecord>(entity =>
        {
            entity.ToTable("LabelPhotos");
            entity.HasKey(photo => photo.FileName);
            entity.Property(photo => photo.FileName).HasMaxLength(37);
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(photo => photo.UserId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // trigram index for similar names: the search and the duplicate check ask for names like the typed one
        modelBuilder.HasPostgresExtension("pg_trgm");

        modelBuilder.Entity<ProductRecord>(entity =>
        {
            entity.ToTable("Products");
            entity.HasKey(product => product.Id);
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(product => product.UserId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(product => product.CreatedByUserId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.Property(product => product.Name)
                .HasMaxLength(200)
                .IsRequired();
            entity.Property(product => product.NameKey)
                .HasMaxLength(200)
                .IsRequired();
            entity.HasIndex(product => new { product.UserId, product.NameKey });
            entity.HasIndex(product => product.NameKey, "IX_Products_NameKey_Trigrams")
                .HasMethod("gin")
                .HasOperators("gin_trgm_ops");
            // names that start with the query, in byte order: LIKE 'молоко%' with ORDER BY stops after a page
            entity.HasIndex(product => product.NameKey, "IX_Products_NameKey_Prefix")
                .UseCollation("C");
            entity.Property(product => product.Barcode)
                .HasMaxLength(14);
            // a deleted record gives its barcode back, otherwise nobody could enter that product again
            entity.HasIndex(product => product.Barcode)
                .IsUnique()
                .HasFilter("\"UserId\" IS NULL AND \"Barcode\" IS NOT NULL AND \"Status\" <> 3");
            entity.HasIndex(product => new { product.UserId, product.Barcode })
                .IsUnique()
                .HasFilter("\"UserId\" IS NOT NULL AND \"Barcode\" IS NOT NULL");
            // one active estimate per name: two users asking about the same food at once keep one of them
            entity.HasIndex(product => product.NameKey, "IX_Products_ActiveEstimate")
                .IsUnique()
                .HasFilter("\"UserId\" IS NULL AND \"Status\" = 0 AND \"SourceReference\" = 'ai-estimate'");
            entity.HasIndex(product => product.CreatedByUserId);

            entity.Property(product => product.SourceKind)
                .HasConversion<int>();
            entity.Property(product => product.SourceQuality)
                .HasConversion<int>();
            entity.Property(product => product.SubmittedQuality)
                .HasConversion<int>();
            entity.Property(product => product.Status)
                .HasConversion<int>();
            entity.Property(product => product.SourceName)
                .HasMaxLength(200)
                .IsRequired();
            entity.Property(product => product.SourceReference)
                .HasMaxLength(2048);
        });

        modelBuilder.Entity<UserProductRecord>(entity =>
        {
            entity.ToTable("UserProducts");
            entity.HasKey(link => new { link.UserId, link.ProductId });
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(link => link.UserId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(link => link.Product)
                .WithMany(product => product.Users)
                .HasForeignKey(link => link.ProductId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasIndex(link => link.ProductId);
        });

        modelBuilder.Entity<ProductReportRecord>(entity =>
        {
            entity.ToTable("ProductReports");
            entity.HasKey(report => report.Id);
            entity.HasOne<ProductRecord>()
                .WithMany()
                .HasForeignKey(report => report.ProductId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(report => report.UserId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.Property(report => report.Reason).HasConversion<int>();
            entity.HasIndex(report => new { report.ProductId, report.UserId }).IsUnique();
            entity.HasIndex(report => new { report.UserId, report.CreatedAtUtc });
        });

        modelBuilder.Entity<ProductDisagreementRecord>(entity =>
        {
            entity.ToTable("ProductDisagreements");
            entity.HasKey(disagreement => disagreement.Id);
            entity.HasOne<ProductRecord>()
                .WithMany()
                .HasForeignKey(disagreement => disagreement.ProductId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(disagreement => disagreement.UserId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.Property(disagreement => disagreement.Name)
                .HasMaxLength(200)
                .IsRequired();
            entity.HasIndex(disagreement => disagreement.ProductId);
        });

        modelBuilder.Entity<ProductAliasRecord>(entity =>
        {
            entity.ToTable("ProductAliases");
            entity.HasKey(alias => alias.Id);
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(alias => alias.UserId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.Property(alias => alias.Name)
                .HasMaxLength(200)
                .IsRequired();
            entity.Property(alias => alias.NameKey)
                .HasMaxLength(200)
                .IsRequired();
            entity.HasIndex(alias => new { alias.UserId, alias.NameKey });
            entity.HasIndex(alias => new
            {
                alias.UserId,
                alias.ProductId,
                alias.NameKey
            }).IsUnique();
            entity.HasOne(alias => alias.Product)
                .WithMany(product => product.Aliases)
                .HasForeignKey(alias => alias.ProductId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<MealSessionRecord>(entity =>
        {
            entity.ToTable("MealSessions");
            entity.HasKey(session => session.Id);
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(session => session.UserId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.Property(session => session.MessagesJson).IsRequired();
            entity.Property(session => session.DraftJson).IsRequired();
            entity.Property(session => session.PreviewJson).IsRequired();
            entity.Property(session => session.PreviewToken)
                .HasMaxLength(64)
                .IsRequired();
            entity.Property(session => session.Status).HasConversion<int>();
            entity.Property(session => session.Purpose)
                .HasConversion<int>()
                .HasDefaultValue(MealSessionPurpose.Diary);
            entity.HasIndex(session => new
            {
                session.UserId,
                session.IdempotencyKey
            }).IsUnique();
            entity.Property(session => session.OriginalRequestHash)
                .HasMaxLength(64);
            entity.Property(session => session.MessageRequestHashesJson)
                .HasDefaultValue("{}")
                .IsRequired();
        });

        modelBuilder.Entity<MealEntryRecord>(entity =>
        {
            entity.ToTable("MealEntries");
            entity.HasKey(entry => entry.Id);
            // the server builds the name from an already checked dish name plus " — порция N", so it may exceed 200
            entity.Property(entry => entry.Name)
                .IsRequired();
            entity.Property(entry => entry.Quality).HasConversion<int>();
            entity.HasIndex(entry => new
            {
                entry.MealSessionId,
                entry.Sequence
            }).IsUnique();
            entity.HasIndex(entry => entry.MealDate);
            entity.HasOne(entry => entry.MealSession)
                .WithMany(session => session.MealEntries)
                .HasForeignKey(entry => entry.MealSessionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<MealEntryAdjustmentRecord>(entity =>
        {
            entity.ToTable("MealEntryAdjustments");
            entity.HasKey(adjustment => adjustment.MealEntryId);
            entity.HasOne(adjustment => adjustment.MealEntry)
                .WithOne(entry => entry.Adjustment)
                .HasForeignKey<MealEntryAdjustmentRecord>(adjustment => adjustment.MealEntryId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.Property(adjustment => adjustment.WeightQuality).HasConversion<int>();
        });

        modelBuilder.Entity<SavedDishRecord>(entity =>
        {
            entity.ToTable("SavedDishes");
            entity.HasKey(dish => dish.Id);
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(dish => dish.UserId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<MealSessionRecord>()
                .WithMany()
                .HasForeignKey(dish => dish.SourceSessionId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasIndex(dish => dish.SourceSessionId).IsUnique();
            entity.Property(dish => dish.Name)
                .HasMaxLength(200)
                .IsRequired();
            entity.Property(dish => dish.NormalizedName)
                .HasMaxLength(200)
                .IsRequired();
            entity.HasIndex(dish => new { dish.UserId, dish.NormalizedName }).IsUnique();
            entity.Property(dish => dish.Quality).HasConversion<int>();
        });

        modelBuilder.Entity<DailyGoalRecord>(entity =>
        {
            entity.ToTable("DailyGoals");
            entity.HasKey(goal => new { goal.UserId, goal.Date });
            entity.HasOne<AppUser>()
                .WithMany()
                .HasForeignKey(goal => goal.UserId)
                .OnDelete(DeleteBehavior.Restrict);
        });
    }
}
