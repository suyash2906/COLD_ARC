import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useRef, useState } from 'react'
import { db } from '../db/schema'
import { proofPhotoId, saveProofPhoto } from '../lib/actions'
import type { ISODate } from '../lib/dates'
import type { Arc, Commitment } from '../lib/types'

const MAX_SIDE = 1080

/** Shrinks a camera shot to a phone-sized JPEG so a season of proof photos stays small. */
async function shrink(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const width = Math.round(bitmap.width * scale)
  const height = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.72))
  if (!blob) throw new Error('Could not save that photo.')
  return { blob, width, height }
}

/**
 * Opens the camera itself, not the photo library: `capture` makes iOS skip the picker, so
 * the proof has to be taken now rather than dug out of the camera roll.
 */
export function ProofCamera({
  arc,
  commitment,
  date,
  disabled,
}: {
  arc: Arc
  commitment: Commitment
  date: ISODate
  disabled?: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const onFile = async (file: File) => {
    setBusy(true)
    try {
      await saveProofPhoto(arc, commitment, date, await shrink(file))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        onClick={() => inputRef.current?.click()}
        disabled={disabled || busy}
        className="press text-fg shrink-0 rounded-full bg-white/[0.1] px-3.5 py-1.5 text-[13.5px] font-medium disabled:opacity-35"
      >
        {busy ? 'Saving…' : '📷 Proof'}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void onFile(file)
        }}
      />
    </>
  )
}

/** The proof photo for a task on a day, if there is one. */
export function ProofThumb({ commitmentId, date, size = 36 }: { commitmentId: string; date: ISODate; size?: number }) {
  const photo = useLiveQuery(() => db.photos.get(proofPhotoId(commitmentId, date)), [commitmentId, date])
  const url = useMemo(() => (photo ? URL.createObjectURL(photo.blob) : null), [photo])
  const previous = useRef<string | null>(null)

  // Free the old image when a new proof replaces it.
  useEffect(() => {
    const old = previous.current
    previous.current = url
    if (old && old !== url) URL.revokeObjectURL(old)
  }, [url])

  if (!url) return null
  return (
    <img
      src={url}
      alt=""
      className="shrink-0 rounded-[10px] object-cover ring-1 ring-white/15"
      style={{ width: size, height: size }}
    />
  )
}
