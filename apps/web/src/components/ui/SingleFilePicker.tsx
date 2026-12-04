import { useEffect, useState } from 'react'
import { MediaPicker, releaseMedia, type MediaItem } from '@munlink/ui'
import { usePickerLabels } from '@/lib/pickerLabels'

/** MediaPicker for forms that keep a single `File | null` in state. */
export default function SingleFilePicker({ label, file, onChange, accept = 'image/jpeg,image/png,image/webp', hint, required }: {
  label: string
  file: File | null
  onChange: (file: File | null) => void
  accept?: string
  hint?: string
  required?: boolean
}) {
  const labels = usePickerLabels()
  const [items, setItems] = useState<MediaItem[]>([])

  // Clear the preview when the parent resets the field.
  useEffect(() => {
    if (!file && items.length) { releaseMedia(items); setItems([]) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file])

  return (
    <MediaPicker
      items={items}
      onChange={(next) => {
        setItems(next)
        const first = next[0]
        onChange(first && first.kind === 'new' ? first.file : null)
      }}
      max={1}
      accept={accept}
      label={required ? <>{label} <span className="text-red-700">*</span></> : label}
      hint={hint}
      labels={labels}
    />
  )
}
