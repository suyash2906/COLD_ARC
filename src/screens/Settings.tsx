import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Reminders } from '../components/Reminders'
import { Button, Label, List, Row, Screen, ScreenTitle } from '../components/ui'
import {
  arcEnd,
  cancelEndArc,
  contractLocked,
  END_REQUEST_KEY,
  END_WAIT_MS,
  endArc,
  exportArc,
  importArc,
  requestEndArc,
} from '../lib/actions'
import { getSetting, requestPersistence } from '../db/schema'
import { formatLong, formatShort, toISODate } from '../lib/dates'
import { clock12 } from '../lib/proof'
import type { ArcData } from '../state/useArc'

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true

export default function Settings({ data }: { data: ArcData }) {
  const nav = useNavigate()
  const { arc, streaks } = data
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null))
  }, [])

  async function doExport() {
    if (!arc) return
    const blob = await exportArc(arc.id)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `cold-arc-${arc.startDate}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNote('Exported. Save it to Files or iCloud.')
  }

  async function doImport(file: File) {
    try {
      await importArc(file)
      setNote('Import complete.')
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Import failed.')
    }
  }

  if (!arc) return null
  const installed = isStandalone()

  return (
    <Screen>
      <ScreenTitle title="More" />

      {!installed && (
        <section className="rise mb-9 rounded-[22px] border border-white/[0.08] bg-[radial-gradient(120%_140%_at_0%_0%,rgb(111_203_255/0.14),transparent_60%)] px-5 py-5">
          <div className="display text-[20px]">Put it on your home screen</div>
          {isIOS() ? (
            <ol className="text-muted mt-3 space-y-1.5 text-[14px] leading-relaxed">
              <li>1. Open this page in Safari</li>
              <li>2. Tap Share at the bottom</li>
              <li>
                3. Choose <span className="text-fg font-medium">Add to Home Screen</span>
              </li>
            </ol>
          ) : (
            <p className="text-muted mt-2.5 text-[14px] leading-relaxed">
              Use your browser menu and choose Install app or Add to Home Screen.
            </p>
          )}
          <p className="text-faint mt-3 text-[12.5px] leading-snug">
            Installing is what makes it open full-screen, work offline, and keeps iOS from clearing your data.
          </p>
        </section>
      )}

      <section className="rise">
        <Label>Your arc</Label>
        <List>
          {[
            ['Contract', arc.name],
            ['Window', `${formatShort(arc.startDate)} → ${formatShort(arcEnd(arc))}`],
            ['Progress', `${streaks?.elapsed ?? 0} of ${arc.totalDays} days`],
          ].map(([k, v]) => (
            <Row key={k}>
              <span className="text-muted flex-1 text-[14.5px]">{k}</span>
              <span className="tnum text-[14.5px]">{v}</span>
            </Row>
          ))}
          <Row onClick={() => nav('/contract')}>
            <span className="flex-1 text-[14.5px] font-medium">
              {contractLocked(arc, data.today) ? 'View contract' : 'Edit contract'}
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-faint" aria-hidden>
              <path d="m9 18 6-6-6-6" />
            </svg>
          </Row>
        </List>
      </section>

      <Reminders />

      <section className="mt-9">
        <Label>Backup</Label>
        <p className="text-muted mb-4 px-1 text-[13.5px] leading-relaxed">
          Journals and photos live only on this phone — they are never uploaded. An export is the only way to get them
          back if you lose the device.
        </p>
        <div className="space-y-2">
          <Button variant="secondary" onClick={doExport}>
            Export everything
          </Button>
          <Button variant="secondary" onClick={() => fileRef.current?.click()}>
            Import from a file
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && void doImport(e.target.files[0])}
          />
        </div>
        {note && <p className="text-ice-300 mt-3 px-1 text-[13px]">{note}</p>}
      </section>

      <section className="mt-9">
        <Label>Storage</Label>
        <List>
          <Row>
            <div className="min-w-0 flex-1">
              <div className="text-[14.5px] font-medium">Protected storage</div>
              <div className="text-faint text-[12.5px] leading-snug">
                {persisted ? 'Safari will not evict your data.' : 'Not granted yet — installing to the home screen helps.'}
              </div>
            </div>
            {persisted ? (
              <span className="bg-ice-300 h-2 w-2 shrink-0 rounded-full shadow-[0_0_8px_rgb(163_224_255/0.8)]" />
            ) : (
              <Button size="sm" variant="secondary" onClick={() => void requestPersistence().then(setPersisted)}>
                Request
              </Button>
            )}
          </Row>
        </List>
      </section>

      <EndArc arcId={arc.id} />

      <p className="text-faint mt-8 text-center text-[12px] leading-relaxed">
        Cold Arc · everything local by default
        <br />
        No account, no server, nothing uploaded.
      </p>
    </Screen>
  )
}

/**
 * Quitting on a bad day is the easiest way out of an arc, so ending one takes 24 hours to
 * go through. By the time it can be confirmed, the bad day is over.
 */
function EndArc({ arcId }: { arcId: string }) {
  const requested = useLiveQuery(() => getSetting<number | null>(END_REQUEST_KEY, null), [], null)
  // Read once when the screen opens; coming back to it after a day re-reads it.
  const [openedAt] = useState(Date.now)

  if (!requested) {
    return (
      <section className="mt-9">
        <Button
          variant="danger"
          onClick={() => {
            if (confirm('Ending an arc takes 24 hours to go through, so a bad day cannot end it. Start the clock?')) {
              void requestEndArc()
            }
          }}
        >
          End this arc
        </Button>
      </section>
    )
  }

  const readyAt = requested + END_WAIT_MS
  const when = new Date(readyAt)
  const ready = openedAt >= readyAt

  return (
    <section className="mt-9 space-y-2">
      <p className="text-muted px-1 text-center text-[13.5px] leading-relaxed">
        {ready
          ? 'A day has passed. Still want to end it? Your history is kept.'
          : `Ending requested. You can confirm from ${formatLong(toISODate(when))}, ${clock12(when.getHours() * 60 + when.getMinutes())}.`}
      </p>
      {ready && (
        <Button variant="danger" onClick={() => void endArc(arcId, 'completed')}>
          End this arc now
        </Button>
      )}
      <Button variant="secondary" onClick={() => void cancelEndArc()}>
        Keep going
      </Button>
    </section>
  )
}
