'use client'

import {
  Activity,
  AlertTriangle,
  AudioLines,
  Bike,
  BellRing,
  Bluetooth,
  CarFront,
  Check,
  CloudRain,
  Eye,
  Gauge,
  HeartPulse,
  MapPin,
  Newspaper,
  ParkingCircle,
  Radar,
  Signpost,
  Siren,
  Sparkles,
  Volume2,
  Wrench,
} from 'lucide-react'
import { useState } from 'react'

type Category = 'All systems' | 'Driver' | 'Road' | 'Vehicle'
type SafetyModule = {
  title: string
  description: string
  category: Exclude<Category, 'All systems'>
  status: string
  icon: typeof Activity
  tone: 'blue' | 'teal' | 'violet' | 'amber'
}

const safetyModules: SafetyModule[] = [
  { title: 'Fatigue & drowsiness cues', description: 'Camera demo tracks face landmarks and prototype eye-closure / yawn cues.', category: 'Driver', status: 'Camera demo available', icon: Eye, tone: 'teal' },
  { title: 'Driving mistake detector', description: 'Future signals for sudden braking, unsafe lane changes and improper turns.', category: 'Driver', status: 'Vehicle sensors required', icon: Activity, tone: 'blue' },
  { title: 'Voice confidence coach', description: 'Short, calm prompts for unfamiliar roads and stressful driving moments.', category: 'Driver', status: 'Voice preview', icon: AudioLines, tone: 'blue' },
  { title: 'Journey comfort companion', description: 'Gentle break and posture reminders for long trips; not a medical assessment.', category: 'Driver', status: 'Reminder concept', icon: HeartPulse, tone: 'teal' },
  { title: 'Weather & visibility', description: 'Rain, fog, glare and heat forecasts can shape safer trip decisions.', category: 'Road', status: 'Live feed not connected', icon: CloudRain, tone: 'violet' },
  { title: 'Road news & advisories', description: 'Local road closures and safety news from verified connected sources.', category: 'Road', status: 'News feed not connected', icon: Newspaper, tone: 'blue' },
  { title: 'Collision & SOS readiness', description: 'A future vehicle-linked flow for impact sensing and emergency contacts.', category: 'Road', status: 'Vehicle link required', icon: Siren, tone: 'amber' },
  { title: 'Night vision & road signs', description: 'Road-facing camera cues for visibility, signs and potential obstacles.', category: 'Road', status: 'Road camera required', icon: Signpost, tone: 'blue' },
  { title: 'Parking assistance', description: 'Surface nearby parking options when location and map services are connected.', category: 'Road', status: 'Location link required', icon: ParkingCircle, tone: 'teal' },
  { title: 'Vehicle health checks', description: 'Tyre, brake, battery and overheating alerts need compatible vehicle data.', category: 'Vehicle', status: 'OBD / vehicle link required', icon: Wrench, tone: 'amber' },
  { title: 'Car & two-wheeler mode', description: 'Plan for LMV journeys and a dedicated bike safety add-on.', category: 'Vehicle', status: 'Prototype modes', icon: Bike, tone: 'violet' },
]

const coachPrompts = [
  'Stay calm. Keep your eyes on the road and leave extra distance ahead.',
  'You are approaching an unfamiliar route. Follow road signs and slow down safely.',
  'If you feel tired, find a safe place to stop and take a break. Do not continue drowsy.',
]

