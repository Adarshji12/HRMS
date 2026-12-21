/* Selfie for punch-in, for branches that ask for one (same rules as desktop SelfieCapture).
 * Live camera preview when the browser allows it (https or localhost, or the Android app);
 * otherwise the phone's own camera through a file input. Always hands back a small JPEG data URL. */
import { useEffect, useRef, useState } from 'react'
import { useBackClose } from '../../back'
import { createPortal } from 'react-dom'
import { Btn } from '../../kit'

const MAX_SIDE = 720

/** Draws a frame onto a downscaled canvas; refuses an all-black frame (covered lens, camera off). */
function toJpeg(src: CanvasImageSource, w: number, h: number): { url: string } | { error: string } {
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) return { error: 'This device could not process the photo. Try again.' }
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height)
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  let dark = 0, total = 0
  for (let i = 0; i < px.length; i += 16) { total += 1; if (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114 < 16) dark += 1 }
  if (total > 0 && dark / total > 0.9) return { error: 'The camera is sending a black picture. Uncover the camera, close any other app using it, then try again.' }
  return { url: canvas.toDataURL('image/jpeg', 0.72) }
}

export default function Selfie({ onDone, onCancel }: { onDone: (dataUrl: string) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const live = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && window.isSecureContext
  const [shot, setShot] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [useFile, setUseFile] = useState(!live)

  useBackClose(onCancel)
  const gone = useRef(false) // closed while the camera was still opening
  const stop = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setReady(false) }

  async function start() {
    setError(null); setReady(false)
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 960 } }, audio: false })
      if (gone.current) { s.getTracks().forEach((t) => t.stop()); return }
      stream.current = s
      if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => undefined); setReady(true) }
    } catch {
      if (gone.current) return
      setError('The camera could not be opened. Allow camera access for this app, or take the photo with the phone camera below.')
      setUseFile(true)
    }
  }

  useEffect(() => {
    gone.current = false
    if (live) void start()
    return () => { gone.current = true; stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function capture() {
    const v = video.current
    if (!v || !v.videoWidth) return
    const r = toJpeg(v, v.videoWidth, v.videoHeight)
    if ('error' in r) { setError(r.error); return }
    setError(null); setShot(r.url); stop()
  }

  function picked(f: File | undefined) {
    if (!f) return
    const url = URL.createObjectURL(f)
    const img = new Image()
    img.onload = () => {
      const r = toJpeg(img, img.naturalWidth, img.naturalHeight)
      URL.revokeObjectURL(url)
      if ('error' in r) { setError(r.error); return }
      setError(null); setShot(r.url)
    }
    img.onerror = () => { URL.revokeObjectURL(url); setError('That photo could not be read. Take it again.') }
    img.src = url
  }

  function retake() {
    setShot(null); setError(null)
    if (file.current) file.current.value = ''
    if (!useFile) void start()
  }

  const close = () => { stop(); onCancel() }

  // On the page body, so no card or scroll container can clip or offset the sheet.
  // Not closed by a tap on the backdrop: a stray tap would otherwise cancel the punch.
  return createPortal(
    <div className="scrim">
      <div className="sheet" role="dialog" aria-label="Take a selfie to punch in">
      <div className="sheet-head"><b>Take a selfie to punch in</b><button className="link" onClick={close}>Close</button></div>
      <div className="at-selfie">
        {error && <div className="err">{error}</div>}
        <div className="at-selfie-frame">
          {shot ? <img src={shot} alt="Your selfie" />
            : !useFile ? <video ref={video} playsInline muted />
              : <button type="button" className="at-selfie-open" onClick={() => file.current?.click()}>Tap to open the camera</button>}
        </div>
        <input ref={file} type="file" accept="image/*" capture="user" hidden onChange={(e) => picked(e.target.files?.[0])} />
        <div className="two">
          {shot ? (
            <>
              <Btn onClick={retake}>Retake</Btn>
              <Btn kind="primary" onClick={() => onDone(shot)}>Use this photo</Btn>
            </>
          ) : (
            <>
              <Btn onClick={close}>Cancel</Btn>
              {useFile
                ? <Btn kind="primary" onClick={() => file.current?.click()}>Open camera</Btn>
                : <Btn kind="primary" disabled={!ready} onClick={capture}>Capture</Btn>}
            </>
          )}
        </div>
      </div>
      </div>
    </div>,
    document.body,
  )
}
