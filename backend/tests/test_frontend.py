from pathlib import Path
import re
import sys

from fastapi.testclient import TestClient

from app.main import create_app


def test_frontend_is_served_from_root(client: TestClient) -> None:
    response = client.get("/")
    build_index = Path(__file__).resolve().parents[2] / "frontend" / "dist" / "index.html"

    if build_index.is_file():
        assert response.status_code == 200
        assert "<title>SMART TAJIR</title>" in response.text
        scripts = re.findall(r'<script[^>]+src="([^"]+)"', response.text)
        assert scripts
        assert client.get(scripts[0]).status_code == 200
    else:
        assert response.status_code == 503


def test_frontend_is_served_from_pyinstaller_bundle(
    monkeypatch,
    tmp_path: Path,
    test_settings,
) -> None:
    bundle_root = tmp_path / "bundle"
    frontend_dist = bundle_root / "frontend" / "dist"
    assets = frontend_dist / "assets"
    assets.mkdir(parents=True)
    (frontend_dist / "index.html").write_text("<title>SMART TAJIR</title>")
    (assets / "app.js").write_text("window.ready = true")
    monkeypatch.setattr(sys, "_MEIPASS", str(bundle_root), raising=False)

    with TestClient(create_app(test_settings)) as client:
        assert "<title>SMART TAJIR</title>" in client.get("/").text
        assert client.get("/assets/app.js").text == "window.ready = true"
