# client files: Node is needed only to build them and does not reach the final image
FROM node:24-slim AS client

WORKDIR /client

COPY client/package.json client/package-lock.json ./
RUN npm ci

COPY client/ ./
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build

WORKDIR /src

COPY global.json Directory.Build.props ./
COPY NutriFlow.Domain/NutriFlow.Domain.csproj NutriFlow.Domain/packages.lock.json NutriFlow.Domain/
COPY NutriFlow.Infrastructure/NutriFlow.Infrastructure.csproj NutriFlow.Infrastructure/packages.lock.json NutriFlow.Infrastructure/
COPY NutriFlow.Api/NutriFlow.Api.csproj NutriFlow.Api/packages.lock.json NutriFlow.Api/
RUN dotnet restore NutriFlow.Api/NutriFlow.Api.csproj --locked-mode --warnaserror

COPY . .
# publish turns wwwroot into the static asset manifest that MapStaticAssets serves from
COPY --from=client /client/dist NutriFlow.Api/wwwroot
RUN dotnet publish NutriFlow.Api/NutriFlow.Api.csproj \
    --configuration Release \
    --no-restore \
    --output /app/publish \
    /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime

WORKDIR /app

ENV ASPNETCORE_ENVIRONMENT=Production \
    ASPNETCORE_HTTP_PORTS=8080 \
    Database__ApplyMigrationsOnStartup=true \
    Storage__LabelPhotosPath=/data/label-photos \
    DataProtection__KeysPath=/data/dp-keys \
    Demo__SeedData=false

# compose mounts named volumes here; a new volume takes the owner of the image folder, so the non-root user can write
RUN mkdir -p /data/label-photos /data/dp-keys && chown -R $APP_UID /data

COPY --from=build --chown=$APP_UID /app/publish .

USER $APP_UID

EXPOSE 8080

ENTRYPOINT ["dotnet", "NutriFlow.Api.dll"]
