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

During production replacement, the API pauses new requests and waits for
in-flight requests and scheduled backup work to finish. Run one backend process
per SQLite database; a process lock rejects a second backend instance using the
same production database.

## Retention

The default retention count is 10 backups. Retention deletes encrypted files
and matching metadata only, never the live database.

## Scheduling

Set `BACKUP_INTERVAL_HOURS` to enable the in-process scheduled backup loop.
Zero disables scheduling. Scheduled backups use private application data and
record audit events; scheduling is not a substitute for process supervision or
external redundancy.

## Google Drive

Google Drive is optional. The backend uses OAuth 2.0 Desktop credentials and
stores refreshable credentials locally. Only authenticated encrypted `.stajir`
data is uploaded.

### Google Cloud setup

1. Create or select a Google Cloud project.
2. Enable the **Google Drive API**.
3. Configure the OAuth consent screen for **External** or **Internal**.
4. Add the Google account(s) that will perform backup uploads as test users
   while the app is in Testing mode.
5. Create OAuth client credentials of type **Desktop app**.
6. Download the JSON credentials file.
7. Save it outside the repository, for example:
   `C:\SMART_TAJIR\private\google_credentials.json`
8. Set `DRIVE_CREDENTIALS_FILE` to that private path.
9. Set `DRIVE_TOKEN_FILE` to a private writable path such as:
   `C:\SMART_TAJIR\private\google_drive_token.json`
10. Optionally set `DRIVE_FOLDER_ID` to an existing Drive folder ID.
11. Set `DRIVE_AUTO_UPLOAD=true` to upload pending backups automatically.
12. Set `DRIVE_UPLOAD_INTERVAL_MINUTES` to the desired retry interval.
13. Keep `DRIVE_CALLBACK_URL` as the loopback callback:
   `http://127.0.0.1:8000/api/v1/backups/drive/callback`

Keep both credential and token files private. Do not commit them or place them
inside `backend/`, `frontend/`, or public storage.

### Authorize SMART TAJIR

1. Start the backend locally.
2. Log in as an Owner or settings administrator.
3. Call `POST /api/v1/backups/drive/authorize` with CSRF headers.
4. Open the returned `authorization_url` in a browser.
5. Approve the Drive file scope.
6. Google redirects to the loopback callback.
7. Check authorization with `GET /api/v1/backups/drive/status`.

The callback stores refresh credentials in `DRIVE_TOKEN_FILE` with owner-only
permissions where the platform supports it. The credentials file remains
separate from the encryption key and backup files.

### Upload behavior

- Plaintext database files are never uploaded.
- The `.stajir` backup envelope must contain `STAJIRBK` before upload.
- Manual upload: `POST /api/v1/backups/{file_name}/drive`
- Automatic upload checks Internet connectivity and pending backups at the
  configured interval.
- Offline or API failures are retried later; backups remain local.
- Successful uploads record `drive_file_id` and `drive_uploaded_at`.
