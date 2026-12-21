/* Save, share and print for documents the app shows (letters, payslips, Form 16, receipts, documents).
 * In the Android app a WebView cannot download a blob or run window.print(), so files go through the
 * phone's share sheet and printing through Android's own print screen (printers and "Save as PDF").
 * In a browser the normal download and print are used. */
import { Capacitor, registerPlugin } from '@capacitor/core'

const native = () => Capacitor.isNativePlatform()
const HtmlPrint = registerPlugin<{ print(o: { html: string; name: string }): Promise<void> }>('HtmlPrint')

const safeName = (name: string) => name.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 120) || 'document'

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(new Error('Could not read the file'))
    r.readAsDataURL(blob)
  })
}

/** Writes the file to the app's cache and opens the share sheet (Drive, WhatsApp, Files, email…). */
async function shareNative(blob: Blob, name: string, title?: string) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
  const { uri } = await Filesystem.writeFile({ path: safeName(name), data: await blobToBase64(blob), directory: Directory.Cache })
  try { await Share.share({ title: title ?? name, files: [uri] }) }
  catch (e) { if (!/cancel/i.test(String((e as Error)?.message ?? e))) throw e }
}

/** Save a file: browser download, or the share sheet in the app (choose Files / Drive to keep it). */
export async function saveBlob(blob: Blob, name: string) {
  if (native()) return shareNative(blob, name)
  const u = URL.createObjectURL(blob)
  const a = document.createElement('a'); a.href = u; a.download = safeName(name)
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(u), 60_000)
}

/** Share a file to another app; in a browser, the Web Share API when it takes files, else a download. */
export async function shareBlob(blob: Blob, name: string, title?: string) {
  if (native()) return shareNative(blob, name, title)
  const file = new File([blob], safeName(name), { type: blob.type })
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title: title ?? name }) } catch { /* cancelled */ }
  } else await saveBlob(blob, name)
}

/** Save from an object URL (e.g. one made by fetchBlobUrl). */
export async function saveUrl(url: string, name: string) {
  return saveBlob(await (await fetch(url)).blob(), name)
}

/** Print an HTML document: Android print screen in the app, the browser's print elsewhere. */
export async function printHtml(html: string, name: string, frame?: HTMLIFrameElement | null) {
  if (native()) return HtmlPrint.print({ html, name })
  if (frame?.contentWindow) { frame.contentWindow.print(); return }
  const f = document.createElement('iframe')
  f.style.position = 'fixed'; f.style.width = '0'; f.style.height = '0'; f.style.border = '0'
  f.srcdoc = html
  f.onload = () => { f.contentWindow?.print(); setTimeout(() => f.remove(), 60_000) }
  document.body.appendChild(f)
}
