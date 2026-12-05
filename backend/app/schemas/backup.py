from pydantic import BaseModel, Field


class RestoreTargetRequest(BaseModel):
    target_path: str = Field(min_length=1, max_length=2048)


class RestoreProductionRequest(BaseModel):
    confirmation: str
