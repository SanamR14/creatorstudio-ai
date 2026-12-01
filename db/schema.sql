BEGIN;
CREATE TABLE IF NOT EXISTS users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,email text UNIQUE NOT NULL,password_hash text NOT NULL,role text NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin','owner')),verified boolean NOT NULL DEFAULT false,verification_hash text,verification_expires timestamptz,created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS wallets(user_id uuid PRIMARY KEY REFERENCES users(id),balance integer NOT NULL DEFAULT 0 CHECK(balance>=0));
CREATE TABLE IF NOT EXISTS credit_ledger(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid REFERENCES users(id),amount integer NOT NULL,reason text NOT NULL,reference text UNIQUE NOT NULL,created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS projects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users(id),title text NOT NULL,kind text NOT NULL CHECK(kind IN ('image','post','thumbnail','video','story')),prompt text NOT NULL DEFAULT '',created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
CREATE INDEX IF NOT EXISTS projects_user ON projects(user_id);
CREATE TABLE IF NOT EXISTS plans(slug text PRIMARY KEY,name text NOT NULL,price_cents integer NOT NULL,monthly_credits integer NOT NULL,currency text NOT NULL DEFAULT 'USD');
INSERT INTO plans VALUES ('free','Free',0,0,'USD'),('starter','Starter',999,1000,'USD'),('creator','Creator',1999,2500,'USD'),('business','Business',4999,7000,'USD') ON CONFLICT DO NOTHING;
COMMIT;
