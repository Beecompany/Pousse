// Logique d'arrosage de la carte (ESPHome, KC868-A16 ou équivalent).
// Exécute seule le programme reçu de Pousse : une sortie à la fois,
// remplissage jusqu'au capteur de niveau, maintien, vidange contrôlée.
// Pas encore testé sur le matériel : à valider pendant l'installation.
#pragma once
#include "esphome.h"
#include <ArduinoJson.h>
#include <deque>
#include <set>
#include <string>
#include <vector>

namespace arrosage {

struct Job {
  std::string ref;
  int channel;
  uint32_t hold_s;
  std::string command_id;
};

struct Planned {
  int64_t at;  // epoch UTC
  int channel;
  uint32_t hold_s;
  std::string iso;
};

enum class Phase { IDLE, FILLING, HOLDING, DRAINING, LOCKED };

class Controller {
 public:
  // Fonctions fournies par le YAML : relais, capteurs, heure.
  std::function<void(int, bool)> set_valve;   // sortie 1..16
  std::function<void(bool)> set_main;          // vanne générale
  std::function<bool(int)> level_full;         // capteur de niveau du bac
  std::function<bool()> leak;                  // sonde de fuite au sol
  std::function<float()> liters_total;         // compteur du débitmètre
  std::function<int64_t()> now;                // epoch UTC (0 si heure inconnue)

  std::string version;

  /** Programme reçu de GET /api/irrigation/program. */
  void load_program(const std::string &body) {
    DynamicJsonDocument doc(24576);
    if (deserializeJson(doc, body)) {
      ESP_LOGW("arrosage", "programme illisible");
      return;
    }
    if (doc["unchanged"] | false) return;
    version = doc["version"].as<std::string>();
    max_fill_s_ = doc["settings"]["maxFillSeconds"] | 180;
    drain_s_ = (doc["settings"]["drainMinutes"] | 40) * 60;
    planned_.clear();
    for (JsonObject c : doc["channels"].as<JsonArray>()) {
      int ch = c["channel"];
      for (JsonObject w : c["waterings"].as<JsonArray>()) {
        std::string iso = w["at"].as<std::string>();
        planned_.push_back({parse_iso(iso), ch, (uint32_t) (w["holdSeconds"] | 300), iso});
      }
    }
    for (JsonObject m : doc["commands"].as<JsonArray>()) {
      std::string id = m["id"].as<std::string>();
      std::string ref = "cmd-" + id;
      if (done_.count(ref) || queued(ref)) continue;
      queue_.push_back({ref, m["channel"], (uint32_t) (m["holdSeconds"] | 300), id});
    }
    ESP_LOGI("arrosage", "programme %s : %d arrosages", version.c_str(), (int) planned_.size());
  }

  /** À appeler chaque seconde. */
  void tick() {
    int64_t t = now();
    if (leak() && phase_ != Phase::LOCKED) return lock_for_leak(t);
    if (t > 0) enqueue_due(t);
    switch (phase_) {
      case Phase::IDLE:
        if (!queue_.empty()) start(queue_.front(), t);
        break;
      case Phase::FILLING:
        if (level_full(job_.channel)) {
          full_at_ = t;
          phase_ = Phase::HOLDING;
          phase_since_ = t;
        } else if (t - phase_since_ >= max_fill_s_) {
          close_all();
          finish("no_water", t);
        }
        break;
      case Phase::HOLDING:
        if (t - phase_since_ >= (int64_t) job_.hold_s) {
          close_all();
          ended_at_ = t;
          liters_ = liters_total() - liters_start_;
          phase_ = Phase::DRAINING;
          phase_since_ = t;
        }
        break;
      case Phase::DRAINING:
        if (!level_full(job_.channel)) finish("ok", t, true);
        else if (t - phase_since_ >= drain_s_) finish("no_drain", t);
        break;
      case Phase::LOCKED:
        break;
    }
  }

  /** Réarmement après une fuite (bouton sur la carte ou dans Home Assistant). */
  void reset_leak() {
    if (phase_ == Phase::LOCKED && !leak()) phase_ = Phase::IDLE;
  }

  /** Événements à envoyer (POST /api/irrigation/events), vide s'il n'y en a pas. */
  std::string events_json() {
    if (outbox_.empty()) return "";
    std::string s = "{\"events\":[";
    for (size_t i = 0; i < outbox_.size() && i < 50; i++) s += (i ? "," : "") + outbox_[i];
    return s + "]}";
  }
  void events_sent() {
    size_t n = std::min<size_t>(outbox_.size(), 50);
    outbox_.erase(outbox_.begin(), outbox_.begin() + n);
  }
  bool has_events() const { return !outbox_.empty(); }
  bool busy() const { return phase_ != Phase::IDLE; }

 private:
  std::vector<Planned> planned_;
  std::deque<Job> queue_;
  std::set<std::string> done_;
  std::vector<std::string> outbox_;
  Phase phase_ = Phase::IDLE;
  Job job_;
  int64_t phase_since_ = 0, started_at_ = 0, full_at_ = 0, ended_at_ = 0;
  float liters_start_ = 0, liters_ = 0;
  int64_t max_fill_s_ = 180, drain_s_ = 2400;