export function SachetSafetyToolkit({ alertsEnabled, onAlertsChange }: { alertsEnabled: boolean; onAlertsChange: () => void }) {
  const [category, setCategory] = useState<Category>('All systems')
  const [vehicle, setVehicle] = useState<'Car' | 'Bike'>('Car')
  const [promptIndex, setPromptIndex] = useState(0)
  const [voiceStatus, setVoiceStatus] = useState('Ready when parked')
  const filteredModules = category === 'All systems' ? safetyModules : safetyModules.filter((module) => module.category === category)

  const playCoachPrompt = () => {
    if (!('speechSynthesis' in window)) {
      setVoiceStatus('Voice playback is not supported in this browser')
      return
    }
    window.speechSynthesis.cancel()
    const message = coachPrompts[promptIndex]
    const utterance = new SpeechSynthesisUtterance(message)
    utterance.rate = 0.92
    utterance.onstart = () => setVoiceStatus('Speaking a sample safety prompt')
    utterance.onend = () => setVoiceStatus('Ready when parked')
    utterance.onerror = () => setVoiceStatus('Voice preview unavailable')
    window.speechSynthesis.speak(utterance)
    setPromptIndex((current) => (current + 1) % coachPrompts.length)
  }

  return (
    <section className="safety-toolkit" aria-labelledby="safety-toolkit-title">
      <div className="toolkit-heading">
        <div>
          <span className="panel-kicker"><span className="eyebrow-line" /> SACHET VAHAN / SAFETY SYSTEMS</span>
          <h2 id="safety-toolkit-title">More awareness for every journey</h2>
          <p>Driver monitoring plus RoadPulse, a sensor-ready two-wheeler add-on concept.</p>
        </div>
        <div className="vehicle-switch" role="group" aria-label="Choose vehicle demo mode">
          {(['Car', 'Bike'] as const).map((option) => {
            const Icon = option === 'Car' ? CarFront : Bike
            return <button key={option} type="button" className={vehicle === option ? 'vehicle-selected' : ''} aria-pressed={vehicle === option} onClick={() => setVehicle(option)}><Icon />{option}</button>
          })}
        </div>
      </div>

      {vehicle === 'Bike' && <article className="bike-guardian panel" aria-labelledby="bike-guardian-title">
        <div className="bike-guardian-copy">
          <span className="panel-kicker"><Radar /> &nbsp; RIDER SAFETY LAB / ADD-ON CONCEPT</span>
          <h3 id="bike-guardian-title">RoadPulse · the near-miss memory for every ride</h3>
          <p>A retrofit pod concept that pairs rear-approach sensing with bike motion cues. It could turn a hard bump or near-miss into a privacy-conscious hazard warning for the next rider—before the same stretch catches someone else.</p>
          <div className="bike-guardian-tags"><span><Radar /> Rear approach radar</span><span><Activity /> IMU shock + fall cues</span><span><Bluetooth /> Optional hazard beacon</span></div>
        </div>
        <div className="bike-guardian-side">
          <button type="button" className="bike-alert-toggle" aria-label="Sound and vibration alerts" aria-pressed={alertsEnabled} onClick={onAlertsChange}><span><BellRing /> Sound + vibration alerts</span><strong>{alertsEnabled ? 'ON' : 'OFF'}</strong></button>
          <div className="bike-alert-status" role="status"><i className={alertsEnabled ? 'alerts-live' : ''} />{alertsEnabled ? 'Warning channel enabled' : 'Warning channel muted'}</div>
          <p className="bike-guardian-note">Concept only: this preview has no bike radar, IMU or connected hazard feed. Alerts need compatible hardware and validation; sound starts after monitoring is started.</p>
        </div>
      </article>}

      <div className="toolkit-layout">
        <article className="voice-coach panel">
          <div className="voice-orb"><AudioLines aria-hidden="true" /></div>
          <div className="voice-copy">
            <span className="panel-kicker">VOICE-FIRST SUPPORT · {vehicle.toUpperCase()} MODE</span>
            <h3>A calmer co-pilot for new drivers</h3>
            <p>Preview a short reminder. Keep interactions hands-free and use only when safely parked.</p>
            <div className="voice-controls"><button type="button" className="primary-button" onClick={playCoachPrompt}><Volume2 />Hear a safety prompt</button><span role="status">{voiceStatus}</span></div>
          </div>
          <Sparkles className="voice-sparkle" aria-hidden="true" />
        </article>

        <article className="weather-card panel">
          <div className="weather-top"><span className="weather-icon"><CloudRain /></span><span className="coming-chip"><span /> LIVE FEED OFF</span></div>
          <span className="panel-kicker">WEATHER & VISIBILITY</span>
          <h3>Conditions-aware trips</h3>
          <p>Rain, fog and poor visibility alerts appear here once a forecast provider is connected.</p>
          <div className="weather-footer"><MapPin /> Location and forecast not connected</div>
        </article>
      </div>

      <div className="module-toolbar">
        <div><h3>Safety capabilities</h3><p>Prototype status — connect sensors and services for live signals.</p></div>
        <div className="module-filters" role="group" aria-label="Filter safety capabilities">
          {(['All systems', 'Driver', 'Road', 'Vehicle'] as const).map((option) => <button type="button" key={option} aria-pressed={category === option} className={category === option ? 'filter-selected' : ''} onClick={() => setCategory(option)}>{option}</button>)}
        </div>
      </div>

      <div className="module-grid">
        {filteredModules.map(({ title, description, category: moduleCategory, status, icon: Icon, tone }) => <article className="module-card panel" key={title}>
          <div className={`module-icon module-${tone}`}><Icon /></div>
          <span className="module-category">{moduleCategory.toUpperCase()}</span>
          <h4>{title}</h4>
          <p>{description}</p>
          <div className="module-status"><span />{status}</div>
        </article>)}
      </div>

      <div className="prototype-note"><AlertTriangle /><span><b>Safety prototype, not a vehicle control system.</b> Camera analysis currently covers face landmarks only. Weather, road perception, vehicle diagnostics, crash detection and emergency dispatch need validated integrations and testing before real-world use.</span><Check className="note-check" /></div>
    </section>
  )
}
