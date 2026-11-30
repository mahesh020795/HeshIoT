#include <cassert>
#include <cstring>
#include "ReliableCommand.h"

int main() {
  using namespace SparkIoTReliable;
  constexpr uint64_t now = 1893456000;
  const char* valid =
      R"({"value":false,"command_id":"0123456789abcdef0123456789abcdef","expires_at":1893456030})";
  Command first{};
  assert(parse(valid, std::strlen(valid), now, first));
  assert(!first.value);
  assert(first.expiresAt == now + 30);
  assert(!parse(valid, std::strlen(valid), now + 30, first));
  assert(!parse(valid, std::strlen(valid), 0, first));
  assert(!parse(valid, std::strlen(valid) - 1, now, first));
  const char* malformed[] = {
      R"({"value":false,"value":true,"command_id":"0123456789abcdef0123456789abcdef","expires_at":1893456030})",
      R"({"value":1,"command_id":"0123456789abcdef0123456789abcdef","expires_at":1893456030})",
      R"({"value":false,"command_id":"0123456789abcdef0123456789ABCDEf","expires_at":1893456030})",
      R"({"value":false,"command_id":"0123456789abcdef0123456789abcdef","expires_at":1893456301})",
      R"({"value":false,"command_id":"0123456789abcdef0123456789abcdef","expires_at":18446744073709551616})",
      R"({"value":false,"command_id":"0123456789abcdef0123456789abcdef","expires_at":1893456030.0})",
      R"({"value":false,"command_id":"0123456789abcdef0123456789abcdef","expires_at":1893456030}false)",
      R"({"value":false,"command_id":"0123456789abcdef0123456789abcdef","expires_at":1893456030,"actuate":true})",
  };
  for (auto payload : malformed) assert(!parse(payload, std::strlen(payload), now, first));
  assert(parse(valid, std::strlen(valid), now, first));

  Journal journal{};
  assert(journal.reserve(first, now));
  Journal afterRestart{};
  std::memcpy(&afterRestart, &journal, sizeof(journal));  // Rehydrate persistent bytes.
  assert(!afterRestart.reserve(first, now));
  assert(!afterRestart.reserve(first, now - 1));  // Clock rollback fails closed.
  Command next = first;
  constexpr char hex[] = "0123456789abcdef";
  for (unsigned i = 0; i < Journal::Capacity - 1; ++i) {
    std::memset(next.id, '0', 32);
    next.id[0] = hex[i / 16];
    next.id[1] = hex[i % 16];
    assert(afterRestart.reserve(next, now));
  }
  next.id[0] = 'f';
  assert(!afterRestart.reserve(next, now));  // Don't evict a live command ID.
  next.expiresAt = now + 50;
  assert(afterRestart.reserve(next, now + 30));
  assert(!afterRestart.reserve(first, now));  // Expired IDs cannot revive after clock rollback.
}
