from fastapi import APIRouter, Depends

from app.db.database import Database
from app.db.dependencies import get_database

router = APIRouter(tags=["database"])


@router.get("/database/health")
async def database_health(database: Database = Depends(get_database)) -> dict[str, str]:
    return database.health()
