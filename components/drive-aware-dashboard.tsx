'use client'

import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bike,
  AudioLines,
  Camera,
  CarFront,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Eye,
  FileVideo2,
  Gauge,
  HeartPulse,
  LayoutDashboard,
  LoaderCircle,
  Map,
  Menu,
  MicOff,
  MoreHorizontal,
  Pause,
  Play,
  Radio,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SachetSafetyToolkit } from '@/components/sachet-safety-toolkit'

type DetectorState = 'idle' | 'loading' | 'active' | 'error'
type InputMode = 'camera' | 'video'
type EventItem = { id: number | string; label: string; detail: string; time: string; severity: 'info' | 'warning' }
type Metrics = { ear: number; mar: number; eyesClosed: boolean; yawning: boolean; faceOffset: number }

const EMPTY_METRICS: Metrics = { ear: 0, mar: 0, eyesClosed: false, yawning: false, faceOffset: 0 }
function getClientKey() {
  const storageKey = 'driveaware-client-key'
  const existing = window.sessionStorage.getItem(storageKey)
  if (existing) return existing
  const key = window.crypto.randomUUID()
  window.sessionStorage.setItem(storageKey, key)
  return key
}

function scoreRisk(metrics: Metrics, hasFace: boolean) {
  if (!hasFace) return null
  const fatigue = Math.min(100, (metrics.eyesClosed ? 75 : 0) + (metrics.yawning ? 25 : 0))
  const distraction = Math.min(100, Math.max(0, (Math.abs(metrics.faceOffset) - 0.12) * 250))
  return Math.round(Math.max(fatigue, distraction))
}

function timeLabel() {
  return new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date())
}

