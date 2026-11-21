-- PostgreSQL / Supabase Schema for OurWish (Couple Wish)
--
-- This file is the source of truth for the database schema. New installations
-- should run it in full (it is idempotent) so that every table, constraint and
-- index below exists. Existing installations only need to apply the ALTER /
-- CREATE statements of the features they are missing (e.g. section 6 for the
-- consent based pairing handshake and section 7 for the JWT token version).

-- 1. Users table
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(255) PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  nickname VARCHAR(255),
  "partnerId" VARCHAR(255) REFERENCES users(id) ON DELETE SET NULL,
  "recoveryKey" VARCHAR(255) DEFAULT NULL,
  "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 2. Wishes table
CREATE TABLE IF NOT EXISTS wishes (
  id VARCHAR(255) PRIMARY KEY,
  "creatorId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  category VARCHAR(255),
  priority VARCHAR(255),
  tags JSONB DEFAULT '[]'::jsonb,
  "estimatedTime" DOUBLE PRECISION DEFAULT 0,
  "estimatedCost" DECIMAL(10, 2) DEFAULT 0,
  "actualTime" DOUBLE PRECISION DEFAULT NULL,
  "actualCost" DECIMAL(10, 2) DEFAULT NULL,
  status VARCHAR(50) CHECK (status IN ('pending', 'in_progress', 'fulfilled')) DEFAULT 'pending',
  "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 3. Fulfillment Logs table
CREATE TABLE IF NOT EXISTS fulfillment_logs (
  id VARCHAR(255) PRIMARY KEY,
  "wishId" VARCHAR(255) NOT NULL REFERENCES wishes(id) ON DELETE CASCADE,
  "authorId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(50) CHECK (type IN ('text', 'image', 'video')) NOT NULL,
  content TEXT NOT NULL,
  "isPublic" BOOLEAN DEFAULT FALSE,
  "showInMemories" BOOLEAN DEFAULT TRUE,
  "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 4. Secrets table
CREATE TABLE IF NOT EXISTS secrets (
  id VARCHAR(255) PRIMARY KEY,
  "authorId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "targetId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(50) CHECK (type IN ('text', 'image', 'video')) NOT NULL,
  content TEXT NOT NULL,
  "requirementTime" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 5. Password Reset Requests table
CREATE TABLE IF NOT EXISTS password_reset_requests (
  id VARCHAR(255) PRIMARY KEY,
  "userId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "partnerId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code VARCHAR(255),
  status VARCHAR(50) CHECK (status IN ('pending', 'approved', 'used')) DEFAULT 'pending',
  "expiresAt" TIMESTAMPTZ NULL,
  "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Indexes on foreign keys and frequently queried columns
CREATE INDEX IF NOT EXISTS idx_users_partner_id ON users("partnerId");
CREATE INDEX IF NOT EXISTS idx_wishes_creator_id ON wishes("creatorId");
CREATE INDEX IF NOT EXISTS idx_wishes_status ON wishes(status);
CREATE INDEX IF NOT EXISTS idx_fulfillment_logs_wish_id ON fulfillment_logs("wishId");
CREATE INDEX IF NOT EXISTS idx_fulfillment_logs_author_id ON fulfillment_logs("authorId");
CREATE INDEX IF NOT EXISTS idx_secrets_author_id ON secrets("authorId");
CREATE INDEX IF NOT EXISTS idx_secrets_target_id ON secrets("targetId");
CREATE INDEX IF NOT EXISTS idx_password_reset_requests_user_id ON password_reset_requests("userId");
CREATE INDEX IF NOT EXISTS idx_password_reset_requests_partner_id ON password_reset_requests("partnerId");

-- 6. Pairing Requests table (consent-based pairing handshake)
CREATE TABLE IF NOT EXISTS pairing_requests (
  id VARCHAR(255) PRIMARY KEY,
  "requesterId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "codeHash" VARCHAR(255) NOT NULL,
  status VARCHAR(50) CHECK (status IN ('pending', 'accepted', 'cancelled')) DEFAULT 'pending',
  "expiresAt" TIMESTAMPTZ NOT NULL,
  "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_pairing_requests_requester_id ON pairing_requests("requesterId");
CREATE INDEX IF NOT EXISTS idx_pairing_requests_code_hash ON pairing_requests("codeHash");

-- 7. Token version (invalidates issued JWTs on password change / reset)
--
-- The value is a random nonce (32 hex characters) that is copied into every
-- issued JWT (as the `tv` claim). Changing it (rotating it) invalidates all
-- tokens that were issued before the rotation, so a stolen JWT stops working
-- as soon as the owner changes their password, resets it or regenerates the
-- recovery key.
ALTER TABLE users ADD COLUMN IF NOT EXISTS "tokenVersion" VARCHAR(64) DEFAULT NULL;

-- 8. User Sessions table (persistent, revocable mobile app refresh tokens)
--
-- Only issued to native mobile (Capacitor) clients. The raw refresh token is
-- never stored in the database; only its SHA-256 hex digest (`tokenHash`) is
-- persisted and bound to the client's `deviceId`.
CREATE TABLE IF NOT EXISTS user_sessions (
  id VARCHAR(255) PRIMARY KEY,
  "userId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "tokenHash" VARCHAR(128) NOT NULL UNIQUE,
  "deviceId" VARCHAR(128) NOT NULL,
  "deviceName" VARCHAR(128) DEFAULT NULL,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  "lastUsedAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMPTZ DEFAULT NULL,
  "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions("userId");
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_device ON user_sessions("userId", "deviceId");
CREATE INDEX IF NOT EXISTS idx_user_sessions_token_hash ON user_sessions("tokenHash");

-- Trigger function to automatically update "updatedAt"
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW."updatedAt" = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_users_updated_at ON users;
CREATE TRIGGER update_users_updated_at
BEFORE UPDATE ON users
FOR EACH ROW
EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_wishes_updated_at ON wishes;
CREATE TRIGGER update_wishes_updated_at
BEFORE UPDATE ON wishes
FOR EACH ROW
EXECUTE FUNCTION update_updated_at_column();
