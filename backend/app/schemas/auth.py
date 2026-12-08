from datetime import datetime

from pydantic import BaseModel, Field


class OwnerSetupRequest(BaseModel):
    username: str = Field(min_length=3, max_length=80)
    password: str = Field(min_length=12, max_length=128)


class LoginRequest(BaseModel):
    username: str = Field(min_length=3, max_length=80)
    password: str = Field(min_length=1, max_length=128)


class AuthResponse(BaseModel):
    csrf_token: str


class AuthUserResponse(BaseModel):
    id: str
    username: str
    status: str
    roles: list[str]


class UserCreateRequest(BaseModel):
    username: str = Field(min_length=3, max_length=80)
    password: str = Field(min_length=12, max_length=128)
    role: str = Field(pattern=r"^(Manager|Accountant|Employee)$")


class AuthSessionResponse(BaseModel):
    id: str
    created_at: datetime
    expires_at: datetime
    revoked_at: datetime | None
    is_current: bool
