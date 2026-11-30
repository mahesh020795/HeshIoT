#pragma once

#include <Arduino.h>
#include <Client.h>
#include <PubSubClient.h>

#if defined(ESP8266)
  #include <ESP8266WiFi.h>
  #define SPARKIOT_HAS_MANAGED_WIFI 1
#elif defined(ESP32)
  #include <WiFi.h>
  #define SPARKIOT_HAS_MANAGED_WIFI 1
#else
  #define SPARKIOT_HAS_MANAGED_WIFI 0
  #warning "SparkIoT WiFi helper supports ESP32/ESP8266. Other boards should use SparkIoT.begin(Client& networkClient, ...)."
#endif

typedef void (*SparkIoTCommandCallback)(const char* channel, bool value, const char* payload);
typedef uint64_t (*SparkIoTCommandClock)();
typedef bool (*SparkIoTCommandReservation)(const char* id, uint64_t expiresAt, uint64_t now);

class SparkIoTClient {
public:
  SparkIoTClient();

  bool begin(
    const char* wifiSsid,
    const char* wifiPassword,
    const char* mqttHost,
    uint16_t mqttPort,
    const char* tenantId,
    const char* deviceId,
    const char* token
  );

  bool begin(Client& networkClient, const char* mqttHost, uint16_t mqttPort, const char* tenantId, const char* deviceId, const char* token);

  // The caller must configure the transport to verify TLS. Keep broker login
  // separate from the application token carried by telemetry and replies.
  bool begin(Client& networkClient, const char* mqttHost, uint16_t mqttPort,
             const char* tenantId, const char* deviceId, const char* mqttUsername,
             const char* mqttPassword, const char* applicationToken);

  // Before begin(): opt in to command_v2 only. Supply a synchronized UTC
  // clock and a reservation that persists the ID before returning true.
  bool enableReliableCommands(SparkIoTCommandClock clock, SparkIoTCommandReservation reserve);

  void run();
  bool connected();

  bool virtualWrite(const char* channel, float value, const char* unit = "");
  bool virtualWrite(const char* channel, int value, const char* unit = "");
  bool virtualWrite(const char* channel, bool value, const char* unit = "");
  bool virtualWrite(const char* channel, const char* value, const char* unit = "");
  bool writeSignal(const char* signalId, float value, const char* unit = "") { return virtualWrite(signalId, value, unit); }
  bool writeSignal(const char* signalId, double value, const char* unit = "") { return virtualWrite(signalId, static_cast<float>(value), unit); }
  bool writeSignal(const char* signalId, int value, const char* unit = "") { return virtualWrite(signalId, value, unit); }
  bool writeSignal(const char* signalId, bool value, const char* unit = "") { return virtualWrite(signalId, value, unit); }
  bool writeSignal(const char* signalId, const char* value, const char* unit = "") { return virtualWrite(signalId, value, unit); }

  bool setLocation(const char* channel, float lat, float lng, float speed = 0, float accuracy = 0);
  bool setCameraUrl(const char* channel, const char* url);

  void onCommand(const char* channel, SparkIoTCommandCallback callback);
  bool ack(const char* channel, bool value, const char* message = "Command applied");
  bool publishStatus(const char* status = "online");
  const char* lastError();
  int mqttState();

private:
  struct CommandHandler {
    const char* channel;
    SparkIoTCommandCallback callback;
  };

  static const uint8_t MAX_HANDLERS = 16;

  #if SPARKIOT_HAS_MANAGED_WIFI
  WiFiClient _wifiClient;
  #endif
  Client* _networkClient;
  PubSubClient _mqtt;
  CommandHandler _handlers[MAX_HANDLERS];
  uint8_t _handlerCount;
  bool _managedWiFi;

  const char* _wifiSsid;
  const char* _wifiPassword;
  const char* _mqttHost;
  uint16_t _mqttPort;
  const char* _tenantId;
  const char* _deviceId;
  const char* _mqttUsername;
  const char* _mqttPassword;
  const char* _token;
  const char* _lastError;
  int _lastMqttState;
  char _activeCommandId[33] = {};
  const char* _activeReliableSignal = nullptr;
  bool _activeReliableValue = false;
  bool _reliableCommands = false;
  SparkIoTCommandClock _commandClock = nullptr;
  SparkIoTCommandReservation _reserveCommand = nullptr;

  unsigned long _lastReconnectAttempt;

  void connectWiFi();
  bool connectMqtt();
  void setLastError(const char* message);
  bool publishJson(const char* kind, const char* channel, const char* valueJson, const char* unit = "");
  void buildTopic(char* output, size_t outputSize, const char* kind, const char* channel);
  void handleMessage(char* topic, byte* payload, unsigned int length);
  void handleReliableMessage(const char* topic, const char* payload, unsigned int length);
  const char* extractChannel(char* topic);
  bool parseBoolPayload(const char* payload);
  void escapeJson(const char* input, char* output, size_t outputSize);

  static SparkIoTClient* _activeClient;
  static void mqttCallback(char* topic, byte* payload, unsigned int length);
};

extern SparkIoTClient SparkIoT;
