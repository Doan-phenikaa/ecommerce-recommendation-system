from importlib.metadata import version

import pytest
from fastapi.testclient import TestClient

from marketnest_recs import __version__
from marketnest_recs.app import create_app
from marketnest_recs.config import Settings


def test_installed_package_version():
    assert version("marketnest-recommendation-v2") == __version__


def test_default_and_explicit_configuration():
    assert Settings.from_environment({}).environment == "development"
    assert Settings.from_environment({"RECS_V2_ENV": "test"}).environment == "test"


def test_invalid_configuration_fails_fast():
    with pytest.raises(ValueError, match="RECS_V2_ENV"):
        Settings.from_environment({"RECS_V2_ENV": "invalid"})


def test_health_without_database_or_model(monkeypatch):
    import socket

    def reject_network(*args, **kwargs):
        raise AssertionError("Health must not open an external connection")

    monkeypatch.setattr(socket, "create_connection", reject_network)
    application = create_app(Settings(environment="test"))
    with TestClient(application) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "marketnest-recommendation-v2",
        "version": __version__,
    }


def test_application_factories_do_not_share_configuration():
    first = create_app(Settings(environment="test"))
    second = create_app(Settings(environment="development"))
    assert first.state.settings.environment == "test"
    assert second.state.settings.environment == "development"
