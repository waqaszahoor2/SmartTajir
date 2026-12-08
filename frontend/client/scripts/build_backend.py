from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys

PROJECT_ROOT = Path(__file__).resolve().parents[3]
BACKEND_DIR = PROJECT_ROOT / "backend"
CLIENT_DIR = Path(__file__).resolve().parents[1]
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
OUTPUT_DIR = CLIENT_DIR / "build" / "backend"
WORK_DIR = CLIENT_DIR / "build" / "pyinstaller"
SERVICE_NAME = "smart-tajir-service"


def python_executable() -> str:
    configured_python = os.environ.get("PYTHON")
    if configured_python:
        return configured_python

    venv_python = (
        BACKEND_DIR
        / ".venv"
        / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    )
    return str(venv_python) if venv_python.is_file() else sys.executable


def add_data_argument(source: Path, destination: str) -> str:
    return f"{source}{os.pathsep}{destination}"


def main() -> None:
    if not (FRONTEND_DIST / "index.html").is_file():
        raise FileNotFoundError("Build the frontend before packaging the backend")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    command = [
        python_executable(),
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--name",
        SERVICE_NAME,
        "--distpath",
        str(OUTPUT_DIR),
        "--workpath",
        str(WORK_DIR),
        "--specpath",
        str(WORK_DIR),
        "--paths",
        str(BACKEND_DIR),
        "--paths",
        str(PROJECT_ROOT),
        "--collect-all",
        "uvicorn",
        "--collect-submodules",
        "app",
        "--collect-submodules",
        "nlp_engine",
        "--add-data",
        add_data_argument(BACKEND_DIR / "alembic.ini", "."),
        "--add-data",
        add_data_argument(BACKEND_DIR / "app" / "migrations", "app/migrations"),
        "--add-data",
        add_data_argument(FRONTEND_DIST, "frontend/dist"),
        str(BACKEND_DIR / "desktop_server.py"),
    ]
    subprocess.run(command, cwd=BACKEND_DIR, check=True)


if __name__ == "__main__":
    main()
