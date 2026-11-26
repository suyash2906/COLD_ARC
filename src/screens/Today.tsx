import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CommitmentRow } from '../components/CommitmentRow'
import { getSetting, STRICT_SINCE_KEY } from '../db/schema'
import { HealthSync } from '../components/HealthSync'
import { ParticleField } from '../components/ParticleField'
import { ReorderList } from '../components/ReorderList'
import { Button, EmptyState, Flame, IconChip, Label, List, Orb, Row, Screen } from '../components/ui'
import { addDays, arcDay, arcEndDate, daysBetween, formatLong, formatShort, type ISODate } from '../lib/dates'
import { contractLocked, markPenaltyDone, reorderCommitments, saveJournal, setDayMeta } from '../lib/actions'
import { exerciseFor, owedPenalties, repsFor, summarize, type Penalty } from '../lib/penalties'
import { scoreDay } from '../lib/scoring'
import type { Arc, Commitment } from '../lib/types'
import { useDayRecord, useDayRecords, useJournal, type ArcData } from '../state/useArc'

const MOODS = ['😵', '😕', '😐', '🙂', '🔥']

/** After this hour, a day that is still mostly undone turns the particles red. */
const EVENING_HOUR = 18
const LOW_SCORE = 40

/** From 3pm, opening the app zooms each task that is still undone. */
const NUDGE_HOUR = 15
const NUDGE_STAGGER_MS = 90

/**
 * Counts app opens after 3pm: the first render, plus every return to the foreground.
 * Each bump replays the zoom on the tasks still left.
 */
