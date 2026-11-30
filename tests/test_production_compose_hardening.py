import json
import shutil
import subprocess
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
PROD_COMPOSE = ROOT / "docker-compose.prod.yml"
DEPLOY_SCRIPT = ROOT / "scripts" / "deploy_vps.sh"
README = ROOT / "README.md"
DEPLOYMENT_DOCS = ROOT / "docs" / "deployment.md"
GIT_ATTRIBUTES = ROOT / ".gitattributes"


def test_local_compose_exposes_only_loopback_web_ports():
    docker = shutil.which("docker") or Path("C:/Program Files/Docker/Docker/resources/bin/docker.exe")
    if not Path(docker).is_file() or not (ROOT / ".env").is_file():
        pytest.skip("local Docker Compose configuration is unavailable")
    result = subprocess.run([str(docker), "compose", "config", "--format", "json"], cwd=ROOT, capture_output=True, text=True, check=True)
    services = json.loads(result.stdout)["services"]
    assert not any(services[name].get("ports") for name in ("postgres", "valkey", "mosquitto"))
    for name in ("api", "frontend"):
        assert services[name].get("ports")
        assert all(port["host_ip"] == "127.0.0.1" for port in services[name]["ports"])
    assert str(services["api"]["environment"]["EXPOSE_DEV_EMAIL_TOKENS"]).lower() == "false"
    assert services["frontend"]["build"]["args"]["VITE_MQTT_HOST"] == "broker.example.invalid"


def test_production_compose_keeps_services_behind_local_https_proxy():
    compose = PROD_COMPOSE.read_text(encoding="utf-8")

    for expected in [
        "postgres:",
        "ports: !reset []",
        "valkey:",
        "api:",
        '"127.0.0.1:8000:8000"',
        "frontend:",
        '"127.0.0.1:80:80"',
        "mosquitto:",
        "ENVIRONMENT: production",
    ]:
        assert expected in compose

    assert '"5432:5432"' not in compose
    assert '"6379:6379"' not in compose
    assert '"0.0.0.0:8000:8000"' not in compose
    assert '"1883:1883"' not in compose
    assert '"5173:80"' not in compose


def test_vps_deploy_uses_production_compose_by_default():
    script = DEPLOY_SCRIPT.read_text(encoding="utf-8")

    assert "docker-compose.prod.yml" in script
    assert "compose=(docker compose --env-file .env -f docker-compose.yml -f docker-compose.prod.yml)" in script
    assert '"${compose[@]}" up -d --build --wait' in script
    assert '"${compose[@]}" ps' in script


def test_docs_explain_safe_vps_port_exposure():
    docs = README.read_text(encoding="utf-8") + "\n" + DEPLOYMENT_DOCS.read_text(encoding="utf-8")

    for expected in [
        "docker-compose.prod.yml",
        "PostgreSQL and Valkey are not exposed publicly",
        "authenticated TLS MQTT broker",
        "direct API port 8000 is bound to localhost only",
    ]:
        assert expected in docs


def test_deploy_scripts_keep_linux_line_endings():
    attributes = GIT_ATTRIBUTES.read_text(encoding="utf-8")

    assert "*.sh text eol=lf" in attributes
    assert "docker-compose*.yml text eol=lf" in attributes
