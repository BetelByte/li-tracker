import type { ScanStatus } from '../shared'

export const canStop = (s?: ScanStatus) => !!s?.jobId && s.running && s.phase !== 'saving'
export const canRetry = (s?: ScanStatus) => !!s?.jobId && !s.running && (s.outcome === 'stopped' || s.outcome === 'timeout' || s.outcome === 'error')
export type ScanIntent = 'stop' | 'retry'

/** The state snapshot establishes both the active chat and the backend runtime.
 * An event can advance that snapshot, but cannot switch its runtime. */
export class ScanFeed {
  current?: ScanStatus
  private runtime?: string
  private retired = new Set<string>()
  private latest = new Map<string,number>() // Only order information survives a chat switch.
  private ready = false
  private checking?: string
  changeChat() { this.current = undefined; this.ready = false; this.checking = undefined }
  update(status: ScanStatus | null | undefined, snapshot: boolean): 'accepted' | 'ignored' | 'refresh' {
    if (!snapshot && !this.ready) return 'ignored'
    if (!status) {
      if (!snapshot) return 'ignored'
      this.ready = true
      // A legacy backend has no scan field. Keep any status it has pushed.
      if (status === null) this.current = undefined
      return 'accepted'
    }
    const id = status.runtimeId
    if (id && this.retired.has(id)) return 'ignored'
    if (id !== this.runtime) {
      if (!id || !snapshot) {
        if (!id || this.checking === id) return 'ignored'
        this.checking = id; return 'refresh'
      }
      if (this.runtime) this.retired.add(this.runtime)
      this.runtime = id; this.current = undefined; this.latest.clear()
    }
    const prev = this.current
    const latest = this.latest.get(status.chatId)
    if (latest !== undefined && status.seq !== undefined && (status.seq < latest || (!snapshot && status.seq === latest))) return 'ignored'
    // Defend terminal jobs even if a delayed event has no usable sequence.
    if (prev && !prev.running && status.running && (prev.jobId ? prev.jobId === status.jobId : prev.startedAt > 0 && prev.startedAt === status.startedAt)) return 'ignored'
    if (!id && prev && status.startedAt < prev.startedAt) return 'ignored'
    if (id && status.seq !== undefined) this.latest.set(status.chatId,status.seq)
    this.ready = true; this.checking = undefined; this.current = status
    return 'accepted'
  }
}