function useNudge(): number {
  const [count, setCount] = useState(() => (new Date().getHours() >= NUDGE_HOUR ? 1 : 0))
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && new Date().getHours() >= NUDGE_HOUR) setCount((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  return count
}

/** Minutes past midnight, kept current so task windows and the 6pm warning switch by themselves. */
function useMinutes(): number {
  const read = () => {
    const d = new Date()
    return d.getHours() * 60 + d.getMinutes()
  }
  const [minutes, setMinutes] = useState(read)
  useEffect(() => {
    const id = window.setInterval(() => setMinutes(read()), 30_000)
    const onVisible = () => document.visibilityState === 'visible' && setMinutes(read())
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return minutes
}

function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={dir === 'left' ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'} />
    </svg>
  )
}

const ContractLink = ({ locked }: { locked: boolean }) => (
  <Link to="/contract" className="text-muted active:text-fg text-[13px]">
    {locked ? 'View' : 'Edit'}
  </Link>
)

/** Musts missed on finished days, each one paid off with a tap once the reps are done. */
function Owed({ arcId, penalties }: { arcId: string; penalties: Penalty[] }) {
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? penalties : penalties.slice(0, 3)
  const payAll = async () => {
    for (const p of penalties) await markPenaltyDone(arcId, p.date, p.commitment.id)
  }

  return (
    <section className="rise border-fail/25 bg-fail/[0.06] mt-6 rounded-[22px] border px-4 py-4">
      <div className="flex items-center justify-between gap-3">
        <div className="text-fail text-[13px] font-medium">You owe</div>
        {penalties.length > 1 && (
          <Button size="sm" variant="secondary" onClick={() => void payAll()}>
            All done
          </Button>
        )}
      </div>
      <div className="display tnum mt-1 text-[26px]">{summarize(penalties)}</div>
      <p className="text-muted mt-1 text-[12.5px]">For the musts you missed. Today's tasks stay locked until these are done.</p>
      <ul className="mt-3 divide-y divide-white/[0.06] border-t border-white/[0.06]">
        {shown.map((p) => (
          <li key={`${p.date}:${p.commitment.id}`} className="flex items-center gap-3 py-2.5">
            <span className="text-[18px]">{p.commitment.icon}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14.5px] font-medium">
                {p.reps} {p.exercise}
              </div>
              <div className="text-faint truncate text-[12px]">
                {p.commitment.label} · {formatShort(p.date)}
              </div>
            </div>
            <Button size="sm" variant="secondary" onClick={() => void markPenaltyDone(arcId, p.date, p.commitment.id)}>
              Done
            </Button>
          </li>
        ))}
      </ul>
      {penalties.length > 3 && (
        <button onClick={() => setExpanded(!expanded)} className="text-muted mt-1 w-full pt-2 text-center text-[12.5px]">
          {expanded ? 'Show less' : `Show all ${penalties.length}`}
        </button>
      )}
    </section>
  )
}

export default function Today({ data }: { data: ArcData }) {
  const { arc, input, today } = data
  // The arc may be over, so "today" is clamped to its last day.
  const lastDay: ISODate = arc ? minDate(today, arcEndDate(arc.startDate, arc.totalDays)) : today
  // Lets you fill in yesterday without leaving the screen you actually use.
  const [date, setDate] = useState(lastDay)

  const journal = useJournal(arc?.id, date)
  const dayRecord = useDayRecord(arc?.id, date)
  const [journalDraft, setJournalDraft] = useState<string | null>(null)

  const now = useMinutes()
  const evening = now >= EVENING_HOUR * 60
  const nudge = useNudge()
  const records = useDayRecords(arc?.id)
  const strictSince = useLiveQuery(() => getSetting<string | null>(STRICT_SINCE_KEY, null), [], null)
  const [reordering, setReordering] = useState(false)

  if (!arc || !input) return null
  if (today < arc.startDate) return <NotStarted arc={arc} today={today} commitments={data.commitments} />

  const day = scoreDay(input, date)
  const dayNum = arcDay(arc.startDate, date)
  const isToday = date === today
  const canGoBack = date > arc.startDate
  const canGoForward = date < lastDay
  const body = journalDraft ?? journal?.body ?? ''
  // A past day is over, so a low score there is already a miss; today gets until 6pm.
  const behind = day.total > 0 && day.score < LOW_SCORE && (date < today || evening)
  const locked = contractLocked(arc, today)
  const owed = owedPenalties(arc, data.commitments, data.allScores, records ?? [], today, strictSince)
  // Reps first, then the day: owed penalties lock every task until they are paid.
  const frozen = owed.length > 0
  const costOf = (c: Commitment) => (c.important ? `${repsFor(arc, date)} ${exerciseFor(data.commitments, c)}` : undefined)
  // Stagger the zoom down the list, counting only the tasks it applies to.
  let dueIndex = 0

  return (
    <Screen>
      <header className="rise flex items-center justify-between">
        <div className="text-muted tnum text-[13px]">
          Day {dayNum} of {arc.totalDays}
        </div>
        <Flame count={data.streaks?.current ?? 0} />
      </header>
      <h1 className="display rise mt-2 text-[40px]">{isToday ? 'Today' : formatLong(date)}</h1>

      {isToday && owed.length > 0 && <Owed arcId={arc.id} penalties={owed} />}

      <ParticleField progress={day.score} warn={behind} className="-mx-5 h-[300px]">
        <div className="flex h-full items-center justify-between px-6">
          <div className="w-[84px]">
            <div className="display tnum text-[clamp(36px,11vw,46px)]">{day.score}</div>
            <div className="text-muted mt-1.5 text-[12.5px]">score</div>
          </div>
          <Orb value={day.score} size={104} />
          <div className="w-[84px] text-right">
            <div className="display tnum text-[clamp(36px,11vw,46px)]">{day.completed}</div>
            <div className="text-muted mt-1.5 text-[12.5px]">of {day.total} done</div>
          </div>
        </div>
      </ParticleField>

      {/* Sits under the hero so it reads as "which day am I looking at". */}
      <div className="flex items-center justify-center gap-2">
        <button
          onClick={() => canGoBack && setDate(addDays(date, -1))}
          disabled={!canGoBack}
          className="press text-fg grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] disabled:opacity-25"
          aria-label="Previous day"
        >
          <Chevron dir="left" />
        </button>
        <button
          onClick={() => setDate(lastDay)}
          className={`press min-w-[9.5rem] rounded-full px-4 py-2 text-[13.5px] ${
            isToday ? 'text-muted' : 'text-fg bg-white/[0.1] font-medium'
          }`}
        >
          {isToday ? formatLong(date) : 'Back to today'}
        </button>
        <button
          onClick={() => canGoForward && setDate(addDays(date, 1))}
          disabled={!canGoForward}
          className="press text-fg grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] disabled:opacity-25"
          aria-label="Next day"
        >
          <Chevron dir="right" />
        </button>
      </div>

      <section className="mt-9">
        <Label
          right={
            reordering ? (
              <button onClick={() => setReordering(false)} className="text-fg text-[13px] font-medium">
                Done
              </button>
            ) : (
              <span className="flex items-center gap-4">
                {data.commitments.length > 1 && (
                  <button onClick={() => setReordering(true)} className="text-muted active:text-fg text-[13px]">
                    Reorder
                  </button>
                )}
                <ContractLink locked={locked} />
              </span>
            )
          }
        >
          Your contract
        </Label>
        {isToday && !reordering && <HealthSync arc={arc} commitments={data.commitments} today={today} />}
        {data.commitments.length === 0 ? (
          <EmptyState
            icon="📝"
            title="No commitments yet"
            body="Your contract is empty. Add the handful of things you are going to hold yourself to."
          />
        ) : reordering ? (
          <ReorderList
            items={data.commitments.filter((c) => !c.archivedAt)}
            onChange={(ids) => void reorderCommitments(ids)}
          />
        ) : (
          <List>
            {day.results.map((r) => {
              const due = isToday && r.scheduled && !r.satisfied
              return (
                <CommitmentRow
                  key={r.commitment.id}
                  today={today}
                  now={now}
                  frozen={frozen}
                  arc={arc}
                  result={r}
                  date={date}
                  penalty={costOf(r.commitment)}
                  nudge={due ? nudge : 0}
                  nudgeDelay={due ? dueIndex++ * NUDGE_STAGGER_MS : 0}
                />
              )
            })}
          </List>
        )}
      </section>

      <section className="mt-10">
        <Label>How did it go?</Label>
        <div className="flex justify-between px-1">
          {MOODS.map((m, i) => (
            <button
              key={m}
              onClick={() => void setDayMeta(arc.id, date, { mood: dayRecord?.mood === i + 1 ? null : i + 1 })}
              className={`press grid h-12 w-12 place-items-center rounded-full text-[22px] ${
                dayRecord?.mood === i + 1 ? 'scale-105 bg-white/[0.1] ring-1 ring-white/25' : 'opacity-40'
              }`}
              aria-label={`Mood ${i + 1} of 5`}
            >
              {m}
            </button>
          ))}
        </div>

        <textarea
          value={body}
          onChange={(e) => setJournalDraft(e.target.value)}
          onBlur={() => {
            if (journalDraft !== null) void saveJournal(arc.id, date, journalDraft)
            setJournalDraft(null)
          }}
          rows={4}
          placeholder="Notes, wins, what you dodged…"
          className="field mt-4 resize-none text-[15px] leading-relaxed"
        />
        <p className="text-faint mt-2 px-1 text-[12px]">🔒 Stays on this device. Never synced.</p>
      </section>
    </Screen>
  )
}

const minDate = (a: ISODate, b: ISODate) => (a < b ? a : b)

/** Before day one there is nothing to log, so say when it starts instead of inventing a day. */
function NotStarted({
  arc,
  today,
  commitments,
}: {
  arc: Arc
  today: ISODate
  commitments: Commitment[]
}) {
  const wait = daysBetween(today, arc.startDate)
  const active = commitments.filter((c) => !c.archivedAt)

  return (
    <Screen>
      <div className="text-muted rise text-[13px]">{arc.name}</div>
      <h1 className="display rise mt-2 text-[40px]">
        Starts in {wait} {wait === 1 ? 'day' : 'days'}
      </h1>

      <ParticleField progress={0} className="-mx-5 h-[280px]">
        <div className="grid h-full place-items-center">
          <Orb value={0} size={104} />
        </div>
      </ParticleField>

      <p className="text-muted text-center text-[14.5px] leading-relaxed">
        Your arc begins {formatLong(arc.startDate)}.
        <br />
        Tweak the rules until then. They lock on day one.
      </p>

      {active.length > 0 && (
        <section className="mt-9">
          <Label right={<ContractLink locked={false} />}>Your contract</Label>
          <List>
            {active.map((c) => (
              <Row key={c.id}>
                <IconChip icon={c.icon} />
                <span className="min-w-0 flex-1 truncate text-[15.5px] font-medium">{c.label}</span>
                {c.important && <MustBadge />}
              </Row>
            ))}
          </List>
        </section>
      )}
    </Screen>
  )
}

function MustBadge() {
  return <span className="bg-ember/10 text-ember shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium">Must</span>
}
