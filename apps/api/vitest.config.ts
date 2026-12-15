import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      DATABASE_OWNER_URL: process.env.DATABASE_OWNER_URL ?? 'postgres://pousse:pousse@localhost:5432/pousse',
      DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://pousse_app:pousse_app@localhost:5432/pousse',
    },
    fileParallelism: false,
  },
});
