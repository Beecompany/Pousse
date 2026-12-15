import { LOSS_CAUSES, type LossCause, type Step, STEPS } from '@pousse/shared';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../lib/api';

interface LogEntry {
  id: number;
  ok: boolean;
  text: string;
}

type Mode = Step | 'loss';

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
  const [log, setLog] = useState<LogEntry[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => input.current?.focus(), [mode]);

  async function record(code: string) {
    const entry = (ok: boolean, text: string) => setLog((l) => [{ id: ++seq.current, ok, text }, ...l].slice(0, 30));
    try {
      if (mode === 'loss') {
        await api('/trays/loss', { method: 'POST', json: { code, cause } });
        entry(true, t('scan.lostOk', { code }));
      } else {
        const r = await api<{ code: string; variety: string; harvestLot?: string }>('/trays/scan', {
          method: 'POST',
          json: { code, step: mode, ...(mode === 'harvest' && weight ? { weightGrams: Number(weight) } : {}) },
        });
        const lot = r.harvestLot ? ` · ${t('scan.okLot', { lot: r.harvestLot })}` : '';
        entry(true, t('scan.ok', { code: r.code, variety: r.variety, step: t(`steps.${mode}`) }) + lot);
        setWeight('');
      }
    } catch (e) {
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
      <div className="segmented">
        {STEPS.map((s) => (
          <button key={s} className={mode === s ? '' : 'secondary'} onClick={() => setMode(s)}>{t(`steps.${s}`)}</button>
        ))}
        <button className={mode === 'loss' ? 'danger' : 'secondary'} onClick={() => setMode('loss')}>{t('scan.loss')}</button>
      </div>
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
        {log.map((l) => <li key={l.id} className={l.ok ? 'ok' : 'ko'}>{l.ok ? '✓' : '✗'} {l.text}</li>)}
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
