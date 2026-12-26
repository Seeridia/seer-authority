import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { Pool } from "pg";

export async function loopbackPort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) =>
    server.on("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected TCP listener");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

// Deliberately ignore DATABASE_URL. The lab must never mutate an existing database.
export async function testDatabase() {
  const root = await mkdtemp(join(tmpdir(), "seer-pg-"));
  const password = randomBytes(32).toString("hex");
  const port = await loopbackPort();
  const db = new EmbeddedPostgres({
    databaseDir: join(root, "pgdata"),
    port,
    user: "authority_lab",
    password,
    authMethod: "scram-sha-256",
    persistent: true,
    autoRehydrateSymlinks: true,
    initdbFlags: ["--encoding=UTF8", "--no-locale", "--no-sync"],
    postgresFlags: [
      "-h",
      "127.0.0.1",
      "-c",
      "unix_socket_directories=",
      "-c",
      "log_statement=none",
    ],
    onLog: () => {},
    onError: () => {},
  });
  const url = `postgresql://authority_lab:${password}@127.0.0.1:${port}/postgres`;
  const pool = new Pool({ connectionString: url, max: 6, connectionTimeoutMillis: 5000 });
  // pg-pool can resolve end() after dropping idle clients from its list,
  // before their sockets close. A fast PostgreSQL stop would send them 57P01.
  const disconnecting = new Set<Promise<void>>();
  pool.on("connect", (client) => {
    const ended = new Promise<void>((resolve) => {
      client.once("end", () => {
        disconnecting.delete(ended);
        resolve();
      });
    });
    disconnecting.add(ended);
  });
  async function close() {
    await pool.end();
    await Promise.all(disconnecting);
    await db.stop();
    await rm(root, { recursive: true, force: true });
  }
  try {
    await db.initialise();
    await db.start();
    await pool.query("SELECT 1");
    return { pool, url, close };
  } catch (error) {
    await close();
    throw error;
  }
}
