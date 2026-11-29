import { useEffect, useRef, useState } from "react";

import { apiFetch } from "../api";

// Tracking rows only have job IDs, so each job's title, company, and
// location come from GET /api/jobs/{job_id}. Each job is requested once.
// Returns job_id -> job object, or null if it couldn't be loaded.
// Shared by the Tracked Jobs page and the applications table.
export default function useJobDetails(jobIds) {
  const [jobs, setJobs] = useState({});
  const requested = useRef(new Set());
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
        // Shown as a job that couldn't be loaded.
      }

      setJobs((current) => ({ ...current, [jobId]: job }));
    });
    // Keyed on jobIdsKey, which only changes when the list of IDs does.
  }, [jobIdsKey]);

  return jobs;
}
