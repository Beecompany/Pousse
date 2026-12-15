import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb } from './client';

const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL manquant');
const { db, close } = createDb(url);
await migrate(db, { migrationsFolder: new URL('../../drizzle', import.meta.url).pathname });
await close();
console.log('Migrations appliquées.');
