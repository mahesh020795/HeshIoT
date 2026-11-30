# ESP32 secure MQTT bench check

This sketch sends **synthetic** S0 values and acknowledges S1 commands in the serial monitor. It never changes a GPIO. A serial acknowledgement is not evidence of physical execution.

For the Phase 2B bench only, set `HESHIOT_RELIABLE_COMMANDS` to `1` in the private header **after** enrolling the bench identity for `command_v2` / `ack_v2`. Otherwise leave the default `0` for Phase 2A. The enabled sketch subscribes only to v2 commands, accepts a Boolean S1 command before its UTC expiry, and writes its ID to the ESP32's persistent journal before calling the serial-only handler. A duplicate produces no second callback or acknowledgement. The journal does not evict live IDs: if its 32 slots are all occupied, the sketch rejects new commands until a slot expires. If NVS is erased or the board is replaced, retire the old identity and provision a fresh one before testing again.

1. Use an ESP32 development board (not a bare ESP32 module), a USB data cable, and a computer with Arduino CLI or Arduino IDE, the ESP32 board package, and PubSubClient. Connect **USB only**. Do not connect a relay, motor, external power, or other load.
2. Prepare the separate Phase 2A bench broker and provision a disposable device identity and application device token. For a real ESP32, the bench broker must be reachable on a **private bench network**. A listener bound to host loopback cannot be reached by an ESP32. Use the bench broker's DNS hostname as certified by its TLS certificate; ensure that hostname and a reachable time source resolve on the board's network. Do not forward the broker port on a router or disable TLS checks to work around a trust failure.
3. Copy `bench_secrets.h.example` to `bench_secrets.h` next to the sketch. The destination is ignored by Git. Fill in the bench Wi-Fi details, broker DNS hostname and TLS port, reachable NTP server, tenant and device IDs, MQTT username and password, and the **different** application token. The sketch uses the device ID as its MQTT client ID. Paste the **public CA certificate** between the raw-string delimiters in that header. Never copy broker or CA private keys to the ESP32.
4. From the repository root, compile against this checkout's library:

   ```powershell
   $benchBuild = Join-Path $env:LOCALAPPDATA HeshIoT/esp32-bench-build
   arduino-cli compile --fqbn esp32:esp32:esp32 --library arduino/SparkIoT --output-dir $benchBuild examples/arduino/HeshIoT_ESP32_Secure_Bench
   ```

   Use the ESP32 target matching your actual board; `esp32:esp32:esp32` is the conventional ESP32 Dev Module target. Identify the USB port with `arduino-cli board list`, then upload the compiled build to that specific port. For example, for the conventional target and a board on COM5:

   ```powershell
   arduino-cli upload --fqbn esp32:esp32:esp32 --port COM5 --input-dir $benchBuild examples/arduino/HeshIoT_ESP32_Secure_Bench
   arduino-cli monitor --port COM5 --config baudrate=115200
   ```

5. Expect `TLS MQTT connected; publishing synthetic S0 data` followed by an incrementing S0 reading about every five seconds. Separately confirm the receiving software shows those readings for the correct device. Through the trusted bench publisher, send one test boolean command on S1; expect `S1 acknowledged locally; no physical output` and confirm the receiving software records the matching acknowledgement. Nothing should visibly switch.
6. If the clock is not valid, expect the sketch to stay at the clock message and send no MQTT. A wrong CA or hostname must prevent MQTT from connecting. To finish, unplug the board, revoke its disposable MQTT credential and application token, and remove the private header and any retained build artifacts containing credentials from your private workspace when no longer needed.

Do not share a firmware binary built with real settings: compiled firmware contains the device's bench credentials.
