import { alertSms, isSilent, nextSensorStatus, type SensorKind } from '@pousse/shared';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { sensorAlerts, sensorReadings, sensors } from '../db/schema';
import { farmOf } from './farm';
import { normalizePhone, type SmsSender } from './sms';

type Sensor = typeof sensors.$inferSelect;

/** Horodatage PostgreSQL (« 2027-01-05 10:05:00+00 ») en ISO 8601. */
export const toIso = (s: string | null) => (s === null ? null : new Date(s.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).toISOString());

async function notify(tx: Tx, sms: SmsSender, sensor: Sensor, text: string): Promise<number> {
  let sent = 0;
  for (const raw of sensor.alertPhones) {
    const to = normalizePhone(raw);
    if (to && (await sms.send(to, text))) sent++;
  }
  return sent;
}

/** Enregistre une mesure, fait évoluer l'état et envoie les SMS d'alerte. */
export async function recordReading(tx: Tx, sms: SmsSender, sensor: Sensor, value: number, at: string) {
  await tx.insert(sensorReadings).values({ sensorId: sensor.id, value, at });
  // Une mesure en retard (envoi groupé après coupure) ne change pas l'état courant.
  const lastAt = toIso(sensor.lastAt);
  if (lastAt && Date.parse(at) < Date.parse(lastAt)) return null;
  const { status, event } = nextSensorStatus({ state: sensor.state, outSince: toIso(sensor.outSince) }, value, at, {
    min: sensor.minValue,
    max: sensor.maxValue,
    delayMinutes: sensor.delayMinutes,
  });
  await tx
    .update(sensors)
    .set({ lastValue: value, lastAt: at, state: status.state, outSince: status.outSince })
    .where(eq(sensors.id, sensor.id));
  if (!event) return null;
  const { party } = await farmOf(tx);
  const text = alertSms(party.name, sensor.name, sensor.kind as SensorKind, event, value);
  const sent = await notify(tx, sms, sensor, text);
  if (event.type === 'alert') {
    await tx.insert(sensorAlerts).values({ sensorId: sensor.id, kind: event.direction, value, startedAt: status.outSince ?? at, smsSent: sent });
  } else {
    await tx.update(sensorAlerts).set({ endedAt: at }).where(and(eq(sensorAlerts.sensorId, sensor.id), isNull(sensorAlerts.endedAt)));
  }
  return event;
}

/** Passe « hors ligne » les capteurs muets depuis 30 min et prévient. */
export async function checkSilentSensors(tx: Tx, sms: SmsSender, now: string) {
  const list = await tx.select().from(sensors).where(eq(sensors.active, true));
  let flagged = 0;
  for (const s of list) {
    if (s.state === 'offline' || !isSilent(toIso(s.lastAt), now)) continue;
    await tx.update(sensors).set({ state: 'offline' }).where(eq(sensors.id, s.id));
    const { party } = await farmOf(tx);
    const sent = await notify(tx, sms, s, alertSms(party.name, s.name, s.kind as SensorKind, { type: 'offline' }));
    await tx.insert(sensorAlerts).values({ sensorId: s.id, kind: 'offline', startedAt: now, smsSent: sent });
    flagged++;
  }
  return flagged;
}

export async function lastReadings(tx: Tx, sensorId: string, limit = 288) {
  return tx
    .select({ value: sensorReadings.value, at: sensorReadings.at })
    .from(sensorReadings)
    .where(eq(sensorReadings.sensorId, sensorId))
    .orderBy(desc(sensorReadings.at))
    .limit(limit);
}
