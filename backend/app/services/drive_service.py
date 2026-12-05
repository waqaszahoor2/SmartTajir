import asyncio
from pathlib import Path

import httpx


class DriveUploadError(RuntimeError):
    pass


class DriveService:
    UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files?uploadType=media"

    def __init__(self, access_token: str | None) -> None:
        self.access_token = access_token

    async def upload_encrypted(self, file_path: Path) -> dict:
        if not self.access_token:
            raise DriveUploadError("Google Drive OAuth access token is not configured")
        if not file_path.is_file():
            raise DriveUploadError("Encrypted backup file not found")

        data = file_path.read_bytes()
        if not data.startswith(b"STAJIRBK"):
            raise DriveUploadError("Only SMART TAJIR encrypted backups can be uploaded")

        delay = 0.5
        last_error: Exception | None = None
        async with httpx.AsyncClient(timeout=30) as client:
            for _attempt in range(3):
                try:
                    response = await client.post(
                        self.UPLOAD_URL,
                        headers={
                            "Authorization": f"Bearer {self.access_token}",
                            "Content-Type": "application/octet-stream",
                        },
                        content=data,
                    )
                    if response.status_code in (200, 201):
                        payload = response.json()
                        if not isinstance(payload, dict) or not payload.get("id"):
                            raise DriveUploadError("Google Drive returned an invalid response")
                        return payload
                    if response.status_code in (401, 403):
                        raise DriveUploadError(
                            "Google Drive authentication or authorization failed"
                        )
                    last_error = DriveUploadError(
                        f"Google Drive upload failed with HTTP {response.status_code}"
                    )
                except httpx.HTTPError as exc:
                    last_error = DriveUploadError(f"Google Drive offline or unreachable: {exc}")
                await asyncio.sleep(delay)
                delay *= 2
        raise DriveUploadError(str(last_error or "Google Drive upload failed"))
