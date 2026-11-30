#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <Preferences.h>
#include <SparkIoT.h>
#include <ReliableCommand.h>
#include <atomic>
#include <esp_sntp.h>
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

#ifndef HESHIOT_RELIABLE_COMMANDS
#define HESHIOT_RELIABLE_COMMANDS 0
#endif

WiFiClientSecure benchTls;
Preferences commandStorage;
struct BenchCommandLedger {
  uint32_t version;
  SparkIoTReliable::Journal journal;
};
constexpr uint32_t LedgerVersion = 1;
bool settingsReady = false;
bool clockRequested = false;
bool mqttStarted = false;
bool previouslyConnected = false;
unsigned long lastReading = 0;
int reading = 0;
std::atomic<unsigned long> lastClockSync{0};
std::atomic<bool> clockSynchronized{false};

void recordClockSync(struct timeval*) {
  lastClockSync.store(millis(), std::memory_order_relaxed);
  clockSynchronized.store(true, std::memory_order_release);
}

uint64_t benchUtc() {
  if (HESHIOT_RELIABLE_COMMANDS &&
      (!clockSynchronized.load(std::memory_order_acquire) ||
       millis() - lastClockSync.load(std::memory_order_relaxed) > 10UL * 60UL * 1000UL)) return 0;
  const time_t now = time(nullptr);
  return now >= static_cast<time_t>(SparkIoTReliable::EarliestClock) ? static_cast<uint64_t>(now) : 0;
}

bool initializeCommandStorage() {
  if (!commandStorage.begin("heshiot-cmd", false)) return false;
  if (commandStorage.isKey("journal")) {
    BenchCommandLedger stored{};
    return commandStorage.getBytes("journal", &stored, sizeof(stored)) == sizeof(stored) &&
           stored.version == LedgerVersion;
  }
  const BenchCommandLedger initial{LedgerVersion, {}};
  return commandStorage.putBytes("journal", &initial, sizeof(initial)) == sizeof(initial);
}

bool reserveBenchCommand(const char* id, uint64_t expiresAt, uint64_t now) {
  BenchCommandLedger stored{};
  if (commandStorage.getBytes("journal", &stored, sizeof(stored)) != sizeof(stored) ||
      stored.version != LedgerVersion) return false;
  SparkIoTReliable::Command command{};
  memcpy(command.id, id, sizeof(command.id));
  command.expiresAt = expiresAt;
  if (!stored.journal.reserve(command, now)) return false;
  return commandStorage.putBytes("journal", &stored, sizeof(stored)) == sizeof(stored);
}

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
  if (HESHIOT_RELIABLE_COMMANDS &&
      (!initializeCommandStorage() || !SparkIoT.enableReliableCommands(benchUtc, reserveBenchCommand))) {
    settingsReady = false;
    Serial.println("Bench disabled: reliable command storage could not be initialized.");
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
    if (HESHIOT_RELIABLE_COMMANDS) {
      esp_sntp_set_time_sync_notification_cb(recordClockSync);
      esp_sntp_set_sync_interval(5UL * 60UL * 1000UL);
    }
    configTime(0, 0, kNtpServer);
    clockRequested = true;
    Serial.println("Waiting for a valid clock before MQTT TLS.");
  }
  if (!benchUtc()) return;  // TLS also independently verifies certificate validity.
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
