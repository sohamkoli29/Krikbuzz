// "AI commentary" switch beside the ball-by-ball heading. Off by default:
// with it off the server writes template lines and spends no LLM quota.
// With it on (for any fan), wickets and boundaries get an AI-written line.
export default function AiToggle({ on, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`ai-toggle ${on ? 'is-on' : ''}`}
      onClick={() => onChange(!on)}
      title={on ? 'AI writes the line for wickets and boundaries' : 'Turn on AI-written lines for wickets and boundaries'}
    >
      <span className="ai-toggle-track" aria-hidden="true">
        <span className="ai-toggle-knob" />
      </span>
      AI commentary
    </button>
  );
}
