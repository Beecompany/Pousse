import { isLevelCode, LOSS_CAUSES, type LossCause, type Step, STEPS } from '@pousse/shared';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../lib/api';
import { enqueue, flushQueue, isNetworkError, onQueueChange, readQueue } from '../lib/offlineQueue';

interface LogEntry {
  id: number;
  ok: boolean;
  /** Enregistré, avec une remarque (niveau trop plein). */
  warn?: boolean;
  text: string;
}

type Mode = Step | 'loss' | 'place' | 'undo';

/** Niveau d'étagère scanné : les plateaux suivants y sont posés. */
interface CurrentLevel {
  code: string;
  name?: string;
  count?: number;
  capacity?: number;
}
interface LevelLoad {
  code: string;
  name: string;
  count: number;
  capacity: number;
  over: boolean;
}

/** Étapes où l'on peut poser les plateaux sur un niveau (ni le froid, ni la récolte). */
const placeable = (m: Mode) => m !== 'cold' && m !== 'harvest' && m !== 'loss' && m !== 'undo';

/**
 * Écran de scan pour la tablette de culture. Une douchette USB ou Bluetooth
 * se comporte comme un clavier : elle tape le code puis « Entrée » dans le
 * champ, qui garde le focus. La caméra est proposée si le navigateur sait
 * lire les QR codes (BarcodeDetector).
 */
export function ScanPage() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('sow');
  const [cause, setCause] = useState<LossCause>('mold');
  const [weight, setWeight] = useState('');
  const [level, setLevel] = useState<CurrentLevel | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => input.current?.focus(), [mode]);

  // Scans en attente d'envoi, et envoi automatique au retour du réseau.
  const [pending, setPending] = useState(() => readQueue().length);
  useEffect(() => {
    const off = onQueueChange(setPending);
    const flush = async () => {
      const r = await flushQueue();
      if (r.sent || r.refused.length) {
        setLog((l) => [
          ...r.refused.map((x) => ({ id: ++seq.current, ok: false, text: `${x.code} : ${t(`scan.errors.${x.error}`, { defaultValue: t('scan.errors.unknown') })}` })),
          { id: ++seq.current, ok: true, text: t('scan.flushed', { count: r.sent }) },
          ...l,
        ]);
      }
    };
    void flush();
    window.addEventListener('online', flush);
    const timer = window.setInterval(flush, 30_000);
    return () => {
      off();
      window.removeEventListener('online', flush);
      window.clearInterval(timer);
    };
  }, [t]);

  async function record(code: string) {
    const entry = (ok: boolean, text: string, warn = false) => setLog((l) => [{ id: ++seq.current, ok, text, warn }, ...l].slice(0, 30));
    // Étiquette d'un niveau : on le retient pour les plateaux suivants.
    if (isLevelCode(code)) {
      if (!placeable(mode)) {
        entry(false, t('scan.levelNotHere'));
        return;
      }
      setLevel({ code });
      entry(true, t('scan.levelSelected', { code }));
      return;
    }
    if (mode === 'place' && !level) {
      entry(false, t('scan.levelFirst'));
      return;
    }
    if (mode === 'undo') {
      // Jamais mis en file : l'annulation porte sur ce que le serveur a enregistré.
      if (!navigator.onLine || readQueue().length > 0) {
        entry(false, t('scan.undoOnline'));
        return;
      }
      try {
        const r = await api<{ code: string; variety: string; undone: Step | 'loss' }>('/trays/undo', { method: 'POST', json: { code } });
        entry(true, t('scan.undone', { code: r.code, variety: r.variety, step: r.undone === 'loss' ? t('scan.lossWord') : t(`steps.${r.undone}`) }));
      } catch (e) {
        entry(false, isNetworkError(e) ? t('scan.undoOnline') : `${code} : ${t(`scan.errors.${e instanceof ApiError ? e.code : 'unknown'}`, { defaultValue: t('scan.errors.unknown') })}`);
      }
      return;
    }
    const scannedAt = new Date().toISOString();
    const levelCode = placeable(mode) && level ? level.code : undefined;
    const path = mode === 'loss' ? ('/trays/loss' as const) : mode === 'place' ? ('/trays/place' as const) : ('/trays/scan' as const);
    const body =
      mode === 'loss'
        ? { code, cause, scannedAt }
        : mode === 'place'
          ? { code, levelCode: levelCode!, scannedAt }
          : { code, step: mode, scannedAt, ...(levelCode ? { levelCode } : {}), ...(mode === 'harvest' && weight ? { weightGrams: Number(weight) } : {}) };
    const levelText = (l?: LevelLoad) => {
      if (!l) return '';
      setLevel({ code: l.code, name: l.name, count: l.count, capacity: l.capacity });
      return ` · ${t('scan.onLevel', { name: l.name, count: l.count, capacity: l.capacity })}${l.over ? ` ⚠ ${t('scan.levelFull')}` : ''}`;
    };
    // Hors ligne, ou d'autres scans attendent déjà : on garde l'ordre.
    if (!navigator.onLine || readQueue().length > 0) {
      enqueue({ path, body });
      entry(true, t('scan.queued', { code }));
      setWeight('');
      return;
    }
    try {
      if (mode === 'loss') {
        await api(path, { method: 'POST', json: body });
        entry(true, t('scan.lostOk', { code }));
      } else if (mode === 'place') {
        const r = await api<{ code: string; variety: string; level: LevelLoad }>(path, { method: 'POST', json: body });
        entry(true, t('scan.placed', { code: r.code, variety: r.variety }) + levelText(r.level), r.level.over);
      } else {
        const r = await api<{ code: string; variety: string; harvestLot?: string; level?: LevelLoad }>(path, { method: 'POST', json: body });
        const lot = r.harvestLot ? ` · ${t('scan.okLot', { lot: r.harvestLot })}` : '';
        entry(true, t('scan.ok', { code: r.code, variety: r.variety, step: t(`steps.${mode}`) }) + lot + levelText(r.level), r.level?.over);
        setWeight('');
      }
    } catch (e) {
      if (isNetworkError(e)) {
        enqueue({ path, body });
        entry(true, t('scan.queued', { code }));
        return;
      }
      const key = e instanceof ApiError ? e.code : 'unknown';
      entry(false, `${code} : ${t(`scan.errors.${key}`, { defaultValue: t('scan.errors.unknown') })}`);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = input.current?.value.trim().toUpperCase();
    if (code) void record(code);
    if (input.current) input.current.value = '';
    input.current?.focus();
  }

  return (
    <section>
      <h1>{t('scan.title')}</h1>
      <p className="muted">{t('scan.intro')}</p>
      {pending > 0 && <div className="card pending">{t('scan.pending', { count: pending })}</div>}
      <div className="segmented">
        {STEPS.map((s) => (
          <button key={s} className={mode === s ? '' : 'secondary'} onClick={() => setMode(s)}>{t(`steps.${s}`)}</button>
        ))}
        <button className={mode === 'place' ? '' : 'secondary'} onClick={() => setMode('place')}>{t('scan.place')}</button>
        <button className={mode === 'loss' ? 'danger' : 'secondary'} onClick={() => setMode('loss')}>{t('scan.loss')}</button>
        <button className={mode === 'undo' ? 'danger' : 'secondary'} onClick={() => setMode('undo')}>{t('scan.undo')}</button>
      </div>
      {mode === 'undo' && <p className="card">{t('scan.undoHint')}</p>}
      {placeable(mode) && (
        <div className={`card level-banner${level ? '' : ' muted'}`}>
          {level ? (
            <>
              <strong>{level.name ?? level.code}</strong>
              {level.count !== undefined && <span> · {t('scan.levelLoad', { count: level.count, capacity: level.capacity })}</span>}
              <button type="button" className="link" onClick={() => setLevel(null)}>{t('scan.levelClear')}</button>
            </>
          ) : (
            t(mode === 'place' ? 'scan.levelFirst' : 'scan.levelHint')
          )}
        </div>
      )}
      <form className="card grid-form" onSubmit={onSubmit}>
        <label className="wide">
          {t('scan.code')}
          <input ref={input} name="code" autoComplete="off" autoCapitalize="characters" placeholder="P-XXXXXXX" className="big" />
        </label>
        {mode === 'harvest' && (
          <label>{t('scan.weight')}<input type="number" inputMode="decimal" min={0} value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
        )}
        {mode === 'loss' && (
          <label>
            {t('scan.lossCause')}
            <select value={cause} onChange={(e) => setCause(e.target.value as LossCause)}>
              {LOSS_CAUSES.map((c) => <option key={c} value={c}>{t(`loss.${c}`)}</option>)}
            </select>
          </label>
        )}
        <div className="actions wide">
          <CameraButton onCode={(c) => void record(c)} />
          <button>{t('scan.submit')}</button>
        </div>
      </form>
      <ul className="scan-log">
        {log.map((l) => <li key={l.id} className={l.warn ? 'warn' : l.ok ? 'ok' : 'ko'}>{l.ok ? '✓' : '✗'} {l.text}</li>)}
      </ul>
    </section>
  );
}

