using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NutriFlow.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class SharedCatalog : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Products_Barcode",
                table: "Products");

            migrationBuilder.RenameColumn(
                name: "NormalizedName",
                table: "Products",
                newName: "NameKey");

            migrationBuilder.RenameIndex(
                name: "IX_Products_UserId_NormalizedName",
                table: "Products",
                newName: "IX_Products_UserId_NameKey");

            migrationBuilder.RenameColumn(
                name: "NormalizedName",
                table: "ProductAliases",
                newName: "NameKey");

            migrationBuilder.RenameIndex(
                name: "IX_ProductAliases_UserId_ProductId_NormalizedName",
                table: "ProductAliases",
                newName: "IX_ProductAliases_UserId_ProductId_NameKey");

            migrationBuilder.RenameIndex(
                name: "IX_ProductAliases_UserId_NormalizedName",
                table: "ProductAliases",
                newName: "IX_ProductAliases_UserId_NameKey");

            migrationBuilder.AlterDatabase()
                .Annotation("Npgsql:PostgresExtension:pg_trgm", ",,");

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "CreatedAtUtc",
                table: "Products",
                type: "timestamp with time zone",
                nullable: false,
                defaultValue: new DateTimeOffset(new DateTime(1, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)));

            migrationBuilder.AddColumn<Guid>(
                name: "CreatedByUserId",
                table: "Products",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "Status",
                table: "Products",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "SubmittedQuality",
                table: "Products",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateTable(
                name: "ProductDisagreements",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ProductId = table.Column<int>(type: "integer", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: true),
                    Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Calories = table.Column<decimal>(type: "numeric", nullable: false),
                    ProteinGrams = table.Column<decimal>(type: "numeric", nullable: false),
                    FatGrams = table.Column<decimal>(type: "numeric", nullable: false),
                    CarbohydratesGrams = table.Column<decimal>(type: "numeric", nullable: false),
                    CreatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ResolvedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ProductDisagreements", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ProductDisagreements_Products_ProductId",
                        column: x => x.ProductId,
                        principalTable: "Products",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ProductDisagreements_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ProductReports",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ProductId = table.Column<int>(type: "integer", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    Reason = table.Column<int>(type: "integer", nullable: false),
                    CreatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ResolvedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ProductReports", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ProductReports_Products_ProductId",
                        column: x => x.ProductId,
                        principalTable: "Products",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ProductReports_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "UserProducts",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    ProductId = table.Column<int>(type: "integer", nullable: false),
                    AddedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    LastUsedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    SelectedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_UserProducts", x => new { x.UserId, x.ProductId });
                    table.ForeignKey(
                        name: "FK_UserProducts_Products_ProductId",
                        column: x => x.ProductId,
                        principalTable: "Products",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_UserProducts_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            // names stored before the shared catalog get the key ProductNameKey would give them, the user products
            // become shared with their owner as the author (unless the barcode or the estimate name is taken),
            // and every owner keeps them in "my products"
            migrationBuilder.Sql(
                """
                CREATE FUNCTION pg_temp.nutriflow_name_key(name text) RETURNS text LANGUAGE sql AS $f$
                    SELECT CASE WHEN k = '' THEN lower(btrim(name)) ELSE k END FROM (
                        SELECT regexp_replace(btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
                            replace(lower(btrim(name)), 'ё', 'е'),
                            '(\d),(\d)', '\1.\2', 'g'),
                            '(\d)\s*(процент[а-я]*|проц)(?![а-я])', '\1%', 'g'),
                            '[^[:alnum:]%.[:space:]]|(?<![0-9])\.|\.(?![0-9])', ' ', 'g'),
                            '\s+', ' ', 'g')),
                            '(\d) %', '\1%', 'g') AS k) AS t
                $f$;

                UPDATE "Products" SET "NameKey" = pg_temp.nutriflow_name_key("Name"),
                    "SubmittedQuality" = "SourceQuality", "CreatedAtUtc" = now();
                UPDATE "ProductAliases" SET "NameKey" = pg_temp.nutriflow_name_key("Name");

                UPDATE "Products" p SET
                    "CreatedByUserId" = CASE WHEN p."SourceReference" = 'ai-estimate' THEN NULL ELSE p."UserId" END,
                    "UserId" = NULL,
                    "SourceQuality" = CASE
                        WHEN p."SourceKind" = 2 THEN 0
                        WHEN p."SourceKind" = 3 AND p."SourceQuality" NOT IN (0, 3) THEN 2
                        ELSE p."SourceQuality" END
                WHERE p."UserId" IS NOT NULL
                  AND (p."Barcode" IS NULL OR (
                      NOT EXISTS (SELECT 1 FROM "Products" s WHERE s."UserId" IS NULL AND s."Barcode" = p."Barcode")
                      AND p."Id" = (SELECT min(o."Id") FROM "Products" o
                                    WHERE o."UserId" IS NOT NULL AND o."Barcode" = p."Barcode")))
                  AND (p."SourceReference" IS DISTINCT FROM 'ai-estimate' OR (
                      NOT EXISTS (SELECT 1 FROM "Products" s
                                  WHERE s."UserId" IS NULL AND s."SourceReference" = 'ai-estimate'
                                    AND s."NameKey" = p."NameKey")
                      AND p."Id" = (SELECT min(o."Id") FROM "Products" o
                                    WHERE o."UserId" IS NOT NULL AND o."SourceReference" = 'ai-estimate'
                                      AND o."NameKey" = p."NameKey")));

                INSERT INTO "UserProducts" ("UserId", "ProductId", "AddedAtUtc")
                SELECT COALESCE("UserId", "CreatedByUserId"), "Id", now() FROM "Products"
                WHERE COALESCE("UserId", "CreatedByUserId") IS NOT NULL;

                DROP FUNCTION pg_temp.nutriflow_name_key(text);
                """);

            migrationBuilder.CreateIndex(
                name: "IX_Products_ActiveEstimate",
                table: "Products",
                column: "NameKey",
                unique: true,
                filter: "\"UserId\" IS NULL AND \"Status\" = 0 AND \"SourceReference\" = 'ai-estimate'");

            migrationBuilder.CreateIndex(
                name: "IX_Products_Barcode",
                table: "Products",
                column: "Barcode",
                unique: true,
                filter: "\"UserId\" IS NULL AND \"Barcode\" IS NOT NULL AND \"Status\" <> 3");

            migrationBuilder.CreateIndex(
                name: "IX_Products_CreatedByUserId",
                table: "Products",
                column: "CreatedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_Products_NameKey_Prefix",
                table: "Products",
                column: "NameKey")
                .Annotation("Relational:Collation", new[] { "C" });

            migrationBuilder.CreateIndex(
                name: "IX_Products_NameKey_Trigrams",
                table: "Products",
                column: "NameKey")
                .Annotation("Npgsql:IndexMethod", "gin")
                .Annotation("Npgsql:IndexOperators", new[] { "gin_trgm_ops" });

            migrationBuilder.CreateIndex(
                name: "IX_ProductDisagreements_ProductId",
                table: "ProductDisagreements",
                column: "ProductId");

            migrationBuilder.CreateIndex(
                name: "IX_ProductDisagreements_UserId",
                table: "ProductDisagreements",
                column: "UserId");

            migrationBuilder.CreateIndex(
                name: "IX_ProductReports_ProductId_UserId",
                table: "ProductReports",
                columns: new[] { "ProductId", "UserId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ProductReports_UserId_CreatedAtUtc",
                table: "ProductReports",
                columns: new[] { "UserId", "CreatedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_UserProducts_ProductId",
                table: "UserProducts",
                column: "ProductId");

            migrationBuilder.AddForeignKey(
                name: "FK_Products_Users_CreatedByUserId",
                table: "Products",
                column: "CreatedByUserId",
                principalTable: "Users",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_Products_Users_CreatedByUserId",
                table: "Products");

            migrationBuilder.DropTable(
                name: "ProductDisagreements");

            migrationBuilder.DropTable(
                name: "ProductReports");

            migrationBuilder.DropTable(
                name: "UserProducts");

            migrationBuilder.DropIndex(
                name: "IX_Products_ActiveEstimate",
                table: "Products");

            migrationBuilder.DropIndex(
                name: "IX_Products_Barcode",
                table: "Products");

            migrationBuilder.DropIndex(
                name: "IX_Products_CreatedByUserId",
                table: "Products");

            migrationBuilder.DropIndex(
                name: "IX_Products_NameKey_Prefix",
                table: "Products");

            migrationBuilder.DropIndex(
                name: "IX_Products_NameKey_Trigrams",
                table: "Products");

            migrationBuilder.DropColumn(
                name: "CreatedAtUtc",
                table: "Products");

            migrationBuilder.DropColumn(
                name: "CreatedByUserId",
                table: "Products");

            migrationBuilder.DropColumn(
                name: "Status",
                table: "Products");

            migrationBuilder.DropColumn(
                name: "SubmittedQuality",
                table: "Products");

            migrationBuilder.RenameColumn(
                name: "NameKey",
                table: "Products",
                newName: "NormalizedName");

            migrationBuilder.RenameIndex(
                name: "IX_Products_UserId_NameKey",
                table: "Products",
                newName: "IX_Products_UserId_NormalizedName");

            migrationBuilder.RenameColumn(
                name: "NameKey",
                table: "ProductAliases",
                newName: "NormalizedName");

            migrationBuilder.RenameIndex(
                name: "IX_ProductAliases_UserId_ProductId_NameKey",
                table: "ProductAliases",
                newName: "IX_ProductAliases_UserId_ProductId_NormalizedName");

            migrationBuilder.RenameIndex(
                name: "IX_ProductAliases_UserId_NameKey",
                table: "ProductAliases",
                newName: "IX_ProductAliases_UserId_NormalizedName");

            migrationBuilder.AlterDatabase()
                .OldAnnotation("Npgsql:PostgresExtension:pg_trgm", ",,");

            migrationBuilder.CreateIndex(
                name: "IX_Products_Barcode",
                table: "Products",
                column: "Barcode",
                unique: true,
                filter: "\"UserId\" IS NULL AND \"Barcode\" IS NOT NULL");
        }
    }
}
