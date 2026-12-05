import asyncio
import base64
from decimal import Decimal
from pathlib import Path

import pytest

from app.core.config import Settings
from app.core.errors import AppError
from app.core.rbac import PERMISSIONS, Principal
from app.db.database import Database
from app.models import Base, Product, BackupMetadata
from app.models import User
from app.services.backup_service import BackupService
from app.api.v1.backups import _resolve_backup_file
from app.core.restore_guard import RestoreCoordinator
from app.services.drive_service import DriveService, DriveUploadError
from app.services.encryption_service import EncryptionError, EncryptionService
from app.services.restore_service import RestoreService


def prepare_backup_database(tmp_path, name: str) -> tuple[Settings, Database, Principal]:
    settings = Settings(
        app_env="test",
        test_database_path=tmp_path / name,
        backup_dir=tmp_path / "backups",
        backup_key_file=tmp_path / "backup.key",
        backup_retention_count=3,
    )
    database = Database(settings)
    database.initialize()
    Base.metadata.create_all(database.engine)
    with database.transaction() as db:
        user = User(username="backup-owner", password_hash="test")
        db.add(user)
        db.flush()
        product = Product(
            sku="BACKUP-001",
            name="Backup Product",
            selling_price=Decimal("100"),
            cost_price=Decimal("60"),
        )
        db.add(product)
        db.flush()
        principal = Principal(
            user=user,
            roles=("Owner",),
            permissions=frozenset(PERMISSIONS),
        )
    return settings, database, principal


def test_snapshot_encrypts_and_lists_backup(tmp_path) -> None:
    settings, database, principal = prepare_backup_database(tmp_path, "snapshot.db")

    with database.transaction() as db:
        metadata = BackupService(
            database,
            settings,
            db,
            principal,
        ).create_backup()
        assert metadata.encryption_algorithm == "aes-256-gcm-v1"
        assert metadata.file_name.endswith(".stajir")
        assert metadata.size_bytes > 0

        backup_file = settings.backup_dir / metadata.file_name
        assert backup_file.read_bytes().startswith(b"STAJIRBK")
    database.dispose()


def test_tampering_and_wrong_key_are_rejected(tmp_path) -> None:
    settings, database, principal = prepare_backup_database(tmp_path, "tamper.db")

    with database.transaction() as db:
        metadata = BackupService(database, settings, db, principal).create_backup()
    database.dispose()

    backup_file = settings.backup_dir / metadata.file_name
    tampered = settings.backup_dir / "tampered.stajir"
    data = bytearray(backup_file.read_bytes())
    data[-1] ^= 0x01
    tampered.write_bytes(data)

    wrong_key = base64.urlsafe_b64encode(bytes(range(32))).decode("ascii")
    encryption = EncryptionService.from_value(wrong_key)
    with pytest.raises(EncryptionError):
        encryption.decrypt(backup_file.read_bytes())

    restore_db = Database(settings)
    restore_db.initialize()
    with restore_db.transaction() as db:
        restore = RestoreService(
            settings.backup_dir,
            settings.backup_key_file,
            None,
            db,
        )
        with pytest.raises(AppError) as exc:
            restore.restore_to_separate_target(
                tampered.name,
                tmp_path / "restored.db",
                principal,
                hashlib_sha256(tampered),
            )
        assert exc.value.code == "BACKUP_AUTHENTICATION_FAILED"
    restore_db.dispose()


def hashlib_sha256(path: Path) -> str:
    import hashlib

    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_restore_to_separate_target_preserves_production(tmp_path) -> None:
    settings, database, principal = prepare_backup_database(tmp_path, "restore.db")

    with database.transaction() as db:
        metadata = BackupService(database, settings, db, principal).create_backup()
    database.dispose()

    restore_db = Database(settings)
    restore_db.initialize()
    target = tmp_path / "separate-restored.db"
    with restore_db.transaction() as db:
        restored = RestoreService(
            settings.backup_dir,
            settings.backup_key_file,
            None,
            db,
        ).restore_to_separate_target(
            metadata.file_name,
            target,
            principal,
            metadata.checksum_sha256,
        )
        assert restored == target
        assert target.exists()
        assert settings.test_database_path.exists()
    restore_db.dispose()


def test_production_restore_requires_exact_confirmation(tmp_path) -> None:
    settings, database, principal = prepare_backup_database(tmp_path, "production.db")

    with database.transaction() as db:
        metadata = BackupService(database, settings, db, principal).create_backup()

    with database.transaction() as db:
        restore = RestoreService(
            settings.backup_dir,
            settings.backup_key_file,
            None,
            db,
        )
        with pytest.raises(AppError) as exc:
            restore.replace_production(
                metadata.file_name,
                tmp_path / "live.db",
                "wrong-confirmation",
                principal,
                metadata.checksum_sha256,
            )
        assert exc.value.code == "RESTORE_CONFIRMATION_REQUIRED"
    database.dispose()


def test_production_restore_rejects_wrong_live_target(tmp_path) -> None:
    settings, database, principal = prepare_backup_database(tmp_path, "wrong-live.db")

    with database.transaction() as db:
        metadata = BackupService(database, settings, db, principal).create_backup()
        restore = RestoreService(
            settings.backup_dir,
            settings.backup_key_file,
            None,
            db,
        )
        with pytest.raises(AppError) as exc:
            restore.replace_production(
                metadata.file_name,
                tmp_path / "not-live.db",
                "OVERWRITE_PRODUCTION",
                principal,
                metadata.checksum_sha256,
                settings.test_database_path,
            )
        assert exc.value.code == "INVALID_RESTORE_TARGET"
    database.dispose()


