-- SynQ PostgreSQL Schema (idempotent)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Users
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_lower_username ON users (LOWER(username));

-- 2. Rooms
CREATE TABLE IF NOT EXISTS rooms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    language VARCHAR(20) NOT NULL DEFAULT 'cpp'
        CHECK (language IN ('cpp', 'python', 'javascript', 'java')),
    owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    default_role VARCHAR(20) NOT NULL DEFAULT 'editor'
        CHECK (default_role IN ('none', 'editor', 'viewer')),
    host_folder_name VARCHAR(255),
    yjs_state BYTEA,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Idempotent column & constraint migration for existing databases
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS host_folder_name VARCHAR(255);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'rooms_default_role_check'
          AND conrelid = 'rooms'::regclass
    ) THEN
        ALTER TABLE rooms DROP CONSTRAINT rooms_default_role_check;
    END IF;
    ALTER TABLE rooms
        ADD CONSTRAINT rooms_default_role_check
        CHECK (default_role IN ('none', 'editor', 'viewer'));
END $$;

CREATE INDEX IF NOT EXISTS idx_rooms_owner_id ON rooms(owner_id);

-- 3. Room Members (per-user RBAC overrides)
CREATE TABLE IF NOT EXISTS room_members (
    room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL CHECK (role IN ('editor', 'viewer')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (room_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_room_members_user_id ON room_members(user_id);

-- 4. Room Snapshots (Version History)
CREATE TABLE IF NOT EXISTS room_snapshots (
    id SERIAL PRIMARY KEY,
    room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    label VARCHAR(100) NOT NULL,
    created_by VARCHAR(50),
    snapshot_state BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_snapshots_room_id ON room_snapshots(room_id);
