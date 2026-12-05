# SMART TAJIR Backup and Recovery

## Live data

The live SQLite database remains in private application data. Backups use
SQLite's online backup API and never delete or replace the live database.

## Encryption

Backups use AES-256-GCM with a cryptographically random 12-byte nonce and
authenticated format header. The plaintext is never uploaded to Google Drive.

Keys are supplied by `BACKUP_MASTER_KEY` as a base64url 32-byte key, or stored
by default at the private application-data `backup.key` file. The key file is
created with owner-only permissions where the platform supports it.

The key is not stored in Google Drive or the backup metadata. Losing or changing
the key makes every existing backup permanently undecryptable.

## Backup endpoints

- `POST /api/v1/backups`
- `GET /api/v1/backups`
- `POST /api/v1/backups/{file_name}/restore-target`
- `POST /api/v1/backups/{file_name}/restore-production`
- `POST /api/v1/backups/{file_name}/drive`
- `POST /api/v1/backups/retention/apply`

All operations require `settings.manage`, an authenticated session, CSRF, and
approved origin. Production replacement requires:

```json
{"confirmation":"OVERWRITE_PRODUCTION"}
```

## Restore protection

Every restore decrypts and authenticates the backup, checks ciphertext checksum,
runs SQLite integrity and foreign-key checks, and verifies required model tables.
Restore-to-target never overwrites an existing target.

Production replacement moves the live database to a `.recovery` copy before
restoring. If restore fails, it attempts to restore the recovery copy.

## Retention

The default retention count is 10 backups. Retention deletes encrypted files
and matching metadata only, never the live database.

## Scheduling

Set `BACKUP_INTERVAL_HOURS` to enable the in-process scheduled backup loop.
Zero disables scheduling. Scheduled backups use private application data and
record audit events; scheduling is not a substitute for process supervision or
external redundancy.

## Google Drive

Google Drive is optional. Configure `DRIVE_ACCESS_TOKEN` separately. Only
authenticated encrypted `.stajir` data is uploaded. OAuth tokens and encryption
keys are not stored together or uploaded. The service retries offline and HTTP
failures with bounded exponential backoff.
