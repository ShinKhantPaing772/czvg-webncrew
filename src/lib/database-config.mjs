import { databaseSslOptions } from "./database-ssl.mjs";

/** @param {Record<string, string | undefined>} [environment] */
export function databasePoolMax(environment = process.env) {
  const maximum = Number(environment.DB_POOL_MAX || 3);
  if (!Number.isSafeInteger(maximum) || maximum < 2) {
    throw new Error("DB_POOL_MAX must be an integer of at least 2");
  }
  return maximum;
}

/**
 * Failures while a connection was still being opened, so none of the app's SQL
 * ran and trying again is safe, even for writes. Sequelize reports failures of
 * a running statement as SequelizeDatabaseError, which must not match.
 */
const CONNECTION_NOT_OPENED = [/^SequelizeConnectionError: /, /^Error: (Connection terminated|read ECONNRESET)/];

/** @param {string} message @param {unknown} _options @param {Error} [error] */
function reportFailedConnection(message, _options, error) {
  if (error && CONNECTION_NOT_OPENED.some((pattern) => pattern.test(message))) {
    console.warn(`[Database] Could not open a connection: ${message}`);
  }
}

/** @param {Record<string, string | undefined>} [environment] */
export function postgresDatabaseConfiguration(environment = process.env) {
  const port = Number(environment.DB_PORT || 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("DB_PORT must be a valid TCP port");
  }
  return {
    host: environment.DB_HOST,
    username: environment.DB_USER,
    password: environment.DB_PASSWORD,
    database: environment.DB_NAME,
    port,
    dialect: "postgres",
    // Without a version, Sequelize opens an extra connection in every new process
    // to ask for it. It only tells releases before 9.5 apart.
    databaseVersion: "17.0.0",
    timezone: "+00:00",
    dialectOptions: {
      ssl: environment.DB_SSL === "false" ? false : databaseSslOptions(environment),
      application_name: "webncrew",
      statement_timeout: 15000,
      // Limits kept by this side, for when the server never answers. Vercel stops
      // most functions after 10 seconds, so a login must fail in time to try again.
      connectionTimeoutMillis: 4000,
      query_timeout: 17000,
      // Vercel freezes a process between requests, and the pool's idle timer with
      // it. PostgreSQL then closes the unused sessions itself.
      options: "-c idle_session_timeout=10000",
    },
    pool: { max: databasePoolMax(environment), min: 0, acquire: 10000, idle: 1000, evict: 1000 },
    retry: { max: 3, match: CONNECTION_NOT_OPENED, report: reportFailedConnection },
    logging: false,
  };
}