def test_retention_removes_old_metadata_and_files(tmp_path) -> None:
    settings, database, principal = prepare_backup_database(tmp_path, "retention.db")
    settings.backup_retention_count = 2

    with database.transaction() as db:
        records = [
            BackupService(database, settings, db, principal).create_backup()
            for _ in range(4)
        ]
        remaining = db.query(BackupMetadata).count()
        assert remaining == 2
        assert all(
            (settings.backup_dir / record.file_name).exists()
            for record in records[-2:]
        )
    database.dispose()


def test_interrupted_backup_partial_file_is_not_promoted(tmp_path) -> None:
    settings, database, principal = prepare_backup_database(tmp_path, "interrupted.db")

    partial = settings.backup_dir / "interrupted.partial"
    settings.backup_dir.mkdir(parents=True, exist_ok=True)
    partial.write_bytes(b"incomplete")

    with database.transaction() as db:
        metadata = BackupService(database, settings, db, principal).create_backup()
        assert metadata.file_name.endswith(".stajir")
        assert partial.exists()
        assert not metadata.file_name.endswith(".partial")
    database.dispose()


def test_drive_rejects_unconfigured_or_plaintext(tmp_path) -> None:
    plaintext = tmp_path / "plain.db"
    plaintext.write_bytes(b"not-an-encrypted-backup")

    async def run() -> None:
        with pytest.raises(DriveUploadError):
            await DriveService(None).upload_encrypted(plaintext)

    asyncio.run(run())


def test_drive_backup_path_rejects_traversal_and_accepts_child_file(tmp_path) -> None:
    backup_dir = tmp_path / "backups"
    backup_dir.mkdir()
    backup_file = backup_dir / "valid.stajir"
    backup_file.write_bytes(b"STAJIRBK")

    assert _resolve_backup_file(backup_dir, backup_file.name) == backup_file.resolve()
    with pytest.raises(AppError) as exc:
        _resolve_backup_file(backup_dir, "..\\outside.stajir")
    assert exc.value.code == "BACKUP_NOT_FOUND"


def test_restore_coordinator_waits_for_active_requests_and_blocks_new_ones() -> None:
    async def run() -> None:
        coordinator = RestoreCoordinator()
        restore_started = asyncio.Event()
        allow_restore_exit = asyncio.Event()
        request_started = asyncio.Event()

        async def restore() -> None:
            async with coordinator.restore():
                restore_started.set()
                await allow_restore_exit.wait()

        async def request() -> None:
            async with coordinator.request():
                request_started.set()

        async with coordinator.request():
            restore_task = asyncio.create_task(restore())
            await asyncio.sleep(0)
            assert not restore_started.is_set()

        await asyncio.wait_for(restore_started.wait(), timeout=1)
        request_task = asyncio.create_task(request())
        await asyncio.sleep(0)
        assert not request_started.is_set()

        allow_restore_exit.set()
        await restore_task
        await asyncio.wait_for(request_started.wait(), timeout=1)
        await request_task

    asyncio.run(run())


def test_drive_authorization_requires_credentials_file(tmp_path) -> None:
    service = DriveService(
        credentials_file=tmp_path / "missing_client.json",
        token_file=tmp_path / "drive_token.json",
    )

    with pytest.raises(DriveUploadError, match="credentials file"):
        service.authorization_url()


def test_drive_oauth_state_callback_saves_private_token(tmp_path, monkeypatch) -> None:
    credentials_file = tmp_path / "google_credentials.json"
    credentials_file.write_text("{}", encoding="utf-8")
    token_file = tmp_path / "google_drive_token.json"

    class FakeCredentials:
        refresh_token = "refresh-token"
        valid = True

        def to_json(self) -> str:
            return '{"refresh_token":"refresh-token","token":"access-token"}'

    class FakeFlow:
        credentials = FakeCredentials()

        @classmethod
        def from_client_secrets_file(cls, *_args, **_kwargs):
            return cls()

        def authorization_url(self, **_kwargs):
            return "https://accounts.google.test/authorize", "test-state"

        def fetch_token(self, code: str) -> None:
            assert code == "test-code"

    monkeypatch.setattr(
        "app.services.drive_service.Flow",
        FakeFlow,
    )

    service = DriveService(
        credentials_file=credentials_file,
        token_file=token_file,
        callback_url="http://127.0.0.1:8000/api/v1/backups/drive/callback",
    )
    authorization_url, state = service.authorization_url()
    assert authorization_url.startswith("https://accounts.google.test/")
    assert state == "test-state"

    result = service.complete_authorization("test-code", state)
    assert result["authorized"] is True
    assert token_file.is_file()

    with pytest.raises(DriveUploadError, match="invalid or expired"):
        service.complete_authorization("test-code", state)


def test_drive_status_and_authorize_endpoints(owner_client) -> None:
    client, csrf = owner_client

    status = client.get("/api/v1/backups/drive/status")
    assert status.status_code == 200
    assert status.json()["authorized"] is False

    authorized = client.post(
        "/api/v1/backups/drive/authorize",
        headers={"X-CSRF-Token": csrf},
    )
    assert authorized.status_code == 200
    assert authorized.json()["authorized"] is False
    assert "credentials file" in authorized.json()["error"].lower()

    callback = client.get(
        "/api/v1/backups/drive/callback",
        params={"code": "bad-code", "state": "bad-state"},
    )
    assert callback.status_code == 200
    assert callback.json()["authorized"] is False
