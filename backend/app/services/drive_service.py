import asyncio
import base64
import os
import threading
import tempfile
import time
import json
from pathlib import Path
from typing import Any

import httpx
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


class DriveUploadError(RuntimeError):
    pass


TOKEN_MAGIC = b"STAJIRTKN"
TOKEN_NONCE_LENGTH = 12


class DriveService:
    SCOPES = ["https://www.googleapis.com/auth/drive.file"]
    ONLINE_URL = "https://www.googleapis.com/"
    _states: dict[str, dict[str, Any]] = {}
    _states_lock = threading.Lock()

    def __init__(
        self,
        credentials_file: Path | None = None,
        token_file: Path | None = None,
        folder_id: str | None = None,
        callback_url: str = "http://127.0.0.1:8000/api/v1/backups/drive/callback",
        token_key_file: Path | None = None,
    ) -> None:
        self.credentials_file = credentials_file
        self.token_file = (
            token_file.expanduser().resolve()
            if token_file is not None
            else Path(tempfile.gettempdir()) / "smart_tajir_drive_token.json"
        )
        self.folder_id = folder_id
        self.callback_url = callback_url
        self.token_file.parent.mkdir(parents=True, exist_ok=True)
        self.token_key_file = (
            token_key_file.expanduser().resolve()
            if token_key_file is not None
            else self.token_file.with_suffix(".key")
        )
        self.token_key_file.parent.mkdir(parents=True, exist_ok=True)

    def _load_or_create_token_key(self) -> bytes:
        if self.token_key_file.is_file():
            value = self.token_key_file.read_text(encoding="ascii").strip()
            key = base64.urlsafe_b64decode(value)
            if len(key) != 32:
                raise DriveUploadError("Encrypted OAuth token key is invalid")
        else:
            key = AESGCM.generate_key(bit_length=256)
            self.token_key_file.write_text(
                base64.urlsafe_b64encode(key).decode("ascii"),
                encoding="utf-8",
            )
            os.chmod(self.token_key_file, 0o600)
        os.chmod(self.token_key_file, 0o600)
        return key

    def _decrypt_token_file(self) -> str:
        envelope = self.token_file.read_bytes()
        if envelope.startswith(TOKEN_MAGIC):
            nonce_start = len(TOKEN_MAGIC)
            nonce = envelope[nonce_start : nonce_start + TOKEN_NONCE_LENGTH]
            ciphertext = envelope[nonce_start + TOKEN_NONCE_LENGTH :]
            try:
                from cryptography.hazmat.primitives.ciphers.aead import AESGCM
                plaintext = AESGCM(self._load_or_create_token_key()).decrypt(
                    nonce,
                    ciphertext,
                    TOKEN_MAGIC,
                )
            except Exception as exc:
                raise DriveUploadError(
                    "OAuth token authentication failed"
                ) from exc
            return plaintext.decode("utf-8")
        # Legacy plaintext migration: migrate immediately after reading.
        plaintext = envelope.decode("utf-8")
        self._write_encrypted_token_file(plaintext)
        return plaintext

    def _write_encrypted_token_file(self, plaintext: str) -> None:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        nonce = os.urandom(TOKEN_NONCE_LENGTH)
        ciphertext = AESGCM(self._load_or_create_token_key()).encrypt(
            nonce,
            plaintext.encode("utf-8"),
            TOKEN_MAGIC,
        )
        self.token_file.write_bytes(TOKEN_MAGIC + nonce + ciphertext)
        os.chmod(self.token_file, 0o600)

    def credentials(self) -> Credentials | None:
        if self.token_file.is_file():
            token_json = self._decrypt_token_file()
            credentials = Credentials.from_authorized_user_info(
                json.loads(token_json),
                scopes=self.SCOPES,
            )
            if credentials.expired or not credentials.valid:
                if credentials.refresh_token:
                    credentials.refresh(Request())
                    self._write_encrypted_token_file(credentials.to_json())
                else:
                    return None
            return credentials
        return None

    def authorization_url(self) -> tuple[str, str]:
        if self.credentials_file is None or not self.credentials_file.is_file():
            raise DriveUploadError(
                "Google OAuth credentials file is not configured"
            )
        flow = Flow.from_client_secrets_file(
            str(self.credentials_file),
            scopes=self.SCOPES,
            redirect_uri=self.callback_url,
        )
        authorization_url, state = flow.authorization_url(
            access_type="offline",
            include_granted_scopes="true",
            prompt="consent",
        )
        with self._states_lock:
            self._states[state] = {
                "flow": flow,
                "created_at": time.monotonic(),
            }
        return authorization_url, state

    def complete_authorization(self, code: str, state: str) -> dict:
        with self._states_lock:
            entry = self._states.pop(state, None)
        if entry is None:
            raise DriveUploadError("Google OAuth state is invalid or expired")
        if time.monotonic() - entry["created_at"] > 600:
            raise DriveUploadError("Google OAuth state is invalid or expired")
        flow: Flow = entry["flow"]
        flow.fetch_token(code=code)
        credentials = flow.credentials
        if not credentials.refresh_token and not credentials.valid:
            raise DriveUploadError("Google OAuth did not return usable credentials")
        self._write_encrypted_token_file(credentials.to_json())
        return {
            "authorized": True,
            "token_file": str(self.token_file),
        }

    async def is_online(self) -> bool:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                response = await client.get(self.ONLINE_URL)
                return response.status_code < 500
        except httpx.HTTPError:
            return False

    async def upload_encrypted(
        self,
        file_path: Path,
        backup_id: str | None = None,
    ) -> dict:
        if not file_path.is_file():
            raise DriveUploadError("Encrypted backup file not found")
        if not file_path.read_bytes().startswith(b"STAJIRBK"):
            raise DriveUploadError("Only SMART TAJIR encrypted backups can be uploaded")

        if not await self.is_online():
            raise DriveUploadError("Internet connection is unavailable")

        credentials = self.credentials()
        if credentials is None:
            raise DriveUploadError("Google Drive is not authorized")

        def perform_upload() -> dict:
            service = build(
                "drive",
                "v3",
                credentials=credentials,
                cache_discovery=False,
            )
            folder_id = self.folder_id
            if folder_id is None:
                folder_query = (
                    "name='SMART TAJIR Backups' "
                    "and mimeType='application/vnd.google-apps.folder' "
                    "and trashed=false"
                )
                existing = (
                    service.files()
                    .list(q=folder_query, fields="files(id,name)")
                    .execute()
                    .get("files", [])
                )
                if existing:
                    folder_id = existing[0]["id"]
                else:
                    folder = (
                        service.files()
                        .create(
                            body={
                                "name": "SMART TAJIR Backups",
                                "mimeType": "application/vnd.google-apps.folder",
                            },
                            fields="id",
                        )
                        .execute()
                    )
                    folder_id = folder["id"]

            if backup_id:
                query = (
                    "trashed=false and "
                    f"appProperties has {{key='smart_tajir_backup_id' "
                    f"and value='{backup_id}'}}"
                )
                duplicates = (
                    service.files()
                    .list(q=query, fields="files(id,name,size,appProperties)")
                    .execute()
                    .get("files", [])
                )
                if duplicates:
                    return {
                        "id": duplicates[0]["id"],
                        "name": duplicates[0].get("name"),
                        "duplicate": True,
                        "size": duplicates[0].get("size"),
                    }
            body: dict[str, Any] = {
                "name": file_path.name,
                "mimeType": "application/octet-stream",
                "parents": [folder_id],
            }
            if backup_id:
                body["appProperties"] = {
                    "smart_tajir_backup_id": backup_id
                }
            media = MediaFileUpload(
                str(file_path),
                mimetype="application/octet-stream",
                resumable=True,
            )
            created = (
                service.files()
                .create(
                    body=body,
                    media_body=media,
                    fields="id,name,size,appProperties",
                )
                .execute()
            )
            verified = (
                service.files()
                .get(
                    fileId=created["id"],
                    fields="id,name,size,appProperties",
                )
                .execute()
            )
            if verified.get("name") != file_path.name:
                raise DriveUploadError("Uploaded file name verification failed")
            if int(verified.get("size", -1)) != file_path.stat().st_size:
                raise DriveUploadError("Uploaded file size verification failed")
            return verified

        delay = 1.0
        last_error: Exception | None = None
        for _attempt in range(3):
            try:
                payload = await asyncio.to_thread(perform_upload)
                if not payload.get("id"):
                    raise DriveUploadError("Google Drive returned no file ID")
                return payload
            except Exception as exc:
                last_error = exc
                if not await self.is_online():
                    raise DriveUploadError("Internet connection is unavailable") from exc
                await asyncio.sleep(delay)
                delay *= 2
        raise DriveUploadError(
            f"Google Drive upload failed after retries: {last_error}"
        )

    async def download_encrypted(
        self,
        drive_file_id: str,
        target: Path,
    ) -> dict:
        if not await self.is_online():
            raise DriveUploadError("Internet connection is unavailable")
        credentials = self.credentials()
        if credentials is None:
            raise DriveUploadError("Google Drive is not authorized")

        def perform_download() -> dict:
            service = build(
                "drive",
                "v3",
                credentials=credentials,
                cache_discovery=False,
            )
            metadata = (
                service.files()
                .get(
                    fileId=drive_file_id,
                    fields="id,name,size,appProperties",
                )
                .execute()
            )
            request = service.files().get_media(fileId=drive_file_id)
            from googleapiclient.http import MediaIoBaseDownload

            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("wb") as output:
                downloader = MediaIoBaseDownload(output, request)
                done = False
                while not done:
                    _status, done = downloader.next_chunk()
            if target.stat().st_size != int(metadata.get("size", -1)):
                target.unlink(missing_ok=True)
                raise DriveUploadError("Downloaded file size verification failed")
            return metadata

        return await asyncio.to_thread(perform_download)

    async def disconnect(self) -> None:
        credentials = self.credentials()
        if credentials is not None:
            try:
                credentials.revoke(Request())
            except Exception:
                pass
        self.token_file.unlink(missing_ok=True)
        self.token_key_file.unlink(missing_ok=True)
