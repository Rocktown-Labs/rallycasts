const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/**
 * The test harness drops the public schema and truncates every table. Refuse
 * to run against anything that is not an explicitly local `*_test` database so
 * a copied production DATABASE_URL cannot destroy real data.
 */
export const requireLocalTestDatabase = (value: string): string => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("DATABASE_URL is not a valid Postgres URL");
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use the postgres protocol");
  }

  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(
      `Refusing to reset non-local Postgres host "${url.hostname}". Tests only run against localhost.`
    );
  }

  const database = url.pathname.replace(/^\//u, "");
  if (!database.endsWith("_test")) {
    throw new Error(
      `Refusing to reset database "${database}". The test database name must end with "_test".`
    );
  }

  return value;
};
