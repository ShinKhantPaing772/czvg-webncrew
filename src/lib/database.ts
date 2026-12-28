import { Sequelize, type Options } from "sequelize";
import { postgresDatabaseConfiguration } from "./database-config.mjs";

// Database connection configuration
const configuration = postgresDatabaseConfiguration() as Options;

// The pool closes idle connections after a second or two, but its timer stops
// while Vercel has the process frozen. Such a connection may be gone without
// notice, and a query sent on it would never be answered. The clock still shows
// how long it went unused, so the pool replaces it instead of handing it out.
const MAX_IDLE_MS = 3000;
const lastUsed = new WeakMap<object, number>();
const markUsed = (connection: object) => { lastUsed.set(connection, Date.now()); };

function canReuse(connection: object & { _invalid?: boolean; _ending?: boolean }) {
  // The first two checks are Sequelize's own, which this function replaces.
  return !connection._invalid && !connection._ending
    && Date.now() - (lastUsed.get(connection) ?? 0) < MAX_IDLE_MS;
}

const sequelize = new Sequelize({
  ...configuration,
  dialectModule: require("pg"),
  pool: { ...configuration.pool, validate: (connection) => canReuse(connection as object) },
  hooks: {
    afterConnect: (connection) => markUsed(connection as object),
    afterQuery: (_options, query) => markUsed(query.connection),
  },
});

// Test the database connection
export async function testConnection() {
  try {
    await sequelize.authenticate();
    console.log("Database connection successful");
    return true;
  } catch (error) {
    console.error("Error connecting to the database:", error);
    return false;
  }
}

// Export the sequelize instance for use in models
export default sequelize;
