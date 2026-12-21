import { PrismaClient } from '@prisma/client';

let prismaClient: PrismaClient | null = null;
let isPostgresConnected = false;

export async function connectDatabase(): Promise<boolean> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.log('[DB] DATABASE_URL not configured. Using local JSON persistence store under ./data.');
    isPostgresConnected = false;
    return false;
  }

  const candidate = new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
      },
    },
  });

  try {
    await candidate.$connect();
    await candidate.$queryRaw`SELECT 1`;
    prismaClient = candidate;
    isPostgresConnected = true;
    console.log('[DB] Connected to local PostgreSQL via Prisma.');
    return true;
  } catch (err) {
    await candidate.$disconnect().catch(() => {});
    const detail =
      err instanceof Error
        ? err.message || (err as { code?: string }).code || String(err)
        : String(err);
    console.error('[DB] PostgreSQL (Prisma) connection failed, falling back to local JSON store:', detail);
    prismaClient = null;
    isPostgresConnected = false;
    return false;
  }
}

export function isUsingPostgres(): boolean {
  return isPostgresConnected && prismaClient !== null;
}

export function getPrisma(): PrismaClient {
  if (!prismaClient) {
    throw new Error('Prisma client is not initialized.');
  }
  return prismaClient;
}

export async function closeDatabase(): Promise<void> {
  if (prismaClient) {
    await prismaClient.$disconnect();
    prismaClient = null;
    isPostgresConnected = false;
  }
}
