const { AsyncLocalStorage } = require("node:async_hooks");

// Picks the database from the environment:
// 1. PostgreSQL (Supabase) when a postgres:// connection string is set, e.g. DATABASE_URL or the
//    POSTGRES_URL that Vercel's Supabase integration adds (optionally with a custom prefix).
// 2. Turso (libSQL) when a libsql:// address is set, e.g. TURSO_DATABASE_URL or STORAGE_URL.
// 3. Otherwise the local SQLite file.
function findDatabaseSettings(env, localFilePath) {
  const keys = Object.keys(env).sort();
  const isPostgres = (key) => /^postgres(ql)?:\/\//.test(env[key] || "");
  const postgresKey = ["DATABASE_URL", "POSTGRES_URL", "SUPABASE_DB_URL"].find(isPostgres) ||
    keys.find((key) => key.endsWith("_POSTGRES_URL") && isPostgres(key)) ||
    keys.find((key) => key.endsWith("_DATABASE_URL") && isPostgres(key)) ||
    keys.find((key) => key.endsWith("_URL") && !/NON_POOLING|PRISMA/.test(key) && isPostgres(key)) ||
    keys.find((key) => key.endsWith("_URL") && isPostgres(key));
  if (postgresKey) return { kind: "postgres", url: env[postgresKey], source: postgresKey };

  const isLibsql = (key) => /^(libsql|https?|wss?):\/\//.test(env[key] || "");
  const libsqlKey = (env.TURSO_DATABASE_URL && "TURSO_DATABASE_URL") ||
    keys.find((key) => key.endsWith("_TURSO_DATABASE_URL") && env[key]) ||
    (env.LIBSQL_URL && "LIBSQL_URL") ||
    keys.find((key) => key.endsWith("_URL") && (env[key] || "").startsWith("libsql://"));
  if (libsqlKey && isLibsql(libsqlKey)) {
    const stem = libsqlKey.replace(/(TURSO_DATABASE_URL|DATABASE_URL|URL)$/, "");
    const tokenKey = [
      `${stem}TURSO_AUTH_TOKEN`, `${stem}AUTH_TOKEN`, `${stem}TOKEN`, `${stem}DATABASE_AUTH_TOKEN`,
      "TURSO_AUTH_TOKEN", "LIBSQL_AUTH_TOKEN"
    ].find((key) => env[key]);
    return { kind: "libsql", url: env[libsqlKey], authToken: tokenKey ? env[tokenKey] : undefined, source: libsqlKey };
  }

  return { kind: "sqlite", url: `file:${localFilePath.replace(/\\/g, "/")}`, source: localFilePath };
}

function bindableValue(value) {
  if (value === undefined || (typeof value === "number" && Number.isNaN(value))) return null;
  return value;
}

// SQL in the app uses ? placeholders; PostgreSQL numbers them ($1, $2, ...). Skips quoted text.
function numberPlaceholders(sql) {
  let index = 0;
  let quote = null;
  let output = "";
  for (const character of sql) {
    if (quote) {
      if (character === quote) quote = null;
    } else if (character === "'" || character === '"') {
      quote = character;
    } else if (character === "?") {
      output += `$${++index}`;
      continue;
    }
    output += character;
  }
  return output;
}

function createLibsqlDatabase(settings) {
  const { createClient } = require("@libsql/client");
  const client = createClient({ url: settings.url, authToken: settings.authToken });
  const activeTransaction = new AsyncLocalStorage();

  async function execute(sql, parameters) {
    try {
      return await (activeTransaction.getStore() || client).execute({ sql, args: parameters.map(bindableValue) });
    } catch (error) {
      // Route handlers check SQLite's extended code, such as SQLITE_CONSTRAINT_UNIQUE.
      if (error?.extendedCode) error.code = error.extendedCode;
      throw error;
    }
  }

  function plainRow(row, columns) {
    return Object.fromEntries(columns.map((column, index) => {
      const value = row[index];
      return [column, value instanceof ArrayBuffer ? Buffer.from(value) : value];
    }));
  }

  return {
    kind: settings.kind,
    async executeMultiple(sql) {
      await client.executeMultiple(sql);
    },
    async transaction(callback) {
      if (activeTransaction.getStore()) return callback();
      const transaction = await client.transaction("write");
      try {
        const result = await activeTransaction.run(transaction, callback);
        await transaction.commit();
        return result;
      } catch (error) {
        if (!transaction.closed) await transaction.rollback();
        throw error;
      } finally {
        transaction.close();
      }
    },
    async query(sql, parameters) {
      const result = await execute(sql, parameters);
      const rows = result.rows.map((row) => plainRow(row, result.columns));
      return {
        rows,
        changes: result.rowsAffected,
        // libSQL does not report lastInsertRowid for statements with RETURNING, so prefer the returned id.
        lastInsertRowid: Number(rows[0]?.id ?? result.lastInsertRowid ?? 0)
      };
    }
  };
}

function createPostgresDatabase(settings) {
  const pg = require("pg");
  // COUNT(*) and BIGINT columns arrive as strings by default; the app expects numbers.
  pg.types.setTypeParser(20, (value) => Number(value));
  pg.types.setTypeParser(1700, (value) => Number(value));

  const url = new URL(settings.url);
  const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  // Supabase requires TLS; its certificate chain is not in Node's default store. Remove sslmode so
  // it does not override the ssl option below.
  url.searchParams.delete("sslmode");
  const pool = new pg.Pool({
    connectionString: url.toString(),
    ssl: local ? false : { rejectUnauthorized: false },
    max: Number(process.env.DATABASE_POOL_SIZE || 5),
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 10000
  });
  pool.on("error", (error) => console.error("Idle database connection error:", error.message));
  const activeTransaction = new AsyncLocalStorage();

  async function execute(sql, parameters) {
    try {
      return await (activeTransaction.getStore() || pool).query(numberPlaceholders(sql), parameters.map(bindableValue));
    } catch (error) {
      // Keep the error codes the route handlers already check.
      if (error?.code === "23505") error.code = "SQLITE_CONSTRAINT_UNIQUE";
      throw error;
    }
  }

  return {
    kind: settings.kind,
    async executeMultiple(sql) {
      await (activeTransaction.getStore() || pool).query(sql);
    },
    async transaction(callback) {
      if (activeTransaction.getStore()) return callback();
      const connection = await pool.connect();
      try {
        await connection.query("BEGIN");
        const result = await activeTransaction.run(connection, callback);
        await connection.query("COMMIT");
        return result;
      } catch (error) {
        await connection.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        connection.release();
      }
    },
    async query(sql, parameters) {
      const result = await execute(sql, parameters);
      return {
        rows: result.rows,
        changes: result.rowCount ?? 0,
        // Inserts whose new id the app needs end with RETURNING id.
        lastInsertRowid: Number(result.rows?.[0]?.id ?? 0)
      };
    }
  };
}

function createDatabase(settings) {
  const connection = settings.kind === "postgres" ? createPostgresDatabase(settings) : createLibsqlDatabase(settings);
  return {
    kind: connection.kind,
    executeMultiple: connection.executeMultiple,
    transaction: connection.transaction,
    prepare(sql) {
      return {
        async get(...parameters) {
          return (await connection.query(sql, parameters)).rows[0];
        },
        async all(...parameters) {
          return (await connection.query(sql, parameters)).rows;
        },
        async run(...parameters) {
          const { changes, lastInsertRowid } = await connection.query(sql, parameters);
          return { changes, lastInsertRowid };
        }
      };
    }
  };
}

module.exports = { createDatabase, findDatabaseSettings, numberPlaceholders };
