import { useEffect, useRef, useState } from "react";

import { apiFetch } from "../api";
import JobPostingCard from "./JobPostingCard";
import TrackingButtons from "./TrackingButtons";

const TABS = [
  { status: "saved", label: "Saved" },
  { status: "applied", label: "Applied" },
  { status: "dismissed", label: "Dismissed" },
];

// Saved, applied, and dismissed jobs (JH-046).
// `tracking` is the { job_id: status } map App.jsx loads from
// GET /api/tracking. The tracking rows only have job IDs, so each job's
// title and company come from GET /api/jobs/{job_id}.
export default function TrackedJobs({ tracking, trackingLoading, trackingError, onUpdateTracking }) {
  const [activeTab, setActiveTab] = useState("saved");
  // job_id -> job object, or null if it couldn't be loaded.
  const [jobs, setJobs] = useState({});
  const requested = useRef(new Set());

  const jobIds = Object.keys(tracking)
    .filter((jobId) => tracking[jobId] === activeTab)
    .map(Number);
  const jobIdsKey = jobIds.join(",");

  useEffect(() => {
    const ids = jobIdsKey ? jobIdsKey.split(",").map(Number) : [];

    ids.forEach(async (jobId) => {
      if (requested.current.has(jobId)) return;
      requested.current.add(jobId);

      let job = null;
      try {
        const response = await apiFetch(`/api/jobs/${jobId}`);
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.job) job = data.job;
      } catch {
        // Shown below as a job that couldn't be loaded.
      }

      setJobs((current) => ({ ...current, [jobId]: job }));
    });
    // Keyed on jobIdsKey, which only changes when the list of IDs does.
  }, [jobIdsKey]);

  const activeLabel = TABS.find((tab) => tab.status === activeTab).label;

  let content;

  if (trackingLoading) {
    content = <p className="postings-empty" role="status">Loading your tracked jobs...</p>;
  } else if (trackingError) {
    content = <p className="profile-form-error" role="alert">{trackingError}</p>;
  } else if (jobIds.length === 0) {
    content = (
      <p className="postings-empty" role="status">
        No {activeLabel.toLowerCase()} jobs yet.
      </p>
    );
  } else {
    content = (
      <>
        <div className="posting-results">
          {jobIds.map((jobId) => {
            const job = jobs[jobId];
            const controls = (
              <TrackingButtons
                jobId={jobId}
                jobTitle={job?.title}
                status={tracking[jobId]}
                onUpdate={onUpdateTracking}
              />
            );

            if (job === undefined) {
              return (
                <p key={jobId} className="postings-empty" role="status">
                  Loading job...
                </p>
              );
            }

            if (job === null) {
              return (
                <div key={jobId} className="posting-card">
                  <p className="posting-info">
                    This job's details couldn't be loaded. It may have been removed.
                  </p>
                  {controls}
                </div>
              );
            }

            return (
              <JobPostingCard key={jobId} job={job}>
                {controls}
              </JobPostingCard>
            );
          })}
        </div>

        <p className="adzuna-attribution">
          Jobs by{" "}
          <a href="https://www.adzuna.com" target="_blank" rel="noreferrer">
            The Adzuna API
          </a>
        </p>
      </>
    );
  }

  return (
    <section className="jobs-panel" aria-labelledby="tracked-jobs-title">
      <div className="panel-header">
        <div>
          <h2 id="tracked-jobs-title">Tracked Jobs</h2>
          <p>Jobs you saved, applied to, or dismissed. Restore a dismissed job to see it in your recommendations again.</p>
        </div>
      </div>

      <div className="recommended-jobs-body">
        <div className="tracking-tabs" role="group" aria-label="Show tracked jobs">
          {TABS.map((tab) => (
            <button
              key={tab.status}
              className="secondary-button tracking-button"
              aria-pressed={activeTab === tab.status}
              onClick={() => setActiveTab(tab.status)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {content}
      </div>
    </section>
  );
}
