import { withMoonrakerToken } from '@/services/moonraker'
import { useMoonrakerStore } from '@/stores/moonraker'

/**
 * Saves a file from the printer through the browser's own download handling,
 * so a large one is written to disk as it arrives rather than held in memory.
 *
 * A download cannot send a header, and its URL stays in the browser's download
 * list, so a logged-in session uses Moonraker's single-use token instead of the
 * access token.
 */
export function useMoonrakerDownload() {
  const moonraker = useMoonrakerStore()

  async function downloadUrl(fileUrl: string): Promise<string> {
    try {
      const token = await moonraker.rpcCall('access.oneshot_token')
      return withMoonrakerToken(fileUrl, 'token', token)
    } catch {
      return fileUrl
    }
  }

  async function download(fileUrl: string, name: string): Promise<void> {
    const link = document.createElement('a')
    link.href = moonraker.hasSession ? await downloadUrl(fileUrl) : fileUrl
    link.download = name
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  /** For a real download link: it is left alone unless it would be refused. */
  function onDownloadClick(event: MouseEvent, fileUrl: string | null, name: string): void {
    if (!fileUrl || !moonraker.hasSession) return
    event.preventDefault()
    void download(fileUrl, name)
  }

  return { download, onDownloadClick }
}
