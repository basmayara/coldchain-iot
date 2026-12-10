/*
 * Cold chain monitoring node - ESP8266 + DHT11 + LED
 *
 * - Connects to Wi-Fi and to an MQTT broker (settings in secrets.h)
 * - Reads temperature/humidity from a DHT11 every PUBLISH_INTERVAL_MS
 * - Publishes JSON readings (non-retained) to MQTT_SENSOR_TOPIC:
 *     {"uid":"...","temperature":4.8,"humidity":55.0,"seq":12,"boot":"a1b2c3d4","ts":1765370000,"led":"off","rssi":-61}
 * - Subscribes to MQTT_CONTROL_TOPIC and drives the LED:
 *     {"led":"on"} | {"led":"off"} | {"led":"toggle"}  (plain "on"/"off"/"toggle" also accepted)
 *
 * Libraries (Arduino Library Manager):
 *   - ESP8266 core for Arduino (board package)
 *   - PubSubClient (Nick O'Leary)
 *   - DHT sensor library + Adafruit Unified Sensor (Adafruit)
 *   - ArduinoJson v7
 */
#include <ESP8266WiFi.h>
#include <PubSubClient.h>
#include <DHT.h>
#include <ArduinoJson.h>
#include <time.h>

#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Copy secrets.example.h to secrets.h and fill in your Wi-Fi/MQTT settings."
#endif

// ---- Hardware ----
#define DHT_PIN        D4        // GPIO2 - DHT11 data pin (10k pull-up)
#define DHT_TYPE       DHT11
#define LED_PIN        D5        // GPIO14 - external LED through a 220 ohm resistor
#define LED_ACTIVE_LOW false     // set true if you use the on-board LED (LED_BUILTIN)

// ---- Timing ----
const unsigned long PUBLISH_INTERVAL_MS = 10000;   // one reading every 10 s
const unsigned long WIFI_RETRY_MS       = 5000;
const unsigned long MQTT_RETRY_MS       = 5000;

DHT dht(DHT_PIN, DHT_TYPE);
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

char bootId[9];
uint32_t sequence = 0;
bool ledOn = false;
unsigned long lastPublish = 0;
unsigned long lastMqttAttempt = 0;
unsigned long lastWifiAttempt = 0;

void applyLed(bool on) {
  ledOn = on;
  digitalWrite(LED_PIN, (on ^ LED_ACTIVE_LOW) ? HIGH : LOW);
  Serial.printf("[led] %s\n", on ? "ON" : "OFF");
}

void handleCommand(const String &command) {
  if (command == "on") applyLed(true);
  else if (command == "off") applyLed(false);
  else if (command == "toggle") applyLed(!ledOn);
  else Serial.printf("[led] unknown command '%s'\n", command.c_str());
}

void onMqttMessage(char *topic, byte *payload, unsigned int length) {
  String body;
  body.reserve(length);
  for (unsigned int i = 0; i < length; i++) body += (char)payload[i];
  Serial.printf("[mqtt] %s <- %s\n", topic, body.c_str());

  JsonDocument doc;
  if (deserializeJson(doc, body) == DeserializationError::Ok && doc["led"].is<const char *>()) {
    // Ignore commands addressed to another device (defensive: topics are per-device).
    if (doc["uid"].is<const char *>() && strcmp(doc["uid"].as<const char *>(), DEVICE_UID) != 0) return;
    String cmd = doc["led"].as<String>();
    cmd.toLowerCase();
    handleCommand(cmd);
  } else {
    body.trim();
    body.toLowerCase();
    handleCommand(body);
  }
}

void ensureWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  unsigned long now = millis();
  if (lastWifiAttempt != 0 && now - lastWifiAttempt < WIFI_RETRY_MS) return;
  lastWifiAttempt = now;
  Serial.printf("[wifi] connecting to %s...\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void ensureMqtt() {
  if (WiFi.status() != WL_CONNECTED || mqtt.connected()) return;
  unsigned long now = millis();
  if (lastMqttAttempt != 0 && now - lastMqttAttempt < MQTT_RETRY_MS) return;
  lastMqttAttempt = now;

  String clientId = String("coldchain-") + DEVICE_UID + "-" + bootId;
  bool ok = strlen(MQTT_USER) > 0
              ? mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASS)
              : mqtt.connect(clientId.c_str());
  if (ok) {
    Serial.println("[mqtt] connected");
    mqtt.subscribe(MQTT_CONTROL_TOPIC, 1);
  } else {
    Serial.printf("[mqtt] connect failed, state=%d\n", mqtt.state());
  }
}

void publishReading() {
  float humidity = dht.readHumidity();
  float temperature = dht.readTemperature();
  if (isnan(humidity) || isnan(temperature)) {
    Serial.println("[dht] read failed, skipping");
    return;
  }

  time_t now = time(nullptr);
  JsonDocument doc;
  doc["uid"] = DEVICE_UID;
  doc["temperature"] = round(temperature * 10) / 10.0;
  doc["humidity"] = round(humidity * 10) / 10.0;
  doc["seq"] = ++sequence;
  doc["boot"] = bootId;
  doc["ts"] = now > 1700000000 ? (long)now : 0;  // 0 until NTP is synced
  doc["led"] = ledOn ? "on" : "off";
  doc["rssi"] = WiFi.RSSI();

  char buffer[256];
  size_t n = serializeJson(doc, buffer, sizeof(buffer));
  // retain=false: the backend rejects retained readings on purpose.
  bool ok = mqtt.publish(MQTT_SENSOR_TOPIC, (const uint8_t *)buffer, n, false);
  Serial.printf("[mqtt] %s -> %s (%s)\n", MQTT_SENSOR_TOPIC, buffer, ok ? "ok" : "FAILED");
}

void setup() {
  Serial.begin(115200);
  delay(100);
  pinMode(LED_PIN, OUTPUT);
  applyLed(false);
  dht.begin();

  snprintf(bootId, sizeof(bootId), "%08x", (unsigned)(ESP.getChipId() ^ RANDOM_REG32));
  Serial.printf("\n[boot] device %s, boot id %s\n", DEVICE_UID, bootId);

  configTime(0, 0, "pool.ntp.org", "time.nist.gov");  // UTC timestamps
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);
  mqtt.setBufferSize(512);
  ensureWifi();
}

void loop() {
  ensureWifi();
  ensureMqtt();
  mqtt.loop();

  unsigned long now = millis();
  if (mqtt.connected() && (lastPublish == 0 || now - lastPublish >= PUBLISH_INTERVAL_MS)) {
    lastPublish = now;
    publishReading();
  }
  delay(10);
}
