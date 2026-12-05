from argon2 import PasswordHasher
from argon2.exceptions import Argon2Error

password_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return password_hasher.verify(password_hash, password)
    except (Argon2Error, ValueError):
        return False
