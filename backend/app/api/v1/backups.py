from pathlib import Path

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.auth import get_settings, validate_csrf, validate_mutation_origin
from app.core.rbac import Principal, require_permission
from app.db.database import Database
from app.db.dependencies import get_database, get_db_session
from app.models import BackupMetadata
from app.schemas.backup import RestoreProductionRequest, RestoreTargetRequest
from app.services.backup_service import BackupService
from app.services.drive_service import DriveService
from app.services.restore_service import RestoreService
from app.services.retention_service import RetentionService

router = APIRouter(prefix="/backups", tags=["backups"])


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
    database.dispose()
    restored_target = target.replace_production(
        file_name,
        settings.effective_database_path,
        payload.confirmation,
        principal,
        expected_sha256,
        settings.effective_database_path,
    )
    return {"production_database": str(restored_target)}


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
    del principal
    backup_dir = (
        settings.backup_dir
        if settings.backup_dir is not None
        else settings.effective_database_path.parent / "backups"
    )
    file_path = backup_dir / file_name
    upload = await DriveService(settings.drive_access_token).upload_encrypted(file_path)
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
