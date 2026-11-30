from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
LIBRARY = ROOT / "arduino" / "SparkIoT"


def test_sparkiot_arduino_library_has_installable_package_shape():
    assert (LIBRARY / "library.properties").exists()
    assert (LIBRARY / "keywords.txt").exists()
    assert (LIBRARY / "README.md").exists()
    assert (LIBRARY / "src" / "SparkIoT.h").exists()
    assert (LIBRARY / "src" / "SparkIoT.cpp").exists()

    manifest = (LIBRARY / "library.properties").read_text(encoding="utf-8")
    assert "name=SparkIoT" in manifest
    assert "version=1.0.0" in manifest
    assert "architectures=*" in manifest
    assert "depends=PubSubClient" in manifest

    keywords = (LIBRARY / "keywords.txt").read_text(encoding="utf-8")
    for expected in ["SparkIoT\tKEYWORD1", "virtualWrite\tKEYWORD2", "setLocation\tKEYWORD2", "onCommand\tKEYWORD2"]:
        assert expected in keywords


def test_sparkiot_library_exposes_clean_blynk_style_api():
    header = (LIBRARY / "src" / "SparkIoT.h").read_text(encoding="utf-8")
    implementation = (LIBRARY / "src" / "SparkIoT.cpp").read_text(encoding="utf-8")

    for expected in [
        "bool begin(",
        "bool begin(Client& networkClient,",
        "void run()",
        "bool virtualWrite(const char* channel, float value",
        "bool virtualWrite(const char* channel, bool value",
        "bool virtualWrite(const char* channel, const char* value",
        "bool setLocation(",
        "bool setCameraUrl(",
        "void onCommand(",
        "bool ack(",
        "bool publishStatus(",
        "const char* lastError()",
        "int mqttState()",
        "extern SparkIoTClient SparkIoT;",
    ]:
        assert expected in header

    for expected in [
        "spark/v1/",
        "/telemetry/",
        "/command/#",
        "/ack/",
        "escapeJson",
        "\\\\n",
        "\\\\\"",
        "PubSubClient",
        "SparkIoTClient SparkIoT;",
        "_networkClient",
        "_managedWiFi",
        "_lastError",
        "_lastMqttState",
        "publishStatus",
    ]:
        assert expected in implementation


def test_sparkiot_library_documents_json_safe_payloads_vps_hosting_and_external_clients():
    docs = (ROOT / "docs" / "arduino-library.md").read_text(encoding="utf-8")
    library_readme = (LIBRARY / "README.md").read_text(encoding="utf-8")

    for content in [docs, library_readme]:
        assert "quotes, backslashes, and newlines" in content
        assert "Do not use `localhost` from a real board" in content
        assert "mqtt.rectronx.com" in content
        assert "Client adapter mode" in content
        assert "EthernetClient" in content
        assert "WiFiNINA" in content
        assert "SparkIoT.begin(networkClient" in content
        assert "SparkIoT.publishStatus(\"online\")" in content
        assert "SparkIoT.lastError()" in content
        assert "SparkIoT.mqttState()" in content


def test_sparkiot_library_has_zip_packager_for_arduino_ide_install():
    packager = ROOT / "scripts" / "package_arduino_library.py"
    assert packager.exists()

    content = packager.read_text(encoding="utf-8")
    assert "SparkIoT-Arduino-Library-v1.0.0.zip" in content
    assert "arduino/SparkIoT" in content
    assert "library.properties" in content
    assert "ZipFile" in content


def test_sparkiot_v1_release_contract_documents_supported_boards_and_protocol():
    manifest = (LIBRARY / "library.properties").read_text(encoding="utf-8")
    docs = (ROOT / "docs" / "arduino-library.md").read_text(encoding="utf-8")
    library_readme = (LIBRARY / "README.md").read_text(encoding="utf-8")

    assert "sentence=Official Spark IoT Arduino Library v1" in manifest
    for content in [docs, library_readme]:
        assert "SparkIoT Arduino Library v1.0.0" in content
        assert "ESP32" in content
        assert "ESP8266" in content
        assert "Arduino Uno R4 WiFi" in content
        assert "Arduino Ethernet" in content
        assert "spark/v1/{tenant_id}/{device_id}/telemetry/{signal_id}" in content
        assert "spark/v1/{tenant_id}/{device_id}/command/{signal_id}" in content
        assert "spark/v1/{tenant_id}/{device_id}/ack/{signal_id}" in content
        assert "Install from ZIP" in content


def test_sparkiot_library_ships_beginner_friendly_examples():
    examples = {
        "ESP32_Smart_Irrigation/ESP32_Smart_Irrigation.ino": ["#include <SparkIoT.h>", "SparkIoT.writeSignal(\"S0\"", "SparkIoT.onCommand(\"S3\"", "SparkIoT.ack(\"S3\""],
        "ESP8266_Home_Relay/ESP8266_Home_Relay.ino": ["#include <SparkIoT.h>", "SparkIoT.writeSignal(\"S1\"", "SparkIoT.onCommand(\"S0\""],
        "GPS_Tracker/GPS_Tracker.ino": ["#include <SparkIoT.h>", "SparkIoT.setLocation(\"S0\""],
        "Camera_URL/Camera_URL.ino": ["#include <SparkIoT.h>", "SparkIoT.setCameraUrl(\"S0\""],
        "Generic_Client_Adapter/Generic_Client_Adapter.ino": ["#include <SparkIoT.h>", "EthernetClient networkClient", "SparkIoT.begin(networkClient", "SparkIoT.writeSignal(\"S0\""],
    }

    for relative_path, expected_snippets in examples.items():
        content = (LIBRARY / "examples" / relative_path).read_text(encoding="utf-8")
        for snippet in expected_snippets:
            assert snippet in content
