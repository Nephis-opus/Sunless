import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { sanitizeA2UIUrl, surfaceToMarkdown, type A2UIActionSpec, type A2UISurfaceModel } from '../../../shared/a2ui'

export interface A2UISubmissionRecord {
  actionId: string
  actionLabel: string
  data: Record<string, unknown>
  submittedAt: number
}

export interface A2UIContextValue {
  roomId: string
  disabled?: boolean
  triggerAction: (
    surfaceKey: string,
    model: A2UISurfaceModel,
    action: A2UIActionSpec,
    data: Record<string, unknown>,
  ) => void
  getSubmission: (surfaceKey: string) => A2UISubmissionRecord | null
  clearSubmission: (surfaceKey: string) => void
  say?: (msg: string) => void
}

const A2UICtx = createContext<A2UIContextValue | null>(null)

function storageKey(roomId: string, surfaceKey: string) {
  return `singularity:a2ui:${roomId}:${surfaceKey}`
}

export function A2UIProvider({
  roomId,
  disabled = false,
  onAgentMessage,
  onAppAction,
  say,
  children,
}: {
  roomId: string
  disabled?: boolean
  onAgentMessage: (text: string) => void
  onAppAction?: (action: A2UIActionSpec, data: Record<string, unknown>) => boolean | void
  say?: (msg: string) => void
  children: ReactNode
}) {
  const getSubmission = useCallback(
    (surfaceKey: string): A2UISubmissionRecord | null => {
      try {
        const raw = localStorage.getItem(storageKey(roomId, surfaceKey))
        if (!raw) return null
        return JSON.parse(raw) as A2UISubmissionRecord
      } catch {
        return null
      }
    },
    [roomId],
  )

  const clearSubmission = useCallback(
    (surfaceKey: string) => {
      try {
        localStorage.removeItem(storageKey(roomId, surfaceKey))
      } catch {}
    },
    [roomId],
  )

  const triggerAction = useCallback(
    (surfaceKey: string, model: A2UISurfaceModel, action: A2UIActionSpec, data: Record<string, unknown>) => {
      if (disabled) return
      const kind = action.kind ?? 'agent'

      // Sanctioned App Actions
      if (kind === 'app') {
        if (action.id === 'copy') {
          const text = action.copyText ?? surfaceToMarkdown(model, data, action.label)
          void navigator.clipboard.writeText(text)
          say?.('Copied to clipboard')
          return
        }
        if (action.id === 'open-url') {
          const safe = sanitizeA2UIUrl(action.href)
          if (safe) window.open(safe, '_blank', 'noopener,noreferrer')
          else say?.('Blocked unsafe URL')
          return
        }
        if (action.id === 'toast') {
          say?.(action.label || 'Done')
          return
        }
        if (onAppAction?.(action, data)) return
        say?.(`Action "${action.label || action.id}" completed`)
        return
      }

      // Agent Action -> Persist submission & send clean human-readable turn back to Room
      const mergedData = action.payload ? { ...data, ...action.payload } : data
      const rec: A2UISubmissionRecord = {
        actionId: action.id,
        actionLabel: action.label || action.id,
        data: mergedData,
        submittedAt: Date.now(),
      }
      try {
        localStorage.setItem(storageKey(roomId, surfaceKey), JSON.stringify(rec))
      } catch {}

      const includeState = action.includeState !== false
      const summary = includeState
        ? surfaceToMarkdown(model, mergedData, action.label || action.id)
        : `**${action.label || action.id}**`
      onAgentMessage(summary)
    },
    [roomId, disabled, onAgentMessage, onAppAction, say],
  )

  const value = useMemo<A2UIContextValue>(
    () => ({ roomId, disabled, triggerAction, getSubmission, clearSubmission, say }),
    [roomId, disabled, triggerAction, getSubmission, clearSubmission, say],
  )

  return <A2UICtx.Provider value={value}>{children}</A2UICtx.Provider>
}

export function useA2UI() {
  return useContext(A2UICtx)
}
