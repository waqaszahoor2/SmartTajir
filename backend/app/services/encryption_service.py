import base64
import os
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


MAGIC = b"STAJIRBK"
NONCE_LENGTH = 12


class EncryptionError(RuntimeError):
    pass


class EncryptionService:
    def __init__(self, key: bytes) -> None:
        if len(key) != 32:
            raise EncryptionError("AES-256-GCM requires a 32-byte key")
        self._key = key
        self._aes = AESGCM(key)

    @classmethod
    def from_value(cls, value: str) -> "EncryptionService":
        try:
            key = base64.urlsafe_b64decode(value.encode("ascii"))
        except Exception as exc:
            raise EncryptionError("Backup key must be base64url encoded") from exc
        return cls(key)

    @classmethod
    def load_or_create(cls, key_file: Path, configured_key: str | None = None) -> "EncryptionService":
        if configured_key:
            return cls.from_value(configured_key)

        key_file.parent.mkdir(parents=True, exist_ok=True)
        if not key_file.exists():
            key = AESGCM.generate_key(bit_length=256)
            key_file.write_bytes(base64.urlsafe_b64encode(key))
            os.chmod(key_file, 0o600)
            return cls(key)
        if key_file.stat().st_size > 128:
            raise EncryptionError("Backup key file is invalid")
        value = key_file.read_text(encoding="ascii").strip()
        os.chmod(key_file, 0o600)
        return cls.from_value(value)

    def encrypt(self, plaintext: bytes) -> bytes:
        nonce = os.urandom(NONCE_LENGTH)
        ciphertext = self._aes.encrypt(nonce, plaintext, MAGIC)
        return MAGIC + nonce + ciphertext

    def decrypt(self, envelope: bytes) -> bytes:
        if len(envelope) < len(MAGIC) + NONCE_LENGTH + 16:
            raise EncryptionError("Encrypted backup is truncated")
        if envelope[: len(MAGIC)] != MAGIC:
            raise EncryptionError("Encrypted backup format is invalid")
        nonce_start = len(MAGIC)
        nonce = envelope[nonce_start : nonce_start + NONCE_LENGTH]
        ciphertext = envelope[nonce_start + NONCE_LENGTH :]
        try:
            return self._aes.decrypt(nonce, ciphertext, MAGIC)
        except InvalidTag as exc:
            raise EncryptionError("Backup authentication failed or key is incorrect") from exc
