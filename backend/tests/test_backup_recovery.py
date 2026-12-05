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
        assert metadata.encryption_algorithm == "AES-256-GCM"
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
