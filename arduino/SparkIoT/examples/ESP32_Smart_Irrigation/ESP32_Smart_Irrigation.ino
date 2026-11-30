#include <SparkIoT.h>

const char* WIFI_SSID = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char* BROKER_HOST = "mqtt.rectronx.com";
const int BROKER_PORT = 1883;

const char* SPARK_TENANT_ID = "demo-tenant";
const char* SPARK_DEVICE_ID = "device-irrigation";
const char* SPARK_DEVICE_TOKEN = "spk_dev_irrigation_demo_9f3a";

unsigned long lastTelemetryMs = 0;
bool pumpState = false;

void onPumpCommand(const char* channel, bool value, const char* payload) {
  pumpState = value;
#ifdef LED_BUILTIN
  digitalWrite(LED_BUILTIN, pumpState ? LOW : HIGH);
#endif
  SparkIoT.writeSignal("S3", pumpState);
  SparkIoT.ack("S3", pumpState, "Pump command applied");
}

void setup() {
  Serial.begin(115200);
#ifdef LED_BUILTIN
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);
#endif

  SparkIoT.begin(WIFI_SSID, WIFI_PASSWORD, BROKER_HOST, BROKER_PORT, SPARK_TENANT_ID, SPARK_DEVICE_ID, SPARK_DEVICE_TOKEN);
  SparkIoT.onCommand("S3", onPumpCommand);
}

void loop() {
  SparkIoT.run();

  if (millis() - lastTelemetryMs > 5000) {
    lastTelemetryMs = millis();
    SparkIoT.writeSignal("S0", 29.4, "C");
    SparkIoT.writeSignal("S1", 63, "%");
    SparkIoT.writeSignal("S2", 71, "%");
    SparkIoT.setLocation("S5", 3.139, 101.6869, 14, 8);
    SparkIoT.setCameraUrl("S6", "http://device.local/snapshot.jpg");
    SparkIoT.writeSignal("S7", "Boot OK");
  }
}
