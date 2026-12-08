from fastapi.testclient import TestClient


def test_owner_can_create_users_and_update_store_settings(
    owner_client: tuple[TestClient, str],
) -> None:
    client, csrf_token = owner_client
    headers = {"X-CSRF-Token": csrf_token}

    created_user = client.post(
        "/api/v1/auth/users",
        headers=headers,
        json={
            "username": "cashier",
            "password": "strong-cashier-password",
            "role": "Employee",
        },
    )
    assert created_user.status_code == 200
    assert created_user.json()["roles"] == ["Employee"]
    assert "password" not in created_user.json()

    updated_settings = client.patch(
        "/api/v1/settings",
        headers=headers,
        json={
            "name": "Smart Tajir Store",
            "city": "Lahore",
            "address": "Main Road",
            "tax_rate": "17%",
        },
    )
    assert updated_settings.status_code == 200
    assert updated_settings.json()["name"] == "Smart Tajir Store"
    assert client.get("/api/v1/settings").json() == updated_settings.json()
