import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    env: { NODE_ENV: 'test', JWT_SECRET: 'test-secret', TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://teamsight:teamsight@localhost:5434/teamsight_test', PUBLIC_ORIGIN: 'http://ts.test', BUSINESSVIEW_URL: 'http://bv.test' },
    fileParallelism: false, setupFiles: ['./test/setup.ts'],
  },
});
