import { useState } from "react";

const OPTIONS = [
  { status: "saved", label: "Save", activeLabel: "Saved" },
  { status: "applied", label: "Mark applied", activeLabel: "Applied" },
  { status: "dismissed", label: "Dismiss", activeLabel: "Dismissed" },
];

// Save / applied / dismiss controls for one job (JH-046).
// onUpdate(jobId, status) sends the change to the tracking API and only
// resolves after the server confirms it, so the buttons never show a
// change that failed. Passing null as the status clears tracking (undo).
export default function TrackingButtons({ jobId, jobTitle, status, onUpdate }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function change(nextStatus) {
    setPending(true);
    setError("");

    try {
      await onUpdate(jobId, nextStatus);
    } catch {
      setError("We couldn't update this job, so nothing was changed. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      className="tracking-controls"
      role="group"
      aria-label={`Track ${jobTitle || "this job"}`}
    >
      {status === "dismissed" ? (
        <>
          <span className="tracking-note">Dismissed</span>
          <button
            className="secondary-button"
            disabled={pending}
            onClick={() => change(null)}
          >
            Restore
          </button>
        </>
      ) : (
        OPTIONS.map((option) => {
          const active = status === option.status;

          return (
            <button
              key={option.status}
              className="secondary-button tracking-button"
              aria-pressed={active}
              disabled={pending}
              // Clicking the active status again clears it.
              onClick={() => change(active ? null : option.status)}
            >
              {active ? option.activeLabel : option.label}
            </button>
          );
        })
      )}

      {error && (
        <p className="profile-form-error tracking-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
