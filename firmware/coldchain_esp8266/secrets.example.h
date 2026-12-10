// Copy this file to `secrets.h` (ignored by Git) and fill in your values.
#pragma once

// --- Wi-Fi ---
#define WIFI_SSID      "your-wifi-ssid"
#define WIFI_PASSWORD  "your-wifi-password"

// --- MQTT broker (Mosquitto) ---
#define MQTT_HOST      "192.168.1.10"   // IP or hostname of the machine running Mosquitto
#define MQTT_PORT      1883
#define MQTT_USER      ""               // leave empty if the broker allows anonymous clients
#define MQTT_PASS      ""

// --- Device identity (must match the Device registered in the backend) ---
#define DEVICE_UID     "esp8266-coldroom-01"

// Topic the device publishes readings to. Must equal Device.mqtt_topic.
#define MQTT_SENSOR_TOPIC   "coldchain/sensors/" DEVICE_UID
// Topic the backend publishes LED commands to (MQTT_CONTROL_TOPIC_TEMPLATE).
#define MQTT_CONTROL_TOPIC  "coldchain/control/" DEVICE_UID "/led"
