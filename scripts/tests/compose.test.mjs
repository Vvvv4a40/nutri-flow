import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

// a Windows checkout may turn line endings into CRLF
const read = name => readFileSync(new URL(`../../${name}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const compose = read("compose.yml");
const devCompose = read("compose.dev.yml");
const caddyfile = read("Caddyfile");
const envExample = read(".env.example");
const dockerfile = read("Dockerfile");
const backupDockerfile = read("backup/Dockerfile");

// the text of one service block: from "  name:" to the next service or top-level key
function service(text, name) {
  const match = text.match(new RegExp(`^  ${name}:\\n((?:    .*\\n|\\s*\\n)+)`, "m"));
  assert.ok(match, `service ${name} is missing`);
  return match[1];
}

test("postgres uses the same image tag as the development compose file and the tests", () => {
  const tag = text => service(text, "postgres").match(/image: (postgres:\S+)/)?.[1];
  assert.ok(tag(compose));
  assert.equal(tag(compose), tag(devCompose));
});

test("only Caddy publishes ports, and only the web ones", () => {
  assert.doesNotMatch(service(compose, "api"), /^\s+ports:/m);
  assert.doesNotMatch(service(compose, "postgres"), /^\s+ports:/m);

  // every entry of the list, whatever its shape: an extra published port must fail the test
  const block = service(compose, "caddy").match(/^    ports:\n((?:      - .*\n)+)/m);
  assert.ok(block, "caddy has no ports list");
  assert.deepEqual(
    block[1].trim().split("\n").map(line => line.replace(/^\s*- /, "").replaceAll('"', "")),
    ["${HTTP_PORT:-80}:80", "${HTTPS_PORT:-443}:443"],
  );
  assert.doesNotMatch(compose, /^ {4}expose:/m);
});

test("the API trusts forwarded headers only from the fixed address of Caddy", () => {
  const caddy = service(compose, "caddy").match(/ipv4_address: (\S+)/)?.[1];
  const trusted = service(compose, "api").match(/ForwardedHeaders__KnownNetworks__0: (\S+)/)?.[1];
  const subnet = compose.match(/subnet: (\S+)/)?.[1];

  assert.ok(caddy && trusted && subnet);
  assert.equal(trusted, `${caddy}/32`);
  assert.equal(subnet.split("/")[0].split(".").slice(0, 3).join("."), caddy.split(".").slice(0, 3).join("."));
});

test("the database network has no way out and the services restart and wait for health", () => {
  assert.match(compose, /data:\n    internal: true/);
  for (const name of ["caddy", "api", "postgres", "backup"]) {
    assert.match(service(compose, name), /restart: unless-stopped/, name);
    assert.match(service(compose, name), /logging: \*logging/, name);
  }
  assert.match(service(compose, "api"), /postgres:\n\s+condition: service_healthy/);
  assert.match(service(compose, "caddy"), /api:\n\s+condition: service_healthy/);
  assert.match(compose, /max-size: "10m"\n\s+max-file: "3"/);
  for (const volume of ["pgdata", "caddy_data", "label-photos", "dp-keys", "backups"]) {
    assert.match(compose, new RegExp(`^  ${volume}:$`, "m"), volume);
  }
});

test("every setting compose reads is listed in .env.example, with no value for secrets", () => {
  const used = new Set([...compose.matchAll(/\$\{(\w+)[:}]/g)].map(match => match[1]));
  const listed = new Map([...envExample.matchAll(/^(\w+)=(.*)$/gm)].map(match => [match[1], match[2]]));

  for (const name of used) assert.ok(listed.has(name), `${name} is missing in .env.example`);
  for (const name of [
    "POSTGRES_PASSWORD", "DB_PASSWORD", "GROQ_API_KEY", "SMTP_PASSWORD", "SMTP_USER", "ADMIN_EMAIL",
    "RESTIC_REPOSITORY", "RESTIC_PASSWORD", "S3_ACCESS_KEY", "S3_SECRET_KEY", "BACKUP_PING_URL", "DISK_PING_URL",
    "OPERATOR_NAME", "OPERATOR_CONTACT", "OPERATOR_HOSTING_COUNTRY",
  ]) {
    assert.equal(listed.get(name), "", `${name} must be empty in the example`);
  }
});

test("the API connects as the plain database role, not the administrator", () => {
  const api = service(compose, "api").match(/ConnectionStrings__NutriFlow: (.*)/)[1];
  const database = service(compose, "postgres");

  assert.match(api, /Username=nutriflow;/);
  assert.match(api, /Password=\$\{DB_PASSWORD:\?/);
  assert.match(database, /POSTGRES_USER: postgres/);
  assert.match(database, /init-app-role\.sh:\/docker-entrypoint-initdb\.d\//);
  assert.match(database, /pg_isready -h 127\.0\.0\.1/);
  const script = read("postgres/init-app-role.sh");
  assert.match(script, /NOSUPERUSER NOCREATEDB NOCREATEROLE/);
  assert.match(script, /CREATE DATABASE nutriflow OWNER nutriflow/);
});

test("Caddy sends HSTS and compresses", () => {
  assert.match(caddyfile, /Strict-Transport-Security "max-age=\d{7,}"/);
  assert.match(caddyfile, /encode zstd gzip/);
  assert.match(caddyfile, /reverse_proxy api:8080/);
});

test("the image runs as the non-root user with writable data folders", () => {
  assert.match(dockerfile, /mkdir -p \/data\/label-photos \/data\/dp-keys && chown -R \$APP_UID \/data/);
  assert.match(dockerfile, /^USER \$APP_UID$/m);
  assert.match(dockerfile, /COPY --from=client \/client\/dist NutriFlow\.Api\/wwwroot/);
});

test("the copy reads the photos and the keys read-only, has no published port and cannot change files", () => {
  const backup = service(compose, "backup");

  assert.doesNotMatch(backup, /^\s+ports:/m);
  assert.match(backup, /label-photos:\/data\/label-photos:ro/);
  assert.match(backup, /dp-keys:\/data\/dp-keys:ro/);
  assert.match(backup, /read_only: true/);
  assert.match(backup, /cap_drop:\n\s+- ALL\n\s+cap_add:\n(\s+#.*\n)*\s+- DAC_READ_SEARCH\n/);
  // the keys never reach the volume of local dumps: only the dump itself is written there
  assert.doesNotMatch(read("backup/backup.sh"), /\b(cp|mv|ln|tar|rsync)\s.*dp-keys/);
});

test("the repository password and the S3 keys are required, so a server cannot start without off-site copies", () => {
  for (const name of ["RESTIC_REPOSITORY", "RESTIC_PASSWORD", "S3_ACCESS_KEY", "S3_SECRET_KEY"]) {
    assert.ok(compose.includes(`\${${name}:?`), name);
  }
});

test("the restore service runs only on request and is not the way the API user reaches the keys", () => {
  const restore = service(compose, "restore");

  assert.match(restore, /profiles:\n\s+- restore/);
  assert.match(restore, /restore\.sh/);
  assert.doesNotMatch(service(compose, "api"), /backups/);
});

test("the copy image is built on the same PostgreSQL tag as the database, so pg_dump is never older than the server", () => {
  const database = service(compose, "postgres").match(/image: (postgres:\S+)/)?.[1];

  assert.ok(database);
  assert.equal(backupDockerfile.match(/^FROM (postgres:\S+)/m)?.[1], database);
});

test("the API image comes from the registry on the server and is built locally without a setting", () => {
  assert.match(service(compose, "api"), /image: \$\{NUTRIFLOW_IMAGE:-nutriflow\}:\$\{NUTRIFLOW_TAG:-local\}/);
  assert.match(service(compose, "api"), /build: \./);
});

test("the backup scripts are valid bash", () => {
  const probe = spawnSync("bash", ["--version"]);
  if (probe.error) return;

  for (const name of ["run.sh", "backup.sh", "restore.sh"]) {
    // the script goes through stdin: the bash found on PATH may be WSL, which cannot open a Windows path;
    // the bytes stay as they are on disk, so CRLF line endings would still fail the check
    const script = readFileSync(new URL(`../../backup/${name}`, import.meta.url));
    const result = spawnSync("bash", ["-n"], { input: script });
    assert.equal(result.status, 0, `${name}: ${result.stderr}`);
  }
});
