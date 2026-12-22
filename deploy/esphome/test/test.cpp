#include "arrosage.h"
#include <cassert>
#include <iostream>
int main() {
  int64_t T = 1804662000; // 2027-03-10T07:00:00Z
  bool valves[17] = {}; bool main_v = false; bool full[17] = {}; bool leak = false; float liters = 0;
  auto &c = arrosage_ctl;
  c.set_valve = [&](int ch, bool on) { valves[ch] = on; };
  c.set_main = [&](bool on) { main_v = on; };
  c.level_full = [&](int ch) { return full[ch]; };
  c.leak = [&]() { return leak; };
  c.liters_total = [&]() { return liters; };
  int64_t now = T - 10;
  c.now = [&]() { return now; };
  c.load_program(R"({"version":"v1","settings":{"maxFillSeconds":60,"drainMinutes":10},
    "channels":[{"channel":1,"level":"n1","waterings":[{"at":"2027-03-10T07:00:00.000Z","holdSeconds":5}]},
                {"channel":2,"level":"n2","waterings":[{"at":"2027-03-10T07:00:00.000Z","holdSeconds":5}]}],
    "commands":[]})");
  for (int i = 0; i < 12; i++) { c.tick(); now++; }
  assert(valves[1] && main_v && !valves[2]);       // une sortie à la fois
  liters = 6.4f; full[1] = true;
  for (int i = 0; i < 7; i++) { c.tick(); now++; }
  assert(!valves[1] && !main_v);                   // maintien fini, vanne fermée
  full[1] = false; c.tick(); now++;                // vidé
  c.tick(); now++;                                  // sortie 2 démarre
  assert(valves[2]);
  for (int i = 0; i < 61; i++) { c.tick(); now++; } // jamais plein : pas d'eau
  assert(!valves[2]);
  std::string ev = c.events_json();
  std::cout << ev << "\n";
  assert(ev.find("\"channel\":1,\"result\":\"ok\"") != std::string::npos);
  assert(ev.find("\"startedAt\":\"2027-03-10T07:00:00Z\"") != std::string::npos);
  assert(ev.find("\"result\":\"no_water\"") != std::string::npos);
  assert(ev.find("\"liters\":6.4") != std::string::npos);
  c.events_sent(); assert(!c.has_events());
  // Pas de doublon au rechargement du même programme.
  for (int i = 0; i < 5; i++) { c.tick(); now++; } assert(!c.busy());
  // Commande manuelle puis fuite.
  c.load_program(R"({"version":"v2","settings":{"maxFillSeconds":60,"drainMinutes":10},"channels":[],"commands":[{"id":"abc","channel":3,"holdSeconds":5}]})");
  c.tick(); now++; assert(valves[3]);
  leak = true; c.tick(); now++;
  assert(!valves[3] && !main_v);
  ev = c.events_json(); std::cout << ev << "\n";
  assert(ev.find("\"result\":\"leak\"") != std::string::npos && ev.find("\"commandId\":\"abc\"") != std::string::npos);
  c.load_program(R"({"version":"v3","settings":{},"channels":[],"commands":[{"id":"abc","channel":3,"holdSeconds":5}]})");
  leak = false; c.tick(); now++; assert(!valves[3]); // verrouillé jusqu'au réarmement
  c.reset_leak(); c.tick(); assert(!valves[3]);      // commande déjà traitée : pas relancée
  std::cout << "OK\n";
}
