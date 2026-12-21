# Database Schema & Migration System

This document describes the database schema and migration system for the Nuxt Token Authentication module, designed to be Laravel Sanctum-like.

## Overview

The module uses a migration-based approach to manage database schema changes. This ensures that your database structure is version-controlled and can be easily deployed across different environments.

## Database Tables

### 1. Users Table (`users`)

The main users table stores user account information:

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  email_verified_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

**Columns:**

- `id`: Primary key, auto-incrementing
- `name`: User's display name
- `email`: Unique email address
- `password`: Hashed password (using bcrypt)
- `email_verified_at`: Timestamp when email was verified
- `created_at`: Record creation timestamp
- `updated_at`: Record last update timestamp

**Indexes:**

- `idx_users_email`: Index on email for fast lookups

### 2. Personal Access Tokens Table (`personal_access_tokens`)

Stores access and refresh tokens, similar to Laravel Sanctum. The module creates it automatically on first use (`CREATE TABLE IF NOT EXISTS`), with column types matching the configured connector; the name comes from the `tokenTable` option. SQLite version:

```sql
CREATE TABLE personal_access_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  user_created_at TEXT,
  pair_id TEXT,
  name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'access',
  abilities TEXT NOT NULL,
  last_used_at INTEGER,
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX personal_access_tokens_user_id ON personal_access_tokens (user_id);
```

**Columns:**

- `id`: Primary key
- `user_id`: `id` of the user in `authTable` (stored as text, so any id type works)
- `user_created_at`: the user's `created_at` when the token was issued. Tokens whose value no longer matches (the user was deleted and the id reused) are rejected. `NULL` when `authTable` has no `created_at` column.
- `pair_id`: Shared by all tokens of one login, also after refreshing. Logging out deletes every row with the same value. `NULL` for tokens issued before 2.0.2, where logging out deletes only the access token and leaves the refresh token valid. Added automatically to tables created by earlier versions.
- `name`: Label of the token, e.g. a device name
- `token`: SHA-256 hash of the token. The plain token is never stored.
- `type`: `access` or `refresh`. Refresh tokens are rejected as access tokens.
- `abilities`: JSON array of abilities, `["*"]` grants all
- `last_used_at`: Last use, unix epoch seconds (updated at most once a minute)
- `expires_at`: Expiry, unix epoch seconds, `NULL` for no expiry
- `created_at`: Creation, unix epoch seconds

Timestamps are epoch seconds so expiry checks compare numbers the same way on every database.

### 3. Password Reset Tokens Table (`password_reset_tokens`)

Stores temporary tokens for password reset functionality:

```sql
CREATE TABLE password_reset_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  token TEXT UNIQUE NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

**Columns:**

- `id`: Primary key, auto-incrementing
- `email`: Email address requesting password reset
- `token`: Unique reset token
- `created_at`: Token creation timestamp

**Indexes:**

- `idx_password_reset_tokens_email`: Index on email
- `idx_password_reset_tokens_token`: Index on token

### 4. Migrations Table (`migrations`)

Tracks which migrations have been executed:

```sql
CREATE TABLE migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

**Columns:**

- `id`: Primary key, auto-incrementing
- `version`: Migration version number
- `name`: Migration name
- `executed_at`: When the migration was executed

## Migration System

### Available Migrations

1. **create_migrations_table** (v2)

   - Creates the migrations tracking table

2. **create_personal_access_tokens_table** (v1)

   - Creates the personal access tokens table with indexes

3. **update_users_table** (v3)

   - Creates or updates the users table with proper structure
   - Adds missing columns if table already exists

4. **create_password_reset_tokens_table** (v4)
   - Creates the password reset tokens table with indexes

5. **add_pair_id_to_token_table** (v5)
   - Adds the `pair_id` column to token tables created by earlier versions

### Running Migrations

#### Using the CLI

```bash
# Run all pending migrations
npx nuxt-token-authentication migrate up

# Check migration status
npx nuxt-token-authentication migrate status

# Rollback last migration
npx nuxt-token-authentication migrate rollback

# Rollback multiple migrations
npx nuxt-token-authentication migrate rollback 3
```

#### Programmatically

```typescript
import { useDatabaseService } from "nuxt-token-authentication/server/database";

const dbService = useDatabaseService(options);

// Run migrations
await dbService.runMigrations();

// Check status
const status = await dbService.getMigrationStatus();

// Rollback
await dbService.rollbackMigrations(1);
```

### Migration Lifecycle

1. **Development**: Create new migration files in `src/runtime/server/database/migrations/`
2. **Testing**: Run migrations in test environment
3. **Production**: Run migrations during deployment
4. **Rollback**: Use rollback commands if needed

## Token Abilities

Tokens can have specific abilities (permissions) defined as JSON strings:

```typescript
// Example abilities
const abilities = ["read", "write", "delete"];
const adminAbilities = ["*"]; // All permissions
const readOnlyAbilities = ["read"];
```

## Security Considerations

1. **Token Hashing**: All tokens are stored as hashed values
2. **Expiration**: Tokens can have expiration dates
3. **Abilities**: Fine-grained permission control
4. **Cleanup**: Expired tokens are automatically cleaned up
5. **Rate Limiting**: Built-in rate limiting for auth endpoints

## Database Connectors

The module supports multiple database connectors:

- **SQLite**: Default, file-based database
- **MySQL**: Production-ready relational database
- **PostgreSQL**: Advanced relational database

### Configuration Example

```typescript
export default defineNuxtConfig({
  nuxtTokenAuthentication: {
    connector: {
      name: "sqlite", // or 'mysql', 'postgresql'
      options: {
        path: "./data/db.sqlite3", // SQLite
        // host: 'localhost', // MySQL/PostgreSQL
        // port: 3306, // MySQL/PostgreSQL
        // database: 'myapp', // MySQL/PostgreSQL
        // username: 'user', // MySQL/PostgreSQL
        // password: 'password', // MySQL/PostgreSQL
      },
    },
  },
});
```

## Best Practices

1. **Always run migrations** before starting your application
2. **Backup your database** before running migrations in production
3. **Test migrations** in a staging environment first
4. **Use meaningful migration names** for better tracking
5. **Keep migrations small** and focused on single changes
6. **Version control** your migration files

## Troubleshooting

### Common Issues

1. **Migration already exists**: Check the migrations table for conflicts
2. **Database locked**: Ensure no other processes are using the database
3. **Permission denied**: Check file/directory permissions for SQLite
4. **Connection failed**: Verify database connection settings

### Debugging

Enable debug logging to see detailed migration information:

```typescript
// In your Nuxt config
export default defineNuxtConfig({
  nuxtTokenAuthentication: {
    debug: true, // Enable debug logging
  },
});
```

## Next Steps

After setting up the database schema, you can:

1. Create authentication endpoints
2. Implement token generation and validation
3. Add user management features
4. Set up password reset functionality
5. Configure rate limiting and security features