interface Detector {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (opts: { formats: string[] }) => Detector;
  }
}

function CameraButton({ onCode }: { onCode: (code: string) => void }) {
  const { t } = useTranslation();
  const [on, setOn] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  // Dernière version du rappel, sans relancer la caméra à chaque rendu.
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const supported = typeof window !== 'undefined' && !!window.BarcodeDetector && !!navigator.mediaDevices;

  useEffect(() => {
    if (!on || !window.BarcodeDetector) return;
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    let stream: MediaStream | null = null;
    let timer = 0;
    let last = '';
    let lastAt = 0;
    void navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then((s) => {
      stream = s;
      if (!video.current) return;
      video.current.srcObject = s;
      void video.current.play();
      timer = window.setInterval(async () => {
        if (!video.current) return;
        const found = await detector.detect(video.current).catch(() => []);
        const code = found[0]?.rawValue?.trim().toUpperCase();
        // Évite d'enregistrer dix fois le même plateau resté devant la caméra.
        if (code && (code !== last || Date.now() - lastAt > 3000)) {
          last = code;
          lastAt = Date.now();
          onCodeRef.current(code);
        }
      }, 300);
    });
    return () => {
      window.clearInterval(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [on]);

  if (!supported) return null;
  return (
    <>
      <button type="button" className="secondary" onClick={() => setOn(!on)}>{on ? t('scan.stopCamera') : t('scan.camera')}</button>
      {on && <video ref={video} className="camera wide" muted playsInline />}
    </>
  );
}
