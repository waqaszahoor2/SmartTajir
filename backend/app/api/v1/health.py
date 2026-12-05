from fastapi import APIRouter, Depends
from app.db.database import Database
from app.db.dependencies import get_database

router = APIRouter(tags=["health"])


@router.get("/health")
async def health(database: Database = Depends(get_database)) -> dict[str, str]:
    health_result = database.health()
    return {"status": "ok" if health_result["status"] == "ok" else "error"}
