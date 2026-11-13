import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// a Windows checkout may turn line endings into CRLF
const read = name => readFileSync(new URL(`../../${name}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const compose = read("compose.yml");
const devCompose = read("compose.dev.yml");
const caddyfile = read("Caddyfile");
const envExample = read(".env.example");
const dockerfile = read("Dockerfile");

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
  for (const name of ["caddy", "api", "postgres"]) {
    assert.match(service(compose, name), /restart: unless-stopped/, name);
    assert.match(service(compose, name), /logging: \*logging/, name);
  }
  assert.match(service(compose, "api"), /postgres:\n\s+condition: service_healthy/);
  assert.match(service(compose, "caddy"), /api:\n\s+condition: service_healthy/);
  assert.match(compose, /max-size: "10m"\n\s+max-file: "3"/);
  for (const volume of ["pgdata", "caddy_data", "label-photos", "dp-keys"]) {
    assert.match(compose, new RegExp(`^  ${volume}:$`, "m"), volume);
  }
});

test("every setting compose reads is listed in .env.example, with no value for secrets", () => {
  const used = new Set([...compose.matchAll(/\$\{(\w+)[:}]/g)].map(match => match[1]));
  const listed = new Map([...envExample.matchAll(/^(\w+)=(.*)$/gm)].map(match => [match[1], match[2]]));

  for (const name of used) assert.ok(listed.has(name), `${name} is missing in .env.example`);
  for (const name of ["POSTGRES_PASSWORD", "DB_PASSWORD", "GROQ_API_KEY", "SMTP_PASSWORD", "SMTP_USER", "ADMIN_EMAIL"]) {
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
