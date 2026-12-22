import {
  type IrrigationEventsInput,
  irrigationSms,
  levelName,
  levelWaterings,
  PLACED_STATUSES,
  programDays,
  programVersion,
  type Watering,
} from '@pousse/shared';
import { and, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { irrigationCommands, irrigationControllers, irrigationEvents, shelfLevels, sowings, trays, varieties } from '../db/schema';
import { todayIso } from './dates';
import { farmOf } from './farm';

export type Controller = typeof irrigationControllers.$inferSelect;

/** Un SMS à envoyer après la validation de la transaction. */
export interface PendingSms {
  to: string[];
  text: string;
}

/** Une commande manuelle non prise depuis une heure est abandonnée. */
const COMMAND_TTL_MS = 3_600_000;

/** Plateaux en place sur des niveaux, avec le profil d'arrosage de leur variété. */
async function traysOnLevels(tx: Tx, levelIds: string[]) {
  if (levelIds.length === 0) return [];
  return tx
    .select({
      shelfLevelId: trays.shelfLevelId,
      status: trays.status,
      harvestDate: sowings.harvestDate,
      variety: varieties.name,
      waterPerDay: varieties.waterPerDay,
      waterHoldMinutes: varieties.waterHoldMinutes,
      waterStopHours: varieties.waterStopHours,
    })
    .from(trays)
    .innerJoin(sowings, eq(sowings.id, trays.sowingId))
    .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
    .where(and(inArray(trays.shelfLevelId, levelIds), inArray(trays.status, [...PLACED_STATUSES])));
}

/** Arrosages prévus de chaque niveau sur 48 h (niveaux actifs, branchés et non en nettoyage). */
export async function plannedWaterings(tx: Tx, levels: Array<typeof shelfLevels.$inferSelect>, now: Date) {
  const usable = levels.filter((l) => l.active && l.irrigationEnabled && l.irrigationControllerId && l.irrigationChannel);
  const placed = await traysOnLevels(tx, usable.map((l) => l.id));
  const days = programDays(todayIso('Europe/Zurich', now));
  const limit = now.getTime() + 48 * 3_600_000;
  const out = new Map<string, Watering[]>();
  for (const l of usable) {
    const list = levelWaterings(
      placed.filter((p) => p.shelfLevelId === l.id),
      days,
      now.toISOString(),
    ).filter((w) => Date.parse(w.at) <= limit);
    out.set(l.id, list);
  }
  return out;
}

/** Programme envoyé à une carte : arrosages par sortie et commandes manuelles en attente. */
export async function controllerProgram(tx: Tx, c: Controller, now = new Date()) {
  const levels = await tx.select().from(shelfLevels).where(eq(shelfLevels.irrigationControllerId, c.id));
  const plan = await plannedWaterings(tx, levels, now);
  const channels = levels
    .filter((l) => plan.has(l.id))
    .sort((a, b) => a.irrigationChannel! - b.irrigationChannel!)
    .map((l) => ({ channel: l.irrigationChannel!, level: levelName(l), waterings: plan.get(l.id)! }));
  const commands = levels.length
    ? await tx
        .select({ id: irrigationCommands.id, shelfLevelId: irrigationCommands.shelfLevelId, holdSeconds: irrigationCommands.holdSeconds })
        .from(irrigationCommands)
        .where(
          and(
            inArray(irrigationCommands.shelfLevelId, levels.map((l) => l.id)),
            isNull(irrigationCommands.doneAt),
            gte(irrigationCommands.requestedAt, new Date(now.getTime() - COMMAND_TTL_MS)),
          ),
        )
    : [];
  const body = {
    settings: { maxFillSeconds: c.maxFillSeconds, drainMinutes: c.drainMinutes },
    channels,
    commands: commands
      .map((x) => ({ id: x.id, channel: levels.find((l) => l.id === x.shelfLevelId)?.irrigationChannel ?? 0, holdSeconds: x.holdSeconds }))
      .filter((x) => x.channel > 0),
  };
  return { version: programVersion(body), now: now.toISOString(), ...body };
}

/** La carte a parlé : on note l'heure, et on prévient si elle revient après une alerte « muette ». */
export async function touchController(tx: Tx, c: Controller, now = new Date()): Promise<PendingSms[]> {
  await tx.update(irrigationControllers).set({ lastSeenAt: now, offline: false }).where(eq(irrigationControllers.id, c.id));
  if (!c.offline || c.alertPhones.length === 0) return [];
  const { party } = await farmOf(tx);
  return [{ to: c.alertPhones, text: `${party.name} – OK ${c.name} : carte d'arrosage de nouveau en ligne`.slice(0, 160) }];
}

/**
 * Enregistre les événements d'une carte. Un renvoi (même `ref`) est ignoré.
 * Renvoie les SMS d'alerte à envoyer une fois la transaction validée.
 */
export async function recordIrrigationEvents(tx: Tx, c: Controller, events: IrrigationEventsInput['events']) {
  const levels = await tx.select().from(shelfLevels).where(eq(shelfLevels.irrigationControllerId, c.id));
  const sms: PendingSms[] = [];
  let stored = 0;
  let farm: string | null = null;
  for (const e of events) {
    const level = levels.find((l) => l.irrigationChannel === e.channel);
    const inserted = await tx
      .insert(irrigationEvents)
      .values({
        controllerId: c.id,
        ref: e.ref,
        channel: e.channel,
        shelfLevelId: level?.id ?? null,
        startedAt: new Date(e.startedAt),
        fullAt: e.fullAt ? new Date(e.fullAt) : null,
        endedAt: e.endedAt ? new Date(e.endedAt) : null,
        drainedAt: e.drainedAt ? new Date(e.drainedAt) : null,
        liters: e.liters ?? null,
        result: e.result,
        commandId: e.commandId ?? null,
        smsSent: e.result !== 'ok' ? c.alertPhones.length : 0,
      })
      .onConflictDoNothing({ target: [irrigationEvents.controllerId, irrigationEvents.ref] })
      .returning({ id: irrigationEvents.id });
    if (inserted.length === 0) continue;
    stored++;
    if (e.commandId) {
      await tx.update(irrigationCommands).set({ doneAt: new Date(e.endedAt ?? e.startedAt) }).where(eq(irrigationCommands.id, e.commandId));
    }
    if (e.result !== 'ok' && c.alertPhones.length) {
      farm ??= (await farmOf(tx)).party.name;
      sms.push({ to: c.alertPhones, text: irrigationSms(farm, level ? levelName(level) : c.name, e.result) });
    }
  }
  return { stored, sms };
}

/** Cartes muettes depuis 30 min : passées « hors ligne », SMS une seule fois. */
export async function checkSilentControllers(tx: Tx, now = new Date()): Promise<PendingSms[]> {
  const list = await tx
    .select()
    .from(irrigationControllers)
    .where(and(eq(irrigationControllers.active, true), eq(irrigationControllers.offline, false)));
  const sms: PendingSms[] = [];
  for (const c of list) {
    const seen = c.lastSeenAt ? new Date(c.lastSeenAt).getTime() : null;
    if (seen === null || now.getTime() - seen < 30 * 60_000) continue;
    await tx.update(irrigationControllers).set({ offline: true }).where(eq(irrigationControllers.id, c.id));
    if (c.alertPhones.length) sms.push({ to: c.alertPhones, text: irrigationSms((await farmOf(tx)).party.name, c.name, 'offline') });
  }
  return sms;
}
