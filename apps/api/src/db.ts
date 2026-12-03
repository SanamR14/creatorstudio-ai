import 'dotenv/config';
import { Pool } from 'pg';

export const db = new Pool({

  connectionString: process.env.DATABASE_URL,

  connectionTimeoutMillis: 10000,

  idleTimeoutMillis: 30000,

  max: 10
});

db.on('error', (error) => {

  console.error(
    'PostgreSQL pool error:',
    error
  );
});