#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace SparkIoTReliable {

constexpr uint64_t MaximumLifetime = 300;
constexpr uint64_t EarliestClock = 1767225600;  // 2026-01-01 UTC

struct Command {
  char id[33];
  uint64_t expiresAt;
  bool value;
};

namespace Detail {
struct Reader {
  const char* cursor;
  const char* end;

  void space() {
    while (cursor != end && (*cursor == ' ' || *cursor == '\t' || *cursor == '\n' || *cursor == '\r')) ++cursor;
  }
  bool consume(char expected) {
    space();
    if (cursor == end || *cursor != expected) return false;
    ++cursor;
    return true;
  }
  bool literal(const char* expected) {
    space();
    const size_t size = std::strlen(expected);
    if (static_cast<size_t>(end - cursor) < size || std::memcmp(cursor, expected, size) != 0) return false;
    cursor += size;
    return true;
  }
  bool id(char* value) {
    if (!consume('"') || end - cursor < 33) return false;
    for (size_t i = 0; i < 32; ++i) {
      const char c = cursor[i];
      if ((c < '0' || c > '9') && (c < 'a' || c > 'f')) return false;
    }
    if (cursor[32] != '"') return false;
    std::memcpy(value, cursor, 32);
    value[32] = '\0';
    cursor += 33;
    return true;
  }
  bool positiveInteger(uint64_t& value) {
    space();
    if (cursor == end || *cursor < '1' || *cursor > '9') return false;
    value = 0;
    while (cursor != end && *cursor >= '0' && *cursor <= '9') {
      const uint64_t digit = *cursor - '0';
      if (value > (UINT64_MAX - digit) / 10) return false;
      value = value * 10 + digit;
      ++cursor;
    }
    return true;
  }
};
}  // namespace Detail

inline bool parse(const char* payload, size_t length, uint64_t now, Command& result) {
  if (!payload || length > 192 || now < EarliestClock) return false;
  Detail::Reader reader{payload, payload + length};
  Command parsed{};
  unsigned seen = 0;
  if (!reader.consume('{')) return false;
  for (unsigned field = 0; field < 3; ++field) {
    unsigned bit = 0;
    if (reader.literal("\"value\"")) {
      bit = 1;
      if (!reader.consume(':')) return false;
      if (reader.literal("true")) parsed.value = true;
      else if (!reader.literal("false")) return false;
    } else if (reader.literal("\"command_id\"")) {
      bit = 2;
      if (!reader.consume(':') || !reader.id(parsed.id)) return false;
    } else if (reader.literal("\"expires_at\"")) {
      bit = 4;
      if (!reader.consume(':') || !reader.positiveInteger(parsed.expiresAt)) return false;
    } else {
      return false;
    }
    if (seen & bit) return false;
    seen |= bit;
    if (!reader.consume(field == 2 ? '}' : ',')) return false;
  }
  reader.space();
  if (reader.cursor != reader.end || parsed.expiresAt <= now || parsed.expiresAt - now > MaximumLifetime) return false;
  result = parsed;
  return true;
}

// Persist the complete, versioned journal before executing a newly reserved ID.
// No unexpired entry can be evicted; a clock rollback cannot revive an expired ID.
struct Journal {
  static constexpr size_t Capacity = 32;
  uint64_t clockWatermark;
  struct Entry {
    char id[32];
    uint64_t expiresAt;
  } entries[Capacity];

  bool reserve(const Command& command, uint64_t now) {
    if (now < EarliestClock || now < clockWatermark || command.expiresAt <= now ||
        command.expiresAt - now > MaximumLifetime) return false;
    Entry* freeEntry = nullptr;
    for (auto& entry : entries) {
      if (entry.expiresAt > now) {
        if (std::memcmp(entry.id, command.id, sizeof(entry.id)) == 0) return false;
      } else if (!freeEntry) {
        freeEntry = &entry;
      }
    }
    if (!freeEntry) return false;
    std::memcpy(freeEntry->id, command.id, sizeof(freeEntry->id));
    freeEntry->expiresAt = command.expiresAt;
    clockWatermark = now;
    return true;
  }
};

}  // namespace SparkIoTReliable
