import base64
import json
import os
import struct
import threading
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from argon2.low_level import Type, hash_secret_raw


MAGIC = b"STAJIRBK"
NONCE_LENGTH = 12
PASSPHRASE_MAGIC = b"STAJIRBK2"
PASSPHRASE_SALT_LENGTH = 16
ARGON2_TIME_COST = 3
ARGON2_MEMORY_KB = 65536
ARGON2_PARALLELISM = 2


_recovery_passphrase: str | None = None
_recovery_lock = threading.Lock()


def set_recovery_passphrase(passphrase: str) -> None:
    global _recovery_passphrase
    if len(passphrase) < 12:
        raise EncryptionError("Recovery passphrase must be at least 12 characters")
    with _recovery_lock:
        _recovery_passphrase = passphrase


def clear_recovery_passphrase() -> None:
    global _recovery_passphrase
    with _recovery_lock:
        _recovery_passphrase = None


def get_recovery_passphrase() -> str | None:
    with _recovery_lock:
        return _recovery_passphrase


def create_recovery_verifier(
    passphrase: str,
    verifier_file: Path,
) -> None:
    set_recovery_passphrase(passphrase)
    salt = os.urandom(PASSPHRASE_SALT_LENGTH)
    nonce = os.urandom(NONCE_LENGTH)
    challenge = os.urandom(32)
    service = EncryptionService(AESGCM.generate_key(bit_length=256))
    key = service.derive_passphrase_key(
        passphrase,
        salt,
        ARGON2_TIME_COST,
        ARGON2_MEMORY_KB,
        ARGON2_PARALLELISM,
    )
    ciphertext = AESGCM(key).encrypt(nonce, challenge, PASSPHRASE_MAGIC)
    payload = {
        "version": 1,
        "salt": base64.urlsafe_b64encode(salt).decode("ascii"),
        "nonce": base64.urlsafe_b64encode(nonce).decode("ascii"),
        "ciphertext": base64.urlsafe_b64encode(ciphertext).decode("ascii"),
        "time_cost": ARGON2_TIME_COST,
        "memory_kb": ARGON2_MEMORY_KB,
        "parallelism": ARGON2_PARALLELISM,
    }
    verifier_file.parent.mkdir(parents=True, exist_ok=True)
    verifier_file.write_text(json.dumps(payload), encoding="utf-8")
    os.chmod(verifier_file, 0o600)


def unlock_recovery_verifier(
    passphrase: str,
    verifier_file: Path,
) -> None:
    if not verifier_file.is_file():
        raise EncryptionError("Recovery passphrase verifier is not configured")
    payload = json.loads(verifier_file.read_text(encoding="utf-8"))
    salt = base64.urlsafe_b64decode(payload["salt"])
    nonce = base64.urlsafe_b64decode(payload["nonce"])
    ciphertext = base64.urlsafe_b64decode(payload["ciphertext"])
    service = EncryptionService(AESGCM.generate_key(bit_length=256))
    key = service.derive_passphrase_key(
        passphrase,
        salt,
        int(payload["time_cost"]),
        int(payload["memory_kb"]),
        int(payload["parallelism"]),
    )
    try:
        AESGCM(key).decrypt(nonce, ciphertext, PASSPHRASE_MAGIC)
    except InvalidTag as exc:
        raise EncryptionError("Recovery passphrase is incorrect") from exc
    set_recovery_passphrase(passphrase)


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

    def derive_passphrase_key(
        self,
        passphrase: str,
        salt: bytes,
        time_cost: int,
        memory_kb: int,
        parallelism: int,
    ) -> bytes:
        del self
        return hash_secret_raw(
            secret=passphrase.encode("utf-8"),
            salt=salt,
            time_cost=time_cost,
            memory_cost=memory_kb,
            parallelism=parallelism,
            hash_len=32,
            type=Type.ID,
        )

    def encrypt_passphrase(self, plaintext: bytes, passphrase: str) -> bytes:
        salt = os.urandom(PASSPHRASE_SALT_LENGTH)
        nonce = os.urandom(NONCE_LENGTH)
        header = (
            PASSPHRASE_MAGIC
            + bytes([1])
            + salt
            + nonce
            + struct.pack(">III", ARGON2_TIME_COST, ARGON2_MEMORY_KB, ARGON2_PARALLELISM)
        )
        key = self.derive_passphrase_key(
            passphrase,
            salt,
            ARGON2_TIME_COST,
            ARGON2_MEMORY_KB,
            ARGON2_PARALLELISM,
        )
        ciphertext = AESGCM(key).encrypt(nonce, plaintext, header)
        return header + ciphertext

    def decrypt_passphrase(self, envelope: bytes, passphrase: str) -> bytes:
        minimum = len(PASSPHRASE_MAGIC) + 1 + PASSPHRASE_SALT_LENGTH + NONCE_LENGTH + 12 + 16
        if len(envelope) < minimum:
            raise EncryptionError("Passphrase backup is truncated")
        if envelope[: len(PASSPHRASE_MAGIC)] != PASSPHRASE_MAGIC:
            raise EncryptionError("Passphrase backup format is invalid")
        offset = len(PASSPHRASE_MAGIC)
        version = envelope[offset]
        offset += 1
        if version != 1:
            raise EncryptionError("Unsupported backup encryption version")
        salt = envelope[offset : offset + PASSPHRASE_SALT_LENGTH]
        offset += PASSPHRASE_SALT_LENGTH
        nonce = envelope[offset : offset + NONCE_LENGTH]
        offset += NONCE_LENGTH
        time_cost, memory_kb, parallelism = struct.unpack(
            ">III",
            envelope[offset : offset + 12],
        )
        offset += 12
        header = envelope[:offset]
        ciphertext = envelope[offset:]
        if time_cost < 1 or time_cost > 20:
            raise EncryptionError("Invalid KDF parameters")
        if memory_kb < 1024 or memory_kb > 1024 * 1024:
            raise EncryptionError("Invalid KDF parameters")
        if parallelism < 1 or parallelism > 16:
            raise EncryptionError("Invalid KDF parameters")
        key = self.derive_passphrase_key(
            passphrase,
            salt,
            time_cost,
            memory_kb,
            parallelism,
        )
        try:
            return AESGCM(key).decrypt(nonce, ciphertext, header)
        except InvalidTag as exc:
            raise EncryptionError("Backup authentication failed or recovery passphrase is wrong") from exc
