import { useId, useState } from 'react'

type Props = {
  title: string
  description: string
  finalMessage: string
  confirmLabel: string
  busy?: boolean
  busyLabel?: string
  onCancel: () => void
  onConfirm: () => void
}

export function DestructiveConfirmation({
  title,
  description,
  finalMessage,
  confirmLabel,
  busy = false,
  busyLabel = 'Please wait…',
  onCancel,
  onConfirm,
}: Props) {
  const [step, setStep] = useState<1 | 2>(1)
  const id = useId()

  return <div className="destructive-confirmation-backdrop">
    <section className="destructive-confirmation" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}>
      <span className="eyebrow">{step === 1 ? 'PLEASE REVIEW' : 'FINAL CONFIRMATION'}</span>
      <h2 id={`${id}-title`}>{step === 1 ? title : 'Are you sure you want to continue?'}</h2>
      <p id={`${id}-description`}>{step === 1 ? description : finalMessage}</p>
      <div className="destructive-confirmation-actions">
        {step === 1 ? <>
          <button type="button" className="button-outline" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="button-primary" onClick={() => setStep(2)} disabled={busy}>Continue</button>
        </> : <>
          <button type="button" className="button-outline" onClick={() => setStep(1)} disabled={busy}>Go back</button>
          <button type="button" className="button-danger" onClick={onConfirm} disabled={busy}>{busy ? busyLabel : confirmLabel}</button>
        </>}
      </div>
    </section>
  </div>
}