export function DriveAwareDashboard() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const audioRef = useRef<AudioContext | null>(null)
  const clientKeyRef = useRef<string | null>(null)
  const sessionIdRef = useRef<string | null>(null)
  const frameRef = useRef<number | null>(null)
  const analysisActiveRef = useRef(false)
  const lastEventRef = useRef('')
  const [mode, setMode] = useState<InputMode>('camera')
  const [detector, setDetector] = useState<DetectorState>('idle')
  const [hasFace, setHasFace] = useState(false)
  const [metrics, setMetrics] = useState(EMPTY_METRICS)
  const metricsRef = useRef(EMPTY_METRICS)
  const [events, setEvents] = useState<EventItem[]>([])
  const liveEventsRef = useRef<EventItem[]>([])
  const [historyMode, setHistoryMode] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [sessionStarted, setSessionStarted] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [paused, setPaused] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [rearCamera, setRearCamera] = useState(false)
  const [navOpen, setNavOpen] = useState(false)
  const [activeTab, setActiveTab] = useState('Overview')
  const [soundOn, setSoundOn] = useState(true)

  const prepareAlerts = useCallback(() => {
    if (typeof window === 'undefined' || !('AudioContext' in window)) return
    audioRef.current ??= new AudioContext()
    void audioRef.current.resume()
  }, [])
  const toggleAlerts = useCallback(() => {
    try {
      prepareAlerts()
    } catch {
      // Keep the alert preference toggle usable even when audio is unavailable.
    }
    setSoundOn((current) => !current)
  }, [prepareAlerts])

  const addEvent = useCallback((label: string, detail: string, severity: EventItem['severity']) => {
    if (lastEventRef.current === label) return
    lastEventRef.current = label
    const nextEvent = { id: Date.now(), label, detail, time: timeLabel(), severity }
    liveEventsRef.current = [nextEvent, ...liveEventsRef.current].slice(0, 8)
    setEvents((current) => historyMode ? current : [nextEvent, ...current].slice(0, 8))
    const sessionId = sessionIdRef.current
    const clientKey = clientKeyRef.current
    if (sessionId && clientKey) {
      void fetch(`/api/sessions/${sessionId}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-DriveAware-Client': clientKey },
        body: JSON.stringify({
          event_type: label,
          detail,
          severity,
          metrics: { ear: metricsRef.current.ear, mar: metricsRef.current.mar, face_offset: metricsRef.current.faceOffset },
        }),
      }).catch(() => setErrorMessage('Could not save this safety event to the database.'))
    }
    if (soundOn && severity === 'warning' && typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate([110, 45, 110])
    if (soundOn && audioRef.current) {
      const oscillator = audioRef.current.createOscillator()
      const gain = audioRef.current.createGain()
      oscillator.frequency.value = severity === 'warning' ? 740 : 520
      gain.gain.setValueAtTime(0.04, audioRef.current.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, audioRef.current.currentTime + 0.16)
      oscillator.connect(gain)
      gain.connect(audioRef.current.destination)
      oscillator.start()
      oscillator.stop(audioRef.current.currentTime + 0.16)
    }
  }, [historyMode, soundOn])

  const stopSession = useCallback(() => {
    analysisActiveRef.current = false
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    const sessionId = sessionIdRef.current
    const clientKey = clientKeyRef.current
    sessionIdRef.current = null
    if (sessionId && clientKey) {
      void fetch(`/api/sessions/${sessionId}/end`, { method: 'PATCH', headers: { 'X-DriveAware-Client': clientKey } }).catch(() => setErrorMessage('Session could not be marked complete in the database.'))
    }
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = null
    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.srcObject = null
      videoRef.current.removeAttribute('src')
      videoRef.current.load()
    }
    setDetector('idle')
    setHasFace(false)
    metricsRef.current = EMPTY_METRICS
    setMetrics(EMPTY_METRICS)
    setSessionStarted(null)
    setElapsed(0)
    setPaused(false)
    lastEventRef.current = ''
  }, [])

  useEffect(() => () => {
    analysisActiveRef.current = false
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    if (sessionIdRef.current && clientKeyRef.current) {
      void fetch(`/api/sessions/${sessionIdRef.current}/end`, { method: 'PATCH', headers: { 'X-DriveAware-Client': clientKeyRef.current, 'Content-Type': 'application/json' }, keepalive: true }).catch(() => undefined)
    }
    streamRef.current?.getTracks().forEach((track) => track.stop())
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    audioRef.current?.close()
  }, [])

  useEffect(() => {
    if (!sessionStarted || paused) return
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - sessionStarted) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [sessionStarted, paused])

  const beginDetection = useCallback(async (video: HTMLVideoElement, source: InputMode) => {
    setDetector('loading')
    setErrorMessage('')
    try {
      const healthResponse = await fetch('/api/health')
      if (!healthResponse.ok) throw new Error('The Python API is unavailable. Start the FastAPI service and retry.')
      const health = await healthResponse.json() as { face_model_ready?: boolean }
      if (!health.face_model_ready) throw new Error('The Python Face Landmarker model is not ready yet. Retry once the service finishes loading.')
      const clientKey = getClientKey()
      clientKeyRef.current = clientKey
      const sessionResponse = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-DriveAware-Client': clientKey },
        body: JSON.stringify({ source: source === 'camera' ? 'webcam' : 'video' }),
      })
      if (!sessionResponse.ok) throw new Error('Could not save a new monitoring session to PostgreSQL.')
      const session = await sessionResponse.json() as { id: string }
      sessionIdRef.current = session.id
      setSessionStarted(Date.now())
      setDetector('active')
      analysisActiveRef.current = true

      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d', { alpha: false })
      if (!context) throw new Error('This browser cannot prepare camera frames for local analysis.')
      let lastDetection = 0
      let requestPending = false
      const detect = (now: number) => {
        if (!analysisActiveRef.current) return
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !video.paused && !requestPending && now - lastDetection > 450) {
          lastDetection = now
          requestPending = true
          const scale = Math.min(1, 640 / video.videoWidth)
          canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
          canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
          context.drawImage(video, 0, 0, canvas.width, canvas.height)
          canvas.toBlob(async (blob) => {
            if (!blob || !analysisActiveRef.current) {
              requestPending = false
              return
            }
            try {
              const form = new FormData()
              form.append('frame', blob, 'frame.jpg')
              const response = await fetch('/api/analyze/frame', { method: 'POST', body: form })
              if (!response.ok) throw new Error('Python frame analysis failed. Check the backend service and retry.')
              const result = await response.json() as { face_detected: boolean; ear: number | null; mar: number | null; eyes_closed: boolean; yawning: boolean; face_offset: number | null }
              if (analysisActiveRef.current) {
                if (result.face_detected && result.ear !== null && result.mar !== null && result.face_offset !== null) {
                  const nextMetrics = { ear: result.ear, mar: result.mar, eyesClosed: result.eyes_closed, yawning: result.yawning, faceOffset: result.face_offset }
                  metricsRef.current = nextMetrics
                  setHasFace(true)
                  setMetrics(nextMetrics)
                  if (nextMetrics.eyesClosed) addEvent('Eyes closed', `EAR ${nextMetrics.ear} · threshold 0.19`, 'warning')
                  else if (nextMetrics.yawning) addEvent('Possible yawn', `MAR ${nextMetrics.mar} · threshold 0.58`, 'info')
                  else if (Math.abs(nextMetrics.faceOffset) > 0.34) addEvent('Head offset', `Face center ${Math.round((0.5 + nextMetrics.faceOffset) * 100)}% · heuristic`, 'info')
                  else lastEventRef.current = ''
                } else {
                  metricsRef.current = EMPTY_METRICS
                  setHasFace(false)
                  setMetrics(EMPTY_METRICS)
                }
              }
            } catch (error) {
              if (analysisActiveRef.current) {
                analysisActiveRef.current = false
                setDetector('error')
                setErrorMessage(error instanceof Error ? error.message : 'The Python vision service stopped responding.')
                streamRef.current?.getTracks().forEach((track) => track.stop())
                streamRef.current = null
              }
            } finally {
              requestPending = false
            }
          }, 'image/jpeg', 0.68)
        }
        if (analysisActiveRef.current) frameRef.current = requestAnimationFrame(detect)
      }
      frameRef.current = requestAnimationFrame(detect)
    } catch (error) {
      analysisActiveRef.current = false
      setDetector('error')
      setErrorMessage(error instanceof Error ? error.message : 'Could not start the Python vision service.')
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      if (sessionIdRef.current && clientKeyRef.current) {
        void fetch(`/api/sessions/${sessionIdRef.current}/end`, { method: 'PATCH', headers: { 'X-DriveAware-Client': clientKeyRef.current } }).catch(() => undefined)
        sessionIdRef.current = null
      }
    }
  }, [addEvent])

  const startCamera = useCallback(async () => {
    prepareAlerts()
    if (!navigator.mediaDevices?.getUserMedia) {
      setDetector('error')
      setErrorMessage('Camera access is unavailable. Open this page on localhost or HTTPS and check browser permissions.')
      return
    }
    setMode('camera')
    setDetector('loading')
    setErrorMessage('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: rearCamera ? 'environment' : 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      streamRef.current = stream
      const video = videoRef.current
      if (!video) return
      video.srcObject = stream
      await video.play()
      await beginDetection(video, 'camera')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Camera permission was not granted'
      setDetector('error')
      setErrorMessage(message.includes('NotAllowed') ? 'Camera permission was denied. Allow camera access in your browser settings, then retry.' : `Camera could not start: ${message}`)
    }
  }, [beginDetection, prepareAlerts, rearCamera])

  const startVideo = useCallback(async (file: File) => {
    prepareAlerts()
    stopSession()
    setMode('video')
    setDetector('loading')
    setErrorMessage('')
    const video = videoRef.current
    if (!video) return
    objectUrlRef.current = URL.createObjectURL(file)
    video.src = objectUrlRef.current
    video.onended = () => stopSession()
    try {
      await video.play()
      await beginDetection(video, 'video')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Video could not play'
      setDetector('error')
      setErrorMessage(`Video could not start: ${message}`)
    }
  }, [beginDetection, prepareAlerts, stopSession])

  const risk = scoreRisk(metrics, hasFace)
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0')
  const ss = String(elapsed % 60).padStart(2, '0')
  const riskLabel = risk === null ? 'Awaiting data' : risk < 30 ? 'Low exposure' : risk < 65 ? 'Elevated' : 'High exposure'

  const loadEventHistory = async () => {
    setHistoryLoading(true)
    setErrorMessage('')
    try {
      const clientKey = clientKeyRef.current ?? getClientKey()
      clientKeyRef.current = clientKey
      const headers = { 'X-DriveAware-Client': clientKey }
      const sessionsResponse = await fetch('/api/sessions?limit=10', { headers })
      if (!sessionsResponse.ok) throw new Error('Could not load saved session history from PostgreSQL.')
      const sessions = await sessionsResponse.json() as { id: string }[]
      const sessionEvents = await Promise.all(sessions.map(async (session) => {
        const response = await fetch(`/api/sessions/${session.id}/events?limit=100`, { headers })
        if (!response.ok) throw new Error('Could not load saved safety events from PostgreSQL.')
        return await response.json() as { id: string; event_type: string; detail: string; severity: 'info' | 'warning'; observed_at: string }[]
      }))
      const history = sessionEvents.flat().map((event) => ({
        id: event.id,
        label: event.event_type,
        detail: event.detail,
        severity: event.severity,
        time: new Date(event.observed_at).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        observedAt: Date.parse(event.observed_at),
      })).sort((a, b) => b.observedAt - a.observedAt).map(({ observedAt: _observedAt, ...event }) => event)
      setEvents(history)
      setHistoryMode(true)
      setActiveTab('Safety events')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not load saved session history.')
    } finally {
      setHistoryLoading(false)
    }
  }

  return (
    <main className="app-shell">
      <aside className={`sidebar ${navOpen ? 'sidebar-open' : ''}`}>
        <a className="brand" href="#overview" aria-label="Sachet Vahan home">
          <span className="brand-mark"><CarFront /></span>
          <span className="brand-word">Sachet<span> Vahan</span><small>SAFETY INTELLIGENCE</small></span>
        </a>
        <div className="nav-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          {[
            { label: 'Overview', icon: LayoutDashboard },
            { label: 'Driver monitor', icon: Eye },
            { label: 'Road view', icon: Map },
            { label: 'Vehicle', icon: CarFront },
            { label: 'Safety events', icon: ShieldAlert, count: events.length || undefined },
          ].map(({ label, icon: Icon, count }) => <button key={label} className={`nav-item ${activeTab === label ? 'nav-active' : ''}`} onClick={() => { setActiveTab(label); setNavOpen(false) }}><Icon /><span>{label}</span>{count !== undefined && <i>{count}</i>}</button>)}
        </nav>
        <div className="sidebar-spacer" />
        <div className="privacy-card"><div className="privacy-icon"><ShieldCheck /></div><strong>Privacy by design</strong><p>Frames go to the local API for analysis. Video is never stored; only session metadata and event signals are saved.</p><span className="privacy-status"><span /> LOCAL PROCESSING</span></div>
        <button className="profile-button"><span className="profile-avatar">R</span><span className="profile-copy"><b>Research mode</b><small>Local prototype</small></span><MoreHorizontal /></button>
      </aside>

      <section className="workspace" id="overview">
        <header className="topbar">
          <button className="mobile-menu icon-button" aria-label="Open navigation" onClick={() => setNavOpen(!navOpen)}><Menu /></button>
          <div className="breadcrumb"><span>Workspace</span><span className="crumb-divider">/</span><strong>{activeTab}</strong></div>
          <div className="topbar-right"><span className="local-pill"><span />LOCAL SESSION</span><button className="icon-button help-button" aria-label="About this prototype"><CircleHelp /></button></div>
        </header>

        <div className="dashboard-content">
          <div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> SACHET VAHAN / DRIVE SAFETY PROTOTYPE</div><h1>Sachet Vahan</h1><p>Connected mobility safety &nbsp;·&nbsp; car + two-wheeler prototype</p></div><div className="heading-actions"><button className="session-select"><span className="session-dot" />{sessionStarted ? 'Session active' : 'No active session'}<ChevronDown /></button><button className="primary-button" onClick={detector === 'active' ? stopSession : startCamera} disabled={detector === 'loading'}>{detector === 'loading' ? <LoaderCircle className="spin" /> : detector === 'active' ? <Pause /> : <Play />}{detector === 'active' ? 'End session' : detector === 'loading' ? 'Starting…' : 'Start monitoring'}</button></div></div>

          <section className="status-strip" aria-label="System status"><div className="system-state"><span className={`state-indicator ${detector === 'active' ? 'state-live' : detector === 'error' ? 'state-error' : ''}`} /><span><b>{detector === 'active' ? 'Monitoring active' : detector === 'loading' ? 'Connecting to camera' : detector === 'error' ? 'Setup required' : 'System standby'}</b><small>{detector === 'active' ? 'Local Python + MediaPipe analysis running' : 'Start a session to initialize local analysis'}</small></span></div><div className="strip-divider" /><div className="strip-meta"><Radio /><span>INPUT SOURCE</span><b>{detector === 'active' ? (mode === 'camera' ? 'Live camera' : 'Video file') : 'Not connected'}</b></div><div className="strip-divider" /><div className="strip-meta"><Clock3 /><span>SESSION TIME</span><b>{sessionStarted ? `${mm}:${ss}` : '— — : — —'}</b></div><div className="strip-divider" /><div className="strip-meta"><Shield /><span>PROCESSING</span><b>Local API</b></div></section>

          <section className="sachet-hero" aria-label="Sachet Vahan intelligent mobility safety">
            <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/yg4HhKErUG_ldPZ4k6jvQCRTvxq1INghtYjPofJhl8PD28H2p2Im3XM6iZIyQ4SnqeLUmLHpOqqZEQ4zmbgLhaORbdm26akODpWyI6aS9Z5a_O7v6FBqE2EamGF_-WWbqfuWohXKRj5XRF0agz-xFRSTYhGrSlxdmjyrdfMIcj8_hwvPCcO3T7qNFxvv0UAS-yRYYabAWKF9V5liAF6Skru0hq8GyMW.jpg" alt="Night-time smart vehicle dashboard showing a 3D-style route visualization in rainy conditions" />
            <div className="sachet-hero-shade" />
            <div className="sachet-hero-content"><span className="hero-label"><span /> INTELLIGENT MOBILITY · INDIA</span><h2>Arrive safer.<br /><span>Drive with awareness.</span></h2><p>One calm co-pilot for driver wellbeing, road conditions and vehicle readiness.</p><div className="hero-tags"><span><CarFront /> LMV</span><span><Bike /> TWO-WHEELER ADD-ON</span><span><Activity /> CONTEXT-AWARE AI</span></div></div>
            <div className="hero-visual-label"><span>3D ROAD VIEW</span><small>CONCEPT VISUAL · NOT LIVE SENSOR DATA</small></div>
          </section>

          {errorMessage && <div className="error-banner" role="alert"><AlertTriangle /><span>{errorMessage}</span><button aria-label="Dismiss error" onClick={() => setErrorMessage('')}><X /></button></div>}

          <div className="main-grid">
            <section className="camera-panel panel">
              <div className="panel-heading"><div><span className="panel-kicker">01 / DRIVER MONITORING</span><h2>Driver camera</h2></div><div className="panel-heading-actions"><span className={`live-chip ${detector === 'active' ? 'live-chip-on' : ''}`}><span />{detector === 'active' ? 'LIVE' : 'STANDBY'}</span><button className="icon-button tiny-icon" aria-label="Driver camera options"><MoreHorizontal /></button></div></div>
              <div className={`camera-stage ${detector === 'active' ? 'camera-active' : ''}`}>
                <video ref={videoRef} className="camera-video" playsInline muted aria-label={mode === 'camera' ? 'Live camera view' : 'Uploaded video view'} />
                {detector !== 'active' && <div className="camera-empty"><div className="camera-empty-icon">{detector === 'loading' ? <LoaderCircle className="spin" /> : <Camera />}</div><h3>{detector === 'loading' ? 'Preparing vision model' : 'Camera feed is off'}</h3><p>{detector === 'loading' ? 'Connecting to the local Python + MediaPipe vision API.' : 'Connect a camera or choose a video file to begin real-time face landmark analysis.'}</p><div className="camera-empty-actions"><button className="primary-button" onClick={startCamera} disabled={detector === 'loading'}><Camera />Connect camera</button><button className="secondary-button" onClick={() => fileRef.current?.click()}><Upload />Choose video</button></div></div>}
                <div className="camera-corners" aria-hidden="true"><i /><i /><i /><i /></div>
                {detector === 'active' && <><div className="camera-overlay-top"><span><span className="tiny-live-dot" />{mode === 'camera' ? 'LIVE ANALYSIS' : 'VIDEO ANALYSIS'}</span><span>FACE LANDMARKS {hasFace ? '· DETECTED' : '· SEARCHING'}</span></div><div className="camera-overlay-bottom"><span><Eye />EAR&nbsp; {hasFace ? metrics.ear.toFixed(2) : '—'}</span><span><Activity />MAR&nbsp; {hasFace ? metrics.mar.toFixed(2) : '—'}</span><span>{hasFace ? 'LOCAL API ANALYSIS' : 'NO FACE DETECTED'}</span></div></>}
              </div>
              <div className="camera-controls"><div className="source-toggle" role="group" aria-label="Camera source"><button className={mode === 'camera' ? 'source-selected' : ''} onClick={() => { setMode('camera'); if (detector === 'active' && mode !== 'camera') stopSession() }}><Camera /> Webcam</button><button className={mode === 'video' ? 'source-selected' : ''} onClick={() => fileRef.current?.click()}><FileVideo2 /> Video file</button></div><input ref={fileRef} type="file" accept="video/*" className="sr-only" aria-label="Choose a video file" onChange={(event) => { const file = event.target.files?.[0]; if (file) void startVideo(file); event.currentTarget.value = '' }} /><button className="secondary-button camera-control" onClick={() => { if (detector === 'active') { const video = videoRef.current; if (video) { if (paused) void video.play(); else video.pause() }; setPaused((current) => !current) } else if (mode === 'camera') void startCamera(); else fileRef.current?.click() }} disabled={detector === 'loading'}>{paused ? <Play /> : detector === 'active' ? <Pause /> : <Zap />}{paused ? 'Resume' : detector === 'active' ? 'Pause' : 'Start'}</button><button className={`icon-button camera-control ${rearCamera ? 'control-selected' : ''}`} aria-label="Switch camera facing direction" title="Switch camera facing direction" onClick={() => { setRearCamera((value) => !value); if (detector === 'active' && mode === 'camera') stopSession() }}><ArrowUpRight /></button></div>
              <p className="camera-disclaimer"><ShieldCheck />Frames are analyzed by the local API and never saved. Events store derived signals only; this is not medical or driving advice.</p>
            </section>

            <section className="risk-panel panel"><div className="panel-heading"><div><span className="panel-kicker">02 / EXPLAINABLE SIGNALS</span><h2>Driver state</h2></div><button className="icon-button tiny-icon" aria-label="Risk model details"><CircleHelp /></button></div><div className="risk-score-area"><div className={`risk-ring ${risk !== null && risk >= 65 ? 'risk-high' : ''}`} style={{ '--risk': risk ?? 0 } as React.CSSProperties}><div><span>{risk ?? '—'}</span><small>{risk === null ? 'NO SIGNAL' : 'RISK SCORE'}</small></div></div><div className="risk-score-copy"><span className="risk-status"><i className={risk !== null && risk >= 65 ? 'dot-warning' : ''} />{riskLabel}</span><p>{risk === null ? 'Connect a camera to calculate a score from observed signals.' : 'Prototype heuristic · not a validated safety measure.'}</p></div></div><div className="signal-list"><div className="signal-row"><span className="signal-icon"><Eye /></span><span className="signal-copy"><b>Eye closure</b><small>EAR threshold &lt; 0.19</small></span><span className={`signal-value ${hasFace ? metrics.eyesClosed ? 'value-warn' : 'value-ok' : ''}`}>{!hasFace ? 'No signal' : metrics.eyesClosed ? 'Detected' : 'Not detected'}</span></div><div className="signal-row"><span className="signal-icon"><HeartPulse /></span><span className="signal-copy"><b>Possible yawn</b><small>MAR threshold &gt; 0.58</small></span><span className={`signal-value ${hasFace ? metrics.yawning ? 'value-warn' : 'value-ok' : ''}`}>{!hasFace ? 'No signal' : metrics.yawning ? 'Detected' : 'Not detected'}</span></div><div className="signal-row"><span className="signal-icon"><Activity /></span><span className="signal-copy"><b>Face offset</b><small>Center deviation · heuristic</small></span><span className="signal-value">{hasFace ? `${Math.abs(metrics.faceOffset * 100).toFixed(0)}%` : 'No signal'}</span></div></div><div className="risk-explainer"><Sparkles /><span><b>How scoring works</b><small>Eye closure 75 pts · yawn 25 pts · head offset ramps after 12%. Highest single indicator wins. No input = no score.</small></span></div></section>

            <section className="road-panel panel"><div className="panel-heading"><div><span className="panel-kicker">03 / ROAD INTELLIGENCE</span><h2>Forward view</h2></div><span className="coming-chip"><span />INPUT REQUIRED</span></div><div className="road-empty"><div className="road-illustration" aria-hidden="true"><div className="road-horizon" /><div className="road-lane lane-left" /><div className="road-lane lane-right" /><div className="road-mark road-mark-one" /><div className="road-mark road-mark-two" /><div className="road-mark road-mark-three" /><div className="road-scanline" /><div className="road-car"><div /></div><span className="road-grid-label">ROAD PERCEPTION / NOT CONNECTED</span></div><div className="road-caption"><span className="road-caption-icon"><Map /></span><span><b>No road camera connected</b><small>Lane and hazard detection are not available yet.</small></span><span className="tag-muted">NOT IMPLEMENTED</span></div></div></section>

            <section className="events-panel panel"><div className="panel-heading"><div><span className="panel-kicker">04 / SESSION TIMELINE</span><h2>Safety events</h2></div><button className="view-all" onClick={() => { if (historyMode) { setEvents(liveEventsRef.current); setHistoryMode(false) } else { void loadEventHistory() } }} disabled={historyLoading}>{historyLoading ? 'Loading…' : historyMode ? 'Live events' : 'View history'} <ArrowUpRight /></button></div><div className="event-list">{events.length === 0 ? <div className="events-empty"><div className="events-empty-icon"><Check /></div><div><b>{historyMode ? 'No saved events yet' : 'No events yet'}</b><p>{historyMode ? 'This browser has no saved safety events yet.' : 'Detected signals will appear here during a live session.'}</p></div><span className="empty-session">{historyMode ? 'POSTGRESQL' : 'LIVE SESSION'}</span></div> : events.slice(0, 4).map((event) => <article className="event-row" key={event.id}><span className={`event-indicator ${event.severity === 'warning' ? 'event-warning' : ''}`}>{event.severity === 'warning' ? <AlertTriangle /> : <Eye />}</span><span className="event-copy"><b>{event.label}</b><small>{event.detail}</small></span><time>{event.time}</time></article>)}</div><div className="event-footer"><span><span className="session-dot" />Persisted in Neon session history</span><span>DERIVED METRICS ONLY</span></div></section>
          </div>

          <section className="telemetry-strip panel"><div className="telemetry-title"><div className="telemetry-icon"><Gauge /></div><span><b>Vehicle telemetry</b><small>Hardware integration unavailable</small></span></div><div className="telemetry-value"><small>SPEED</small><b>— <i>km/h</i></b></div><div className="telemetry-value"><small>ACCELERATION</small><b>— <i>m/s²</i></b></div><div className="telemetry-value"><small>TRIP DISTANCE</small><b>— <i>km</i></b></div><div className="telemetry-empty"><MicOff /> No vehicle connected <span>·</span> No synthetic data shown</div></section>
          <SachetSafetyToolkit alertsEnabled={soundOn} onAlertsChange={toggleAlerts} />
          <footer className="page-footer"><span>SACHET VAHAN <span>·</span> ADVANCED PROTOTYPE</span><span>EXPERIMENTAL SAFETY RESEARCH <span>·</span> NOT FOR DRIVING USE</span><span>SOUMEE MAITY · CO-DEVELOPER &nbsp; / &nbsp; HARSH KUMAR · LEAD DEVELOPER</span><button type="button" onClick={toggleAlerts} aria-pressed={soundOn} title={soundOn ? 'Mute alert sounds' : 'Enable alert sounds'}>{soundOn ? <AudioLines /> : <MicOff />}{soundOn ? 'Alerts on' : 'Alerts muted'}</button></footer>
        </div>
      </section>
    </main>
  )
}
