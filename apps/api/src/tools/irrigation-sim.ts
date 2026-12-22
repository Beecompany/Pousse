/**
 * Simulateur de carte d'arrosage : se comporte comme l'ESP32 (ESPHome) en
 * attendant le matériel. Lit le programme, exécute les arrosages dus l'un
 * après l'autre (remplissage, maintien, vidange) et envoie les événements.
 *
 *   POUSSE_URL=https://dev.micropousses.ch IRRIGATION_TOKEN=… pnpm --filter @pousse/api irrigation:sim
 *
 * Options (variables d'environnement) :
 *   SIM_SPEED=60        accélère le temps simulé (60 = une minute par seconde)
 *   SIM_FAIL=2:no_water  force un résultat sur une sortie (no_water, no_drain, leak)
 *   SIM_ONCE=1          un seul passage : exécute ce qui est dû puis s'arrête
 */

export {};

interface Watering {
  at: string;
  holdSeconds: number;
}
interface Program {
  version: string;
  now: string;
  unchanged?: boolean;
  settings: { maxFillSeconds: number; drainMinutes: number };
  channels: Array<{ channel: number; level: string; waterings: Watering[] }>;
  commands: Array<{ id: string; channel: number; holdSeconds: number }>;
}
type Result = 'ok' | 'no_water' | 'no_drain' | 'leak' | 'aborted';
interface Job {
  ref: string;
  channel: number;
  holdSeconds: number;
  commandId?: string;
}

const base = (process.env.POUSSE_URL ?? 'http://localhost:3001').replace(/\/$/, '');
const token = process.env.IRRIGATION_TOKEN;
if (!token) throw new Error('IRRIGATION_TOKEN manquant (jeton affiché à la création de la carte, page Arrosage).');
const speed = Number(process.env.SIM_SPEED ?? 60);
const once = process.env.SIM_ONCE === '1';
const fail = new Map(
  (process.env.SIM_FAIL ?? '')
    .split(',')
    .filter(Boolean)
    .map((x) => x.split(':') as [string, Result])
    .map(([c, r]) => [Number(c), r]),
);

const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const sleep = (simSeconds: number) => new Promise((r) => setTimeout(r, (simSeconds * 1000) / speed));
const log = (...a: unknown[]) => console.log(new Date().toLocaleTimeString('fr-CH'), ...a);

let program: Program | null = null;
const done = new Set<string>();
const outbox: object[] = [];

async function fetchProgram() {
  const url = `${base}/api/irrigation/program${program ? `?version=${program.version}` : ''}`;
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`programme : HTTP ${r.status}`);
  const p = (await r.json()) as Program;
  if (!p.unchanged) {
    program = p;
    const n = p.channels.reduce((s, c) => s + c.waterings.length, 0);
    log(`programme ${p.version} : ${p.channels.length} niveau(x), ${n} arrosage(s) sur 48 h, ${p.commands.length} manuel(s)`);
  }
}

/** Envoie les événements en attente ; gardés en file si le serveur ne répond pas. */
async function flush() {
  if (!outbox.length) return;
  const events = outbox.splice(0, 200);
  try {
    const r = await fetch(`${base}/api/irrigation/events`, { method: 'POST', headers, body: JSON.stringify({ events }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) {
    outbox.unshift(...events);
    log('envoi différé :', (e as Error).message);
  }
}

async function run(job: Job) {
  const s = program!.settings;
  const level = program!.channels.find((c) => c.channel === job.channel)?.level ?? `sortie ${job.channel}`;
  const forced = fail.get(job.channel);
  const startedAt = new Date().toISOString();
  log(`▶ ${level} : vanne ouverte`);
  if (forced === 'leak') {
    outbox.push({ ref: job.ref, channel: job.channel, startedAt, endedAt: new Date().toISOString(), result: 'leak', commandId: job.commandId });
    log(`✗ ${level} : fuite, vanne générale fermée`);
    return;
  }
  const fill = forced === 'no_water' ? s.maxFillSeconds : 30 + Math.round(Math.random() * 40);
  await sleep(fill);
  if (forced === 'no_water') {
    outbox.push({ ref: job.ref, channel: job.channel, startedAt, endedAt: new Date().toISOString(), result: 'no_water', commandId: job.commandId });
    log(`✗ ${level} : pas d'eau après ${s.maxFillSeconds} s`);
    return;
  }
  const fullAt = new Date().toISOString();
  await sleep(job.holdSeconds);
  const endedAt = new Date().toISOString();
  const liters = Math.round((5 + Math.random() * 3 + (job.holdSeconds / 60) * 0.4) * 10) / 10;
  log(`■ ${level} : vanne fermée après ${job.holdSeconds} s au trop-plein, ${liters} L`);
  if (forced === 'no_drain') {
    await sleep(s.drainMinutes * 60);
    outbox.push({ ref: job.ref, channel: job.channel, startedAt, fullAt, endedAt, liters, result: 'no_drain', commandId: job.commandId });
    log(`✗ ${level} : toujours plein après ${s.drainMinutes} min`);
    return;
  }
  await sleep(15 * 60);
  outbox.push({ ref: job.ref, channel: job.channel, startedAt, fullAt, endedAt, drainedAt: new Date().toISOString(), liters, result: 'ok', commandId: job.commandId });
  log(`✓ ${level} : vidé`);
}

/** Arrosages dus (heure passée de moins de 30 min) et commandes manuelles, une sortie à la fois. */
function dueJobs(): Job[] {
  if (!program) return [];
  const now = Date.now();
  const jobs: Job[] = program.commands.map((c) => ({ ref: `cmd-${c.id}`, channel: c.channel, holdSeconds: c.holdSeconds, commandId: c.id }));
  for (const c of program.channels) {
    for (const w of c.waterings) {
      const t = Date.parse(w.at);
      if (t <= now && now - t < 30 * 60_000) jobs.push({ ref: `${w.at}-${c.channel}`, channel: c.channel, holdSeconds: w.holdSeconds });
    }
  }
  return jobs.filter((j) => !done.has(j.ref));
}

log(`simulateur de carte d'arrosage → ${base} (temps ×${speed})`);
for (;;) {
  try {
    await fetchProgram();
    for (const job of dueJobs()) {
      done.add(job.ref);
      await run(job);
      await flush();
    }
    await flush();
  } catch (e) {
    log('erreur :', (e as Error).message);
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, 60_000 / Math.max(1, Math.min(speed, 60))));
}