  bool queued(const std::string &ref) const {
    for (auto &j : queue_)
      if (j.ref == ref) return true;
    return job_.ref == ref && phase_ != Phase::IDLE;
  }

  // Arrosages dont l'heure est passée depuis moins de 30 min (au-delà : manqué, on n'arrose pas en retard).
  void enqueue_due(int64_t t) {
    for (auto &p : planned_) {
      if (p.at > t || t - p.at > 1800) continue;
      std::string ref = p.iso + "-" + std::to_string(p.channel);
      if (done_.count(ref) || queued(ref)) continue;
      queue_.push_back({ref, p.channel, p.hold_s, ""});
    }
    if (done_.size() > 500) done_.clear();
  }

  void start(const Job &j, int64_t t) {
    job_ = j;
    queue_.pop_front();
    started_at_ = phase_since_ = t;
    full_at_ = ended_at_ = 0;
    liters_ = 0;
    liters_start_ = liters_total();
    set_main(true);
    set_valve(j.channel, true);
    phase_ = Phase::FILLING;
    ESP_LOGI("arrosage", "sortie %d : remplissage", j.channel);
  }

  void close_all() {
    for (int c = 1; c <= 16; c++) set_valve(c, false);
    set_main(false);
  }

  void finish(const char *result, int64_t t, bool drained = false) {
    if (std::string(result) == "no_water") {
      ended_at_ = t;
      liters_ = liters_total() - liters_start_;
    }
    push_event(job_.ref, job_.channel, result, drained ? t : 0, job_.command_id);
    done_.insert(job_.ref);
    phase_ = Phase::IDLE;
    ESP_LOGI("arrosage", "sortie %d : %s", job_.channel, result);
  }

  void lock_for_leak(int64_t t) {
    close_all();
    // L'arrosage en cours est abandonné ; une commande manuelle est close avec la fuite.
    std::string cmd = phase_ != Phase::IDLE ? job_.command_id : "";
    if (phase_ != Phase::IDLE) done_.insert(job_.ref);
    started_at_ = t;
    full_at_ = 0;
    ended_at_ = t;
    liters_ = 0;
    push_event("leak-" + std::to_string(t), 0, "leak", 0, cmd);
    queue_.clear();
    phase_ = Phase::LOCKED;
    ESP_LOGW("arrosage", "fuite : eau coupée jusqu'au réarmement");
  }

  void push_event(const std::string &ref, int channel, const char *result, int64_t drained_at, const std::string &cmd) {
    std::string s = "{\"ref\":\"" + ref + "\",\"channel\":" + std::to_string(channel) + ",\"result\":\"" + result + "\"";
    s += ",\"startedAt\":\"" + iso(started_at_) + "\"";
    if (full_at_) s += ",\"fullAt\":\"" + iso(full_at_) + "\"";
    if (ended_at_) s += ",\"endedAt\":\"" + iso(ended_at_) + "\"";
    if (drained_at) s += ",\"drainedAt\":\"" + iso(drained_at) + "\"";
    if (liters_ > 0) s += ",\"liters\":" + std::to_string(((int) (liters_ * 10)) / 10.0f);
    if (!cmd.empty()) s += ",\"commandId\":\"" + cmd + "\"";
    outbox_.push_back(s + "}");
    if (outbox_.size() > 200) outbox_.erase(outbox_.begin());
  }

  static std::string iso(int64_t t) {
    time_t tt = (time_t) t;
    struct tm g;
    gmtime_r(&tt, &g);
    char b[25];
    strftime(b, sizeof b, "%Y-%m-%dT%H:%M:%SZ", &g);
    return b;
  }

  // « 2027-03-10T07:00:00.000Z » → epoch UTC.
  static int64_t parse_iso(const std::string &s) {
    struct tm g = {};
    g.tm_year = atoi(s.substr(0, 4).c_str()) - 1900;
    g.tm_mon = atoi(s.substr(5, 2).c_str()) - 1;
    g.tm_mday = atoi(s.substr(8, 2).c_str());
    g.tm_hour = atoi(s.substr(11, 2).c_str());
    g.tm_min = atoi(s.substr(14, 2).c_str());
    g.tm_sec = atoi(s.substr(17, 2).c_str());
    // timegm n'existe pas partout : calcul direct des jours depuis 1970.
    int y = g.tm_year + 1900, m = g.tm_mon + 1;
    if (m <= 2) { y--; m += 12; }
    int64_t days = 365LL * y + y / 4 - y / 100 + y / 400 + (153 * (m - 3) + 2) / 5 + g.tm_mday - 719469;
    return days * 86400 + g.tm_hour * 3600 + g.tm_min * 60 + g.tm_sec;
  }
};

}  // namespace arrosage

inline arrosage::Controller arrosage_ctl;
