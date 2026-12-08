from pathlib import Path
import re

from fastapi.testclient import TestClient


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
