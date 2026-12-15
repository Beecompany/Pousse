import { buildApp } from './app';
import { createDb } from './db/client';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL manquant');
const { db } = createDb(url);
const app = await buildApp({ db, logger: true, secureCookies: process.env.NODE_ENV === 'production' });
await app.listen({ port: Number(process.env.PORT ?? 3001), host: '0.0.0.0' });
