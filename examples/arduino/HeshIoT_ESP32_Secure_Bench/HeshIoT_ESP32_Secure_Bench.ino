#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <SparkIoT.h>
#include <time.h>

#if __has_include("bench_secrets.h")
#include "bench_secrets.h"
#else
// Permit compile-only verification, but a placeholder build never opens a network connection.
constexpr char kWiFiName[] = "", kWiFiPassword[] = "", kBrokerHost[] = "";
constexpr uint16_t kBrokerPort = 18883;
constexpr char kNtpServer[] = "", kTenantId[] = "", kDeviceId[] = "";
constexpr char kMqttUser[] = "", kMqttPassword[] = "", kApplicationToken[] = "";
constexpr char kBrokerCa[] = "";
#endif

WiFiClientSecure benchTls;
bool settingsReady = false;
bool clockRequested = false;
bool mqttStarted = false;
bool previouslyConnected = false;
unsigned long lastReading = 0;
int reading = 0;

void onBenchCommand(const char* signal, bool value, const char*) {
  // This deliberately changes no pin or physical output.
  const bool queued = SparkIoT.ack(signal, value, "Bench only: no physical output");
  Serial.println(queued ? "S1 acknowledged locally; no physical output" : "S1 acknowledgement not sent");
}

void setup() {
  Serial.begin(115200);
  settingsReady = kWiFiName[0] && kWiFiPassword[0] && kBrokerHost[0] && kBrokerPort && kNtpServer[0] &&
                  kTenantId[0] && kDeviceId[0] && kMqttUser[0] && kMqttPassword[0] && kApplicationToken[0] &&
                  strcmp(kMqttPassword, kApplicationToken) != 0 &&
                  strstr(kBrokerCa, "-----BEGIN CERTIFICATE-----");
  if (!settingsReady) {
    Serial.println("Bench disabled: configure private settings and a public CA certificate.");
    return;
  }
  benchTls.setCACert(kBrokerCa);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(kWiFiName, kWiFiPassword);
  SparkIoT.onCommand("S1", onBenchCommand);
  Serial.println("Waiting for bench Wi-Fi.");
}

void loop() {
  delay(25);
  if (!settingsReady || WiFi.status() != WL_CONNECTED) return;
  if (!clockRequested) {
    configTime(0, 0, kNtpServer);
    clockRequested = true;
    Serial.println("Waiting for a valid clock before MQTT TLS.");
  }
  if (time(nullptr) < 1767225600) return;  // 2026-01-01 UTC or later; TLS checks certificate validity independently.
  if (!mqttStarted) {
    mqttStarted = true;
    SparkIoT.begin(benchTls, kBrokerHost, kBrokerPort, kTenantId, kDeviceId,
                   kMqttUser, kMqttPassword, kApplicationToken);
  }
  SparkIoT.run();
  const bool connected = SparkIoT.connected();
  if (connected && !previouslyConnected) {
    Serial.println("TLS MQTT connected; publishing synthetic S0 data.");
  }
  previouslyConnected = connected;
  if (connected && millis() - lastReading >= 5000) {
    lastReading = millis();
    if (SparkIoT.writeSignal("S0", reading)) {
      Serial.printf("S0 synthetic reading queued: %d\n", reading);
      reading = (reading + 1) % 100;
    }
  }
}
