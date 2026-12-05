from pathlib import Path
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.auth import get_settings, validate_csrf, validate_mutation_origin
from app.core.config import Settings
from app.core.errors import AppError
from app.core.rbac import Principal, require_permission
from app.db.database import Database
from app.db.dependencies import get_database, get_db_session
from app.models import AuditEvent, BackupMetadata
from app.schemas.backup import RestoreProductionRequest, RestoreTargetRequest
from app.services.backup_service import BackupService
from app.services.drive_service import DriveService, DriveUploadError
from app.services.restore_service import RestoreService
from app.services.retention_service import RetentionService
from app.services.backup_queue_service import BackupQueueService

router = APIRouter(prefix="/backups", tags=["backups"])


def _resolve_backup_file(backup_dir: Path, file_name: str) -> Path:
    if (
        not file_name
        or "/" in file_name
        or "\\" in file_name
        or Path(file_name).is_absolute()
    ):
        raise AppError("BACKUP_NOT_FOUND", "Backup not found", 404)

    backup_root = backup_dir.expanduser().resolve()
    try:
        source = (backup_root / file_name).resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise AppError("BACKUP_NOT_FOUND", "Backup not found", 404) from exc
    if source.parent != backup_root or not source.is_file():
        raise AppError("BACKUP_NOT_FOUND", "Backup not found", 404)
    return source


def _drive_service(settings: Settings) -> DriveService:
    token_file = (
        settings.drive_token_file
        if settings.drive_token_file is not None
        else settings.effective_database_path.parent / "google_drive_token.json"
    )
    token_key_file = (
        settings.drive_token_key_file
        if settings.drive_token_key_file is not None
        else settings.effective_database_path.parent / "google_drive_token.key"
    )
    return DriveService(
        settings.drive_credentials_file,
        token_file,
        settings.drive_folder_id,
        settings.drive_callback_url,
        token_key_file,
    )


