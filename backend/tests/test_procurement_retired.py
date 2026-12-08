from fastapi.testclient import TestClient


def test_supplier_and_procurement_endpoints_are_removed(client: TestClient) -> None:
    for method, path in (
        ("get", "/api/v1/procurement/suppliers"),
        ("get", "/api/v1/procurement/purchases"),
        ("get", "/api/v1/nlp/suppliers/compare/product-id"),
        ("post", "/api/v1/nlp/purchases/drafts"),
        ("get", "/api/v1/reports/purchases"),
    ):
        response = getattr(client, method)(path)
        assert response.status_code == 404
