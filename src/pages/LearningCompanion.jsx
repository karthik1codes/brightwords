import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Navigation from '../components/Navigation'
import SkipLink from '../components/SkipLink'
import { useAccessibility } from '../context/AccessibilityContext'
import { companionApi } from '../utils/companionApi'
import { speak } from '../utils/voice'
import { playClick } from '../utils/sound'
import '../styles/Home.css'
import '../styles/LearningCompanion.css'

const ACTIVITY_OPTIONS = [
  { id: 'phonics', label: 'Phonics Fun' },
  { id: 'spelling', label: 'Spelling Wizard' },
  { id: 'memory', label: 'Memory Master' },
  { id: 'stories', label: 'Story Creator' },
  { id: 'writing', label: 'Writing Artist' },
  { id: 'reading', label: 'Story Explorer' },
]

export default function LearningCompanion() {
  const navigate = useNavigate()
  const { voiceEnabled } = useAccessibility()
  const [profile, setProfile] = useState(null)
  const [planState, setPlanState] = useState(null)
  const [session, setSession] = useState(null)
  const [exercise, setExercise] = useState(null)
  const [answer, setAnswer] = useState('')
  const [hint, setHint] = useState('')
  const [feedback, setFeedback] = useState(null)
  const [summary, setSummary] = useState(null)
  const [status, setStatus] = useState('Loading your learning companion…')
  const [error, setError] = useState('')
  const [modifyOpen, setModifyOpen] = useState(false)
  const [selectedActivities, setSelectedActivities] = useState([])
  const [showTrace, setShowTrace] = useState(false)
  const [trace, setTrace] = useState([])

  const progressPercent = useMemo(() => {
    if (!session?.plan?.expectedExerciseCount) return 0
    return Math.min(100, Math.round(((session.completedExercises || 0) / session.plan.expectedExerciseCount) * 100))
  }, [session])

  useEffect(() => {
    const load = async () => {
      try {
        const data = await companionApi.profile()
        setProfile(data)
        setStatus('')
        if (voiceEnabled) speak(data.greeting)
      } catch (err) {
        setError(err.message)
        setStatus('')
      }
    }
    load()
  }, [voiceEnabled])

  const announce = (text) => {
    setStatus(text)
    if (voiceEnabled) speak(text)
  }

  const handleCreatePlan = async () => {
    playClick()
    setError('')
    announce('Looking at your recent practice and preparing a short plan.')
    try {
      const data = await companionApi.createPlan({})
      setPlanState(data)
      setSession({ sessionId: data.sessionId, plan: data.plan, completedExercises: 0, status: data.status })
      setSelectedActivities(data.plan.sequence)
      announce('A learning plan is ready for you to review.')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleApprove = async () => {
    playClick()
    try {
      const decided = await companionApi.decidePlan({ sessionId: session.sessionId, action: 'approve' })
      const started = await companionApi.start(decided.sessionId)
      setSession({ ...started, completedExercises: started.progress.completedExercises })
      setExercise(started.exercise)
      setAnswer('')
      setHint('')
      setFeedback(null)
      announce('Session started. Take your time with the first exercise.')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleModify = async () => {
    playClick()
    try {
      const data = await companionApi.decidePlan({
        sessionId: session.sessionId,
        activities: selectedActivities,
      })
      setPlanState(data)
      setSession({ sessionId: data.sessionId, plan: data.plan, completedExercises: 0, status: data.status })
      setModifyOpen(false)
      announce('The plan was updated. You can start it when you are ready.')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleSkipPlan = async () => {
    playClick()
    try {
      await companionApi.decidePlan({ sessionId: session.sessionId, action: 'skip' })
      setPlanState(null)
      setSession(null)
      announce('Plan skipped. You can ask for a new one whenever you like.')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleSubmit = async () => {
    playClick()
    try {
      const data = await companionApi.respond({
        sessionId: session.sessionId,
        response: answer,
        attemptId: `${session.sessionId}:${exercise.exerciseId}:${Date.now()}`,
      })
      setFeedback(data.evaluation)
      announce(data.evaluation.feedback)
      if (data.completed) {
        setSummary(data.summary)
        setExercise(null)
        setSession((prev) => ({ ...prev, status: 'completed' }))
      } else {
        setTimeout(() => {
          setExercise(data.nextExercise)
          setSession((prev) => ({
            ...prev,
            plan: data.plan,
            completedExercises: data.progress.completedExercises,
          }))
          setAnswer('')
          setHint('')
          setFeedback(null)
        }, 900)
      }
    } catch (err) {
      setError(err.message)
    }
  }

  const handleHint = async () => {
    playClick()
    try {
      const data = await companionApi.hint(session.sessionId)
      setHint(data.hint)
      announce(data.hint)
    } catch (err) {
      setError(err.message)
    }
  }

  const handleSkipExercise = async () => {
    playClick()
    try {
      const data = await companionApi.skip(session.sessionId)
      if (data.completed) {
        setSummary(data.summary)
        setExercise(null)
      } else {
        setExercise(data.nextExercise)
        setAnswer('')
        setHint('')
      }
    } catch (err) {
      setError(err.message)
    }
  }

  const handlePause = async () => {
    playClick()
    try {
      await companionApi.pause(session.sessionId)
      setSession((prev) => ({ ...prev, status: 'paused' }))
      announce('Session paused.')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleResume = async () => {
    playClick()
    try {
      const started = await companionApi.start(session.sessionId)
      setSession({ ...started, completedExercises: started.progress.completedExercises })
      setExercise(started.exercise)
      announce('Session resumed.')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleEnd = async () => {
    playClick()
    try {
      const data = await companionApi.end(session.sessionId)
      setSummary(data.summary)
      setExercise(null)
      announce('Session ended.')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleTrace = async () => {
    playClick()
    try {
      const data = await companionApi.trace(session.sessionId)
      setTrace(data.events || [])
      setShowTrace(true)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="companion-page home-page">
      <SkipLink />
      <div className="main-container">
        <Navigation />
        <main id="mainContent" className="companion-shell" role="main" tabIndex={-1}>
          <section className="companion-hero" aria-labelledby="companionTitle">
            <p className="eyebrow">Learning Companion</p>
            <h1 id="companionTitle">{profile?.greeting || 'Welcome to your Learning Companion'}</h1>
            <p className="companion-lead">
              I can look at saved practice results, suggest a short session, and adjust the next exercise after each answer.
              You stay in control of starting, changing, pausing, or ending the session.
            </p>
            {profile && !profile.settings.parentApproved && (
              <p className="companion-muted">
                Parent or educator settings have not been confirmed yet. Default safe limits are in use.
              </p>
            )}
            <div className="companion-actions">
              <Link className="companion-choice" to="/home">Back to Home</Link>
              <button type="button" className="primary" onClick={handleCreatePlan}>Suggest a session</button>
            </div>
          </section>

          {status && <p className="companion-status" role="status">{status}</p>}
          {error && <p className="companion-feedback incorrect" role="alert">{error}</p>}

          {profile?.analysis && (
            <section className="companion-card" aria-labelledby="progressSummaryTitle">
              <h2 id="progressSummaryTitle">What I can see so far</h2>
              <p>{profile.analysis.notes}</p>
              <p className="companion-muted">
                Recorded exercises: {profile.analysis.totalExercises}.
                {profile.analysis.overallAccuracy != null ? ` Recent accuracy: ${Math.round(profile.analysis.overallAccuracy * 100)}%.` : ' Accuracy will appear after a few saved exercises.'}
              </p>
            </section>
          )}

          {planState?.plan && !exercise && !summary && (
            <section className="companion-card" aria-labelledby="planTitle">
              <h2 id="planTitle">Suggested session</h2>
              <p>{planState.explanation}</p>
              <ul className="companion-plan-list">
                {planState.plan.activities.map((item) => (
                  <li key={item.activity}>
                    <strong>{item.label}</strong> · about {item.estimatedMinutes} minutes · difficulty {item.difficulty}
                    <p className="companion-muted">{item.reason}</p>
                  </li>
                ))}
              </ul>
              <div className="companion-actions">
                <button type="button" className="primary" onClick={handleApprove}>Start session</button>
                <button type="button" onClick={() => setModifyOpen((open) => !open)}>Change plan</button>
                <button type="button" onClick={handleSkipPlan}>Skip for now</button>
              </div>
              {modifyOpen && (
                <fieldset style={{ marginTop: 16, border: '1px solid #ede9fe', borderRadius: 12, padding: 12 }}>
                  <legend>Choose approved activities</legend>
                  {ACTIVITY_OPTIONS.filter((item) => profile?.settings.allowedActivities.includes(item.id)).map((item) => (
                    <label key={item.id} style={{ display: 'block', margin: '8px 0' }}>
                      <input
                        type="checkbox"
                        checked={selectedActivities.includes(item.id)}
                        onChange={(event) => {
                          setSelectedActivities((current) => (
                            event.target.checked
                              ? [...current, item.id]
                              : current.filter((id) => id !== item.id)
                          ))
                        }}
                      />
                      {' '}{item.label}
                    </label>
                  ))}
                  <button type="button" className="primary" onClick={handleModify}>Use this plan</button>
                </fieldset>
              )}
            </section>
          )}

          {exercise && session?.status !== 'paused' && (
            <section className="companion-card" aria-labelledby="exerciseTitle">
              <h2 id="exerciseTitle">{exercise.prompt}</h2>
              <div className="companion-progress" aria-hidden="true">
                <span style={{ width: `${progressPercent}%` }} />
              </div>
              <p className="companion-muted">
                Exercise {(session.completedExercises || 0) + 1} of {session.plan.expectedExerciseCount}
              </p>
              {exercise.display && <p>{exercise.display}</p>}
              {exercise.inputType === 'choice' ? (
                <div className="companion-actions" role="group" aria-label="Answer choices">
                  {exercise.choices.map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      className={`companion-choice ${answer === choice ? 'selected' : ''}`}
                      onClick={() => setAnswer(choice)}
                    >
                      {choice}
                    </button>
                  ))}
                </div>
              ) : (
                <label>
                  Your answer
                  <input
                    className="companion-input"
                    value={answer}
                    onChange={(event) => setAnswer(event.target.value)}
                    onKeyDown={(event) => event.key === 'Enter' && handleSubmit()}
                  />
                </label>
              )}
              {hint && <p role="status">Hint: {hint}</p>}
              {feedback && (
                <p className={`companion-feedback ${feedback.correct ? 'correct' : 'incorrect'}`} role="status">
                  {feedback.correct ? 'Correct. ' : 'Not yet. '}
                  {feedback.feedback} {feedback.explanation}
                </p>
              )}
              <div className="companion-actions">
                <button type="button" className="primary" onClick={handleSubmit} disabled={!answer}>Check answer</button>
                <button type="button" onClick={handleHint}>Need a hint</button>
                <button type="button" onClick={handleSkipExercise}>Skip exercise</button>
                <button type="button" onClick={handlePause}>Pause</button>
                <button type="button" onClick={handleEnd}>End session</button>
              </div>
            </section>
          )}

          {session?.status === 'paused' && (
            <section className="companion-card">
              <h2>Session paused</h2>
              <div className="companion-actions">
                <button type="button" className="primary" onClick={handleResume}>Resume</button>
                <button type="button" onClick={handleEnd}>End session</button>
              </div>
            </section>
          )}

          {summary && (
            <section className="companion-card" aria-labelledby="summaryTitle">
              <h2 id="summaryTitle">Session summary</h2>
              <p>{summary.message}</p>
              <p>Exercises completed: {summary.completedExercises}. Correct: {summary.correct}.</p>
              <div className="companion-actions">
                <button type="button" className="primary" onClick={handleCreatePlan}>Plan another short session</button>
                <button type="button" onClick={handleTrace}>Show session trace</button>
                <button type="button" onClick={() => navigate('/home')}>Back to Home</button>
              </div>
              {showTrace && (
                <ol className="companion-trace">
                  {trace.map((event, index) => (
                    <li key={`${event.timestamp}-${index}`}>
                      <strong>{event.type}</strong>: {event.summary}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </main>
      </div>
    </div>
  )
}
