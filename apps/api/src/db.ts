import 'dotenv/config';import {Pool} from 'pg';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL required');
export const db=new Pool({connectionString:process.env.DATABASE_URL});
