import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Platform } from '@app/platform/platform'
import { useAppSelector } from '@app/store/hooks'
import { selectSettings } from '@app/store/settingsSlice'
import { Button } from '@app/ui/button'
import { Hint, shortcutLabel } from '@app/ui/Hint'
import { type RowMessage, SettingRow } from '@app/ui/SettingRow'
import { heldModifiers, type PressProblem, readPress } from './hotkeyPress'

const alertOf = (text: string): RowMessage => ({ text, role: 'alert', tone: 'destructive' })

function problemText(hotkey: string, problem: PressProblem): string {
  const label = shortcutLabel(hotkey)
  if (problem === 'windows') return `Windows uses ${label}. Try another.`
  if (problem === 'own') return `OpenVatra uses ${label} itself. Try another.`
  if (problem === 'character') return `${label} types a character on this keyboard. Try another.`
  return 'Use two of Ctrl, Alt and Shift with a letter, a digit, Space or F1 to F11.'
}

/** The shortcut that shows and hides the window from any app. Main keeps a new one only when it works. */
export function SummonHotkey({
  set,
  pause
}: {
  set: NonNullable<Platform['setSummonHotkey']>
  pause: NonNullable<Platform['pauseSummonHotkey']>
}): React.JSX.Element {
  const saved = useAppSelector(selectSettings).summonHotkey
  const [message, setMessage] = useState<RowMessage>()
  const [recording, setRecording] = useState(false)
  /** The modifiers down while recording. */
  const [held, setHeld] = useState<string[]>([])
  const button = useRef<HTMLButtonElement>(null)
  const ids = { label: useId(), button: useId(), hint: useId() }
  // Only the last call's answer is about what the row shows now.
  const latest = useRef(0)

  const attempt = useCallback(
    (hotkey: string | null): void => {
      const call = ++latest.current
      const answer = (next?: RowMessage): void => {
        if (call === latest.current) setMessage(next)
      }
      set(hotkey).then(
        (works) =>
          answer(
            works || hotkey === null
              ? undefined
              : alertOf(`${shortcutLabel(hotkey)} is already used by another app`)
          ),
        () => answer(alertOf("Couldn't save the setting. Try again."))
      )
    },
    [set]
  )

  // The saved one may have been taken when the app started: trying it again tells.
  const atOpen = useRef(saved)
  useEffect(() => {
    if (atOpen.current !== null) attempt(atOpen.current)
  }, [attempt])

  // The shortcut in use would hide the window instead of arriving here.
  useEffect(() => {
    if (!recording) return
    pause(true).catch(() => undefined)
    return () => void pause(false).catch(() => undefined)
  }, [recording, pause])

  function start(): void {
    // An answer still on its way is about the choice before.
    latest.current++
    setMessage(undefined)
    setHeld([])
    setRecording(true)
  }

  /** Windows gives a shortcut that another app has to that app alone: here only its modifiers come and go. */
  function noticeMissing(): void {
    if (held.length > 1) setMessage(alertOf('No key arrived. Another app may already use that shortcut.'))
  }

  function onKeyDown(event: React.KeyboardEvent): void {
    if (!recording) return
    const press = event.nativeEvent
    const modifiers = heldModifiers(press)
    if (press.key === 'Tab' && !modifiers.includes('Control') && !modifiers.includes('Alt')) return
    // Neither the button, Settings nor the app's shortcuts may act on it.
    event.preventDefault()
    event.stopPropagation()
    if (press.repeat) return
    if (press.key === 'Escape') {
      setMessage(undefined)
      setRecording(false)
      return
    }
    const read = readPress(press)
    if (!read) {
      setHeld(modifiers)
      return
    }
    setHeld([])
    if (read.problem) {
      setMessage(alertOf(problemText(read.hotkey, read.problem)))
      return
    }
    setMessage(undefined)
    setRecording(false)
    attempt(read.hotkey)
  }

  function onKeyUp(): void {
    if (!recording || held.length === 0) return
    noticeMissing()
    setHeld([])
  }

  function onBlur(): void {
    if (!recording) return
    noticeMissing()
    setRecording(false)
  }

  return (
    <SettingRow
      label="Show OpenVatra"
      hint="Shows or hides the window from any app"
      labelId={ids.label}
      hintId={ids.hint}
      message={message}
    >
      {/* The box is one control to the eye; the two buttons lie side by side in it, as one can't hold the other. */}
      <div className="flex h-7 items-center overflow-hidden rounded-[min(var(--radius-md),12px)] border border-border bg-background dark:bg-border/30">
        <Button
          ref={button}
          id={ids.button}
          variant="ghost"
          size="sm"
          className="h-full rounded-none border-0"
          aria-labelledby={`${ids.label} ${ids.button}`}
          aria-describedby={ids.hint}
          onClick={() => {
            if (!recording) start()
          }}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onBlur={onBlur}
        >
          {recording
            ? held.length > 0
              ? `${shortcutLabel(held.join('+'))}+…`
              : 'Press the keys…'
            : saved !== null
              ? shortcutLabel(saved)
              : 'Set shortcut'}
        </Button>
        {saved !== null && !recording && (
          <Hint label="Turn off">
            <Button
              variant="ghost"
              size="icon-sm"
              className="h-full rounded-none border-0"
              aria-label="Turn off the shortcut"
              onClick={() => {
                // This button goes with the shortcut.
                button.current?.focus()
                setMessage(undefined)
                attempt(null)
              }}
            >
              <X aria-hidden className="size-3.5" />
            </Button>
          </Hint>
        )}
      </div>
    </SettingRow>
  )
}
