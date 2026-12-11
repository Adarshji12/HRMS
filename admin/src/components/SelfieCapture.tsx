/* Selfie capture — opens the camera, shows a live preview, takes one photo and hands it back as a
 * small JPEG data URL. Used when a branch asks for a selfie at punch-in. Nothing is stored here;
 * the caller sends it with the punch. */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
// The dialog's backdrop and panel styles live here; the attendance page does not load them on its own.
import '../styles/crm.css'
import { Dialog } from '../pages/crm/parts'

const MAX_SIDE = 720

export default function SelfieCapture({ onDone, onCancel }: { onDone: (dataUrl: string) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const [shot, setShot] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [cameras, setCameras] = useState<Array<{ id: string; label: string }>>([])
  const [cameraId, setCameraId] = useState('')

  function stop() {
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
  }

  async function start(deviceId = cameraId) {
    setError(null)
    setReady(false)
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot open the camera. Use a device with a camera and a secure (https) connection.')
      return
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }), width: { ideal: 960 }, height: { ideal: 960 } }, audio: false })
      stream.current = s
      if (video.current) {
        video.current.srcObject = s
        await video.current.play().catch(() => undefined)
        setReady(true)
        // Labels are only readable once the camera has been allowed. A laptop with a virtual camera
        // (OBS, vendor "camera off" drivers…) may have handed us the wrong one, so let the person switch.
        const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
        setCameras(all.map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` })))
        const active = s.getVideoTracks()[0]?.getSettings().deviceId
        if (active) setCameraId(active)
      }
    } catch {
      setError('The camera could not be opened. Allow camera access for this site in your browser and try again.')
    }
  }

  useEffect(() => {
    void start()
    return stop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function capture() {
    const v = video.current
    if (!v || !v.videoWidth) return
    const scale = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(v.videoWidth * scale)
    canvas.height = Math.round(v.videoHeight * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    // The preview is mirrored like a mirror; the saved photo is the true image.
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
    // A covered lens, a closed privacy shutter or a camera switched off in Windows still "works" but returns a
    // black frame. Refuse that rather than saving it as the employee's selfie.
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let dark = 0
    let total = 0
    for (let i = 0; i < px.length; i += 16) {
      total += 1
      if (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114 < 16) dark += 1
    }
    if (total > 0 && dark / total > 0.9) {
      setError('The camera is sending a black picture. Open the camera shutter, switch the camera on (Windows Settings → Privacy → Camera), close any other app using it, then try again.')
      return
    }
    setShot(canvas.toDataURL('image/jpeg', 0.72))
    stop()
  }

  function retake() {
    setShot(null)
    void start()
  }

  // Drawn on the page body, outside the attendance card, so no ancestor can clip or offset it.
  return createPortal(
    <div className="crm">
    <Dialog
      title="Take a selfie to punch in"
      onClose={() => { stop(); onCancel() }}
      footer={
        shot ? (
          <>
            <button type="button" className="btn" onClick={retake}>Retake</button>
            <button type="button" className="btn btn-primary" onClick={() => onDone(shot)}>Use this photo</button>
          </>
        ) : (
          <>
            <button type="button" className="btn" onClick={() => { stop(); onCancel() }}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={capture} disabled={!ready}>Capture</button>
          </>
        )
      }
    >
      <div style={{ display: 'grid', gap: 10, justifyItems: 'center' }}>
        {error && <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>{error}</p>}
        {!shot && cameras.length > 1 && (
          <label className="muted-sm" style={{ display: 'grid', gap: 4, width: '100%', maxWidth: 360 }}>
            Camera
            <select value={cameraId} onChange={(e) => { stop(); setCameraId(e.target.value); void start(e.target.value) }}>
              {cameras.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        )}
        <div style={{ width: '100%', maxWidth: 360, aspectRatio: '1 / 1', borderRadius: 14, overflow: 'hidden', background: '#0b1220' }}>
          {shot ? (
            <img src={shot} alt="Your selfie" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <video ref={video} playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }} />
          )}
        </div>
        <p className="muted-sm" style={{ margin: 0, textAlign: 'center' }}>
          {shot ? 'Happy with it? Your location is checked against your site next.' : 'Face the camera, then press Capture.'}
        </p>
      </div>
    </Dialog>
    </div>,
    document.body,
  )
}