@router.post("")
async def create_backup(
    request: Request,
    db: Session = Depends(get_db_session),
    database: Database = Depends(get_database),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict:
    settings = get_settings(request)
    validate_mutation_origin(request, settings)
    validate_csrf(request, db)
    metadata = BackupService(database, settings, db, principal).create_backup()
    return {
        "id": metadata.id,
        "file_name": metadata.file_name,
        "checksum_sha256": metadata.checksum_sha256,
        "size_bytes": metadata.size_bytes,
        "algorithm": metadata.encryption_algorithm,
    }


@router.get("")
async def list_backups(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict:
    del principal
    records = db.scalars(
        select(BackupMetadata).order_by(BackupMetadata.created_at.desc())
    ).all()
    return {
        "items": [
            {
                "id": record.id,
                "file_name": record.file_name,
                "checksum_sha256": record.checksum_sha256,
                "size_bytes": record.size_bytes,
                "algorithm": record.encryption_algorithm,
                "drive_file_id": record.drive_file_id,
                "drive_uploaded_at": (
                    record.drive_uploaded_at.isoformat()
                    if record.drive_uploaded_at is not None
                    else None
                ),
                "created_at": record.created_at.isoformat(),
            }
            for record in records
        ]
    }


@router.post("/{file_name}/restore-target")
async def restore_to_target(
    file_name: str,
    payload: RestoreTargetRequest,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict:
    settings = get_settings(request)
    validate_mutation_origin(request, settings)
    validate_csrf(request, db)
    backup_dir = (
        settings.backup_dir
        if settings.backup_dir is not None
        else settings.effective_database_path.parent / "backups"
    )
    key_file = (
        settings.backup_key_file
        if settings.backup_key_file is not None
        else settings.effective_database_path.parent / "backup.key"
    )
    metadata = db.scalar(
        select(BackupMetadata).where(BackupMetadata.file_name == file_name)
    )
    expected_sha256 = metadata.checksum_sha256 if metadata is not None else None
    target = RestoreService(
        backup_dir,
        key_file,
        settings.backup_master_key,
        db,
    ).restore_to_separate_target(
        file_name,
        Path(payload.target_path),
        principal,
        expected_sha256,
        settings.effective_database_path.parent,
    )
    return {"restored_target": str(target)}


@router.post("/{file_name}/restore-production")
async def restore_production(
    file_name: str,
    payload: RestoreProductionRequest,
    request: Request,
    db: Session = Depends(get_db_session),
    database: Database = Depends(get_database),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict:
    settings = get_settings(request)
    validate_mutation_origin(request, settings)
    validate_csrf(request, db)
    backup_dir = (
        settings.backup_dir
        if settings.backup_dir is not None
        else settings.effective_database_path.parent / "backups"
    )
    key_file = (
        settings.backup_key_file
        if settings.backup_key_file is not None
        else settings.effective_database_path.parent / "backup.key"
    )
    target = RestoreService(
        backup_dir,
        key_file,
        settings.backup_master_key,
        db,
    )
    metadata = db.scalar(
        select(BackupMetadata).where(BackupMetadata.file_name == file_name)
    )
    expected_sha256 = metadata.checksum_sha256 if metadata is not None else None
    db.close()
    database.dispose(release_instance_lock=False)
    restored_target = target.replace_production(
        file_name,
        settings.effective_database_path,
        payload.confirmation,
        principal,
        expected_sha256,
        settings.effective_database_path,
    )
    return {"production_database": str(restored_target)}


@router.get("/drive/status")
async def drive_status(
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict:
    del db, principal
    settings = get_settings(request)
    service = _drive_service(settings)
    token_file = service.token_file
    credentials = service.credentials()
    return {
        "authorized": credentials is not None and credentials.valid,
        "token_file_configured": token_file.is_file(),
        "credentials_file_configured": (
            settings.drive_credentials_file is not None
            and settings.drive_credentials_file.is_file()
        ),
    }


@router.post("/drive/authorize")
async def drive_authorize(
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict:
    settings = get_settings(request)
    validate_mutation_origin(request, settings)
    validate_csrf(request, db)
    del db, principal
    service = _drive_service(settings)
    try:
        authorization_url, state = service.authorization_url()
    except DriveUploadError as exc:
        return {"authorized": False, "error": str(exc)}
    return {
        "authorized": False,
        "authorization_url": authorization_url,
        "state": state,
    }


@router.get("/drive/callback")
async def drive_callback(
    code: str,
    state: str,
    request: Request,
) -> dict:
    settings = get_settings(request)
    service = _drive_service(settings)
    try:
        result = service.complete_authorization(code, state)
    except DriveUploadError as exc:
        return {"authorized": False, "error": str(exc)}
    return result


@router.post("/{file_name}/drive")
async def upload_backup_to_drive(
    file_name: str,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict:
    settings = get_settings(request)
    validate_mutation_origin(request, settings)
    validate_csrf(request, db)
    backup_dir = (
        settings.backup_dir
        if settings.backup_dir is not None
        else settings.effective_database_path.parent / "backups"
    )
    metadata = db.scalar(
        select(BackupMetadata).where(BackupMetadata.file_name == file_name)
    )
    if metadata is None:
        raise AppError("BACKUP_NOT_FOUND", "Backup not found", 404)
    file_path = _resolve_backup_file(backup_dir, file_name)
    service = _drive_service(settings)
    upload = await service.upload_encrypted(file_path)
    metadata.drive_file_id = upload["id"]
    metadata.drive_uploaded_at = datetime.now(timezone.utc)
    db.add(
        AuditEvent(
            actor_user_id=principal.user.id,
            event_type="backup.drive_uploaded",
            resource_type="backup",
            resource_id=metadata.id,
            details=f'{{"file_name":"{file_name}","drive_file_id":"{upload["id"]}"}}',
        )
    )
    db.flush()
    return {"drive_file_id": upload["id"]}


@router.post("/retention/apply")
async def apply_retention(
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict:
    settings = get_settings(request)
    validate_mutation_origin(request, settings)
    validate_csrf(request, db)
    del principal
    backup_dir = (
        settings.backup_dir
        if settings.backup_dir is not None
        else settings.effective_database_path.parent / "backups"
    )
    removed = RetentionService(db, backup_dir).apply(
        settings.backup_retention_count
    )
    return {"removed": [record.file_name for record in removed]}


@router.get("/queue")
async def get_backup_queue(
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict:
    del principal
    records = BackupQueueService(db, get_settings(request)).get_status()
    return {
        "items": [
            {
                "backup_id": record.backup_id,
                "file_name": record.file_name,
                "status": record.status.value,
                "retry_count": record.retry_count,
                "last_attempt_at": (
                    record.last_attempt_at.isoformat()
                    if record.last_attempt_at is not None
                    else None
                ),
                "last_error": record.last_error,
                "drive_file_id": record.drive_file_id,
                "uploaded_at": (
                    record.uploaded_at.isoformat()
                    if record.uploaded_at is not None
                    else None
                ),
            }
            for record in records
        ]
    }
