import { useEffect, useState } from "react";
import {
  Search,
  Menu,
  MapPin,
  UserRound,
} from "lucide-react";

import { jobPostings } from "./data/jobPostings";

// GenAI attribution:
// Developed with assistance from ChatGPT (OpenAI).
// Prompt: Share preference matching between Profile and Job Postings,
// identify unmatched saved preferences, and preserve existing filters.
// Reviewed and adapted for the CS467 Job Hunting AI project.
import {
  matchesJobTitle,
  matchesJobLocation,
  matchesSavedPreferences,
  getPreferenceWarnings,
} from "./data/preferenceMatching";

import Sidebar from "./components/Sidebar";
import JobApplicationRow from "./components/JobApplicationRow";
import JobPostingCard from "./components/JobPostingCard";
import RecommendedJobs from "./components/RecommendedJobs";
import JobDetails from "./components/JobDetails";
import TrackedJobs from "./components/TrackedJobs";
import useJobDetails from "./components/useJobDetails";

// GenAI attribution:
// Developed with assistance from ChatGPT (OpenAI).
// Prompt: Integrate the JH-019 profile form into the existing React app
// without changing job listings, dashboard, or navigation behavior.
//
// JH-021 follow-up prompt: Address PR review feedback by loading saved
// search preferences and applying them to displayed job postings.
// Preserve strict workplace restrictions, existing search filters,
// authentication, dashboard, and job tracking functionality.
// Reviewed and adapted for the CS467 Job Hunting AI project.
import ProfileForm from "./components/ProfileForm";
import SearchPreferencesForm from "./components/SearchPreferencesForm";
import LoginForm from "./components/LoginForm";
import { apiFetch, setUnauthorizedHandler } from "./api";

import "./App.css";

// Pages that need a signed-in user.
// The Dashboard stays public: its recommendations section asks
// signed-out users to sign in instead.
const PRIVATE_PAGES = ["Profile", "Tracked Jobs"];

// Where to send the user after signing in if they weren't
// headed to a specific private page.
const DEFAULT_PRIVATE_PAGE = "Profile";

const ALLOWED_WORKPLACE_TYPES = ["remote", "hybrid", "onsite"];

export default function App() {
  const [activePage, setActivePage] = useState("Dashboard");
  const [search, setSearch] = useState("");
  // Job opened from the Dashboard or Applied Jobs page (JH-043).
  const [detailsJobId, setDetailsJobId] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [user, setUser] = useState(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMessage, setAuthMessage] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const [returnPage, setReturnPage] = useState(null);
  const [loginNotice, setLoginNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/auth/me", {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401) return null;

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(
            data?.error?.message || "Unable to check your session."
          );
        }

        return data.user;
      })
      .then((currentUser) => {
        if (!controller.signal.aborted) {
          setUser(currentUser);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setAuthMessage(
            "Could not check your sign-in status. You can still try signing in."
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setAuthLoading(false);
        }
      });

    return () => controller.abort();
  }, []);

  // JH-046: one shared copy of the user's tracking statuses
  // ({ job_id: status }), loaded from GET /api/tracking, so the Dashboard,
  // job details, and Tracked Jobs page always show the same status.
  const [tracking, setTracking] = useState({});
  // { job_id: updated_at }, used as the applied date in the applications table.
  const [trackingUpdatedAt, setTrackingUpdatedAt] = useState({});
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingError, setTrackingError] = useState("");

  useEffect(() => {
    if (!user) return;

    const controller = new AbortController();

    async function loadTracking() {
      setTracking({});
      setTrackingUpdatedAt({});
      setTrackingError("");
      setTrackingLoading(true);

      try {
        const response = await apiFetch("/api/tracking", {
          signal: controller.signal,
        });

        // apiFetch already opens sign-in on a 401.
        if (response.status === 401) return;

        const data = await response.json().catch(() => ({}));

        if (!response.ok || !Array.isArray(data.tracking)) {
          throw new Error("Bad response");
        }

        if (!controller.signal.aborted) {
          setTracking(
            Object.fromEntries(
              data.tracking.map((row) => [row.job_id, row.status])
            )
          );
          setTrackingUpdatedAt(
            Object.fromEntries(
              data.tracking.map((row) => [row.job_id, row.updated_at])
            )
          );
        }
      } catch {
        if (!controller.signal.aborted) {
          setTrackingError(
            "We couldn't load your saved, applied, and dismissed jobs. Refresh the page to try again."
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setTrackingLoading(false);
        }
      }
    }

    loadTracking();

    return () => controller.abort();
  }, [user]);

  // Save, apply, or dismiss a job (status) or undo tracking (null).
  // The shared map only changes after the server confirms, so a failed
  // request never looks successful. Throws so the buttons can show an error.
  async function updateTracking(jobId, status) {
    const response = await apiFetch(
      `/api/tracking/${jobId}`,
      status
        ? {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status }),
          }
        : { method: "DELETE" }
    );

    // A 404 on DELETE means the job was already untracked.
    if (!response.ok && !(status === null && response.status === 404)) {
      throw new Error("Tracking update failed");
    }

    // PUT returns the tracking row; its updated_at only moves when the
    // status actually changes.
    const data = status ? await response.json().catch(() => ({})) : null;

    setTrackingUpdatedAt((current) => {
      const next = { ...current };
      if (status) {
        next[jobId] = data?.updated_at || new Date().toISOString();
      } else {
        delete next[jobId];
      }
      return next;
    });

    setTracking((current) => {
      const next = { ...current };
      if (status) {
        next[jobId] = status;
      } else {
        delete next[jobId];
      }
      return next;
    });
  }

  // Any 401 from apiFetch means the session is gone:
  // clear signed-in UI and ask to sign in again.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setDetailsJobId(null);

      if (PRIVATE_PAGES.includes(activePage)) {
        setReturnPage(activePage);
        setActivePage("Dashboard");
      }

      setLoginNotice("Your session expired. Please sign in again.");
      setLoginOpen(true);
    });

    return () => setUnauthorizedHandler(null);
  }, [activePage]);

  async function handleLogout() {
    setAuthMessage("");
    setLoggingOut(true);

    try {
      const response = await apiFetch("/api/auth/logout", {
        method: "POST",
      });

      const data = await response.json().catch(() => ({}));

      if (response.status === 401) {
        // apiFetch already cleared the UI.
        setLoginOpen(false);
        setLoginNotice("");
        setReturnPage(null);
        setActivePage("Dashboard");
        setAuthMessage("Your session expired. You are signed out.");
        return;
      }

      if (!response.ok) {
        throw new Error(
          data?.error?.message ||
            data?.detail ||
            "Unable to log out. Please try again."
        );
      }

      setUser(null);
      setActivePage("Dashboard");
      setDetailsJobId(null);
      setAuthMessage("");
    } catch (err) {
      if (err instanceof TypeError) {
        setAuthMessage(
          "Cannot connect to the server. Check your connection and try again."
        );
      } else {
        setAuthMessage(
          err.message || "Unable to log out. Please try again."
        );
      }
    } finally {
      setLoggingOut(false);
    }
  }

  function handleAuthAction() {
    if (user) {
      handleLogout();
    } else {
      setLoginOpen(true);
    }
  }

  // Job Search Filters
  const [jobTitleSearch, setJobTitleSearch] = useState("");
  const [jobLocation, setJobLocation] = useState("");
  const [workplaceType, setWorkplaceType] = useState("Any type");
  const [minSalary, setMinSalary] = useState(50000);
  const [maxSalary, setMaxSalary] = useState(150000);

  // JH-021 PR review fix:
  // Load saved preferences and apply them to displayed job postings.
  // Developed with assistance from ChatGPT (OpenAI).
  const [savedSearchPreferences, setSavedSearchPreferences] = useState(null);
  const [preferencesLoading, setPreferencesLoading] = useState(false);
  const [preferencesError, setPreferencesError] = useState("");
  const [preferencesChecked, setPreferencesChecked] = useState(false);

  useEffect(() => {
    if (activePage !== "Job Postings" || !user) {
      return;
    }

    const controller = new AbortController();

    async function loadSavedSearchPreferences() {
      setPreferencesLoading(true);
      setPreferencesChecked(false);
      setPreferencesError("");
      setSavedSearchPreferences(null);

      try {
        const response = await apiFetch("/api/preferences", {
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        if (response.status === 404) {
          setSavedSearchPreferences(null);
          return;
        }

        const data = await response.json().catch(() => ({}));

        if (controller.signal.aborted) return;

        if (!response.ok) {
          throw new Error(
            data?.error?.message ||
              "Unable to load saved search preferences."
          );
        }

        if (
          !Array.isArray(data.job_titles) ||
          !Array.isArray(data.locations) ||
          !Array.isArray(data.workplace_type) ||
          data.workplace_type.some(
            (type) => !ALLOWED_WORKPLACE_TYPES.includes(type)
          ) ||
          data.job_titles.some((title) => typeof title !== "string") ||
          data.locations.some((location) => typeof location !== "string")
        ) {
          throw new Error(
            "Saved search preferences contain invalid values."
          );
        }

        setSavedSearchPreferences(data);
      } catch (error) {
        if (!controller.signal.aborted) {
          setPreferencesError(
            error.message || "Unable to load saved search preferences."
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setPreferencesLoading(false);
          setPreferencesChecked(true);
        }
      }
    }

    loadSavedSearchPreferences();

    return () => controller.abort();
  }, [activePage, user]);

  // Helper function to format salary for display.
  const formatSalaryLabel = (val) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
    }).format(val);

  // GenAI attribution:
  // Developed with assistance from ChatGPT (OpenAI).
  // Prompt: Apply shared saved preference matching before local filters.
  // Identify unmatched saved titles and locations using the full postings
  // dataset, preserve strict workplace restrictions and salary filters,
  // and distinguish incompatible saved preferences from local filters.
  // Reviewed and adapted for the CS467 Job Hunting AI project.

  const activeSavedPreferences = user
    ? savedSearchPreferences
    : null;

  const {
    unmatchedTitles,
    unmatchedLocations,
    noCombinedMatches,
  } = getPreferenceWarnings(
    jobPostings,
    activeSavedPreferences
  );

  const hasUnmatchedPreferences =
    unmatchedTitles.length > 0 ||
    unmatchedLocations.length > 0;

  // Saved preferences restrict the displayed results.
  // Local search filters can narrow results but cannot expand
  // the user's saved restrictions.
  const filteredAvailableJobs = jobPostings.filter((job) => {
    const matchesSaved = matchesSavedPreferences(
      job,
      activeSavedPreferences
    );

    const normalizedWorkplace =
      job.workplace_type?.toLowerCase();

    const matchesTitle = matchesJobTitle(
      job,
      jobTitleSearch
    );

    const matchesLocation = matchesJobLocation(
      job,
      jobLocation
    );

    const matchesWorkplace =
      workplaceType === "Any type" ||
      normalizedWorkplace === workplaceType.toLowerCase();

    const matchesSalary =
      (job.salary_min == null || job.salary_min <= maxSalary) &&
      (job.salary_max == null || job.salary_max >= minSalary);

    return (
      matchesSaved &&
      matchesTitle &&
      matchesLocation &&
      matchesWorkplace &&
      matchesSalary
    );
  });

  // Applications table: the user's jobs with status "applied" in the
  // shared tracking data, newest first. Job details come from
  // GET /api/jobs/{job_id}, the same way the Tracked Jobs page loads them.
  const appliedJobIds = Object.keys(tracking)
    .filter((jobId) => tracking[jobId] === "applied")
    .map(Number)
    .sort((a, b) =>
      String(trackingUpdatedAt[b]).localeCompare(String(trackingUpdatedAt[a]))
    );
  const appliedJobDetails = useJobDetails(appliedJobIds);

  const applications = appliedJobIds.map((jobId) => {
    const job = appliedJobDetails[jobId];

    return {
      id: jobId,
      company:
        job === undefined
          ? "Loading job..."
          : job?.company || "Company not listed",
      position:
        job === null
          ? "This job's details couldn't be loaded."
          : job?.title || "",
      location: job?.location || "",
      date: trackingUpdatedAt[jobId],
      status: "Applied",
    };
  });

  const searchTerm = search.toLowerCase();
  const filteredJobs = applications.filter(
    (job) =>
      job.company.toLowerCase().includes(searchTerm) ||
      job.position.toLowerCase().includes(searchTerm) ||
      job.location.toLowerCase().includes(searchTerm)
  );

  function navigate(page) {
    if (PRIVATE_PAGES.includes(page) && !user) {
      setReturnPage(page);
      setSidebarOpen(false);
      setLoginOpen(true);
      return;
    }

    setActivePage(page);
    setSidebarOpen(false);
    setDetailsJobId(null);
  }

  // Do not display unrestricted results while a signed-in user's
  // saved preferences are being checked or if the request fails.
  const canShowPostings =
    !user ||
    (!preferencesLoading &&
      preferencesChecked &&
      !preferencesError);

  return (
    <div className="app-shell">
      {sidebarOpen && (
        <button
          className="mobile-overlay"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar
        activePage={activePage}
        onNavigate={navigate}
        loggedIn={Boolean(user)}
        userEmail={user?.email}
        onToggleLogin={handleAuthAction}
        authLoading={authLoading}
        loggingOut={loggingOut}
        sidebarOpen={sidebarOpen}
      />

      <main className="main-content">
        <header className="topbar">
          <button
            className="mobile-menu"
            aria-label="Open navigation"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu size={22} />
          </button>

          <span className="breadcrumb">
            Workspace / {activePage}
          </span>

          <div className="topbar-right">
            <span className="topbar-label">JOB APPLICATIONS</span>

            <div className="avatar small-avatar">
              {user?.email?.[0]?.toUpperCase() || "U"}
            </div>
          </div>
        </header>

        {authMessage && (
          <p className="auth-status" role="status">
            {authMessage}
          </p>
        )}

        {(activePage === "Dashboard" || activePage === "Applied Jobs") &&
        user &&
        detailsJobId != null ? (
          <JobDetails
            jobId={detailsJobId}
            onBack={() => setDetailsJobId(null)}
            trackingStatus={tracking[detailsJobId]}
            onUpdateTracking={updateTracking}
          />
        ) : activePage === "Tracked Jobs" && user ? (
          <>
            <section className="page-heading">
              <div>
                <p className="eyebrow">YOUR CAREER WORKSPACE</p>
                <h1>Tracked Jobs</h1>
                <p className="page-description">
                  Revisit the jobs you saved, applied to, or dismissed.
                </p>
              </div>
            </section>

            <TrackedJobs
              tracking={tracking}
              trackingLoading={trackingLoading}
              trackingError={trackingError}
              onUpdateTracking={updateTracking}
            />
          </>
        ) : activePage === "Job Postings" ? (
          <section className="postings-page">
            <div className="page-heading postings-heading">
              <div>
                <p className="eyebrow">EXPLORE OPPORTUNITIES</p>
                <h1>Job Postings</h1>
                <p className="page-description">
                  Find opportunities that match your career goals.
                </p>
              </div>
            </div>

            <section className="postings-panel">
              <h2>Find your next role</h2>

              <p className="postings-subtitle">
                Search job titles and narrow down your results.
              </p>

              {user && !canShowPostings && !preferencesError && (
                <p role="status">
                  Loading saved search preferences...
                </p>
              )}

              {user && preferencesError && (
                <p className="profile-form-error" role="alert">
                  {preferencesError} Results are temporarily unavailable
                  because your saved restrictions could not be verified.
                </p>
              )}

              {user && canShowPostings && savedSearchPreferences && (
                <p className="profile-field-hint" role="status">
                  Your saved job search preferences are applied
                  to these results.
                  {savedSearchPreferences.workplace_type.length > 0 && (
                    <>
                      {" "}Allowed workplace types:{" "}
                      {savedSearchPreferences.workplace_type.join(", ")}.
                    </>
                  )}
                </p>
              )}

              {/* JH-021 PR review fix:
                  Show unmatched saved values even when other
                  preferences still return matching postings.
                  Developed with assistance from ChatGPT (OpenAI). */}
              {user &&
                canShowPostings &&
                hasUnmatchedPreferences && (
                  <div
                    className="preference-warnings-list"
                    role="status"
                  >
                    {unmatchedTitles.map((title) => (
                      <p
                        key={`title-${title}`}
                        className="preference-warning"
                      >
                        No current postings match your saved
                        job title “{title}”. Check the spelling
                        or keep it for future postings.
                      </p>
                    ))}

                    {unmatchedLocations.map((location) => (
                      <p
                        key={`location-${location}`}
                        className="preference-warning"
                      >
                        No current postings match your saved
                        location “{location}”. Check the spelling
                        or keep it for future postings.
                      </p>
                    ))}
                  </div>
                )}

              <label htmlFor="job-title-search">
                Job title
              </label>

              <div className="posting-search">
                <Search size={19} />

                <input
                  id="job-title-search"
                  placeholder="Search job titles, e.g. Data Analyst"
                  value={jobTitleSearch}
                  onChange={(e) =>
                    setJobTitleSearch(e.target.value)
                  }
                />
              </div>

              <div className="posting-filters">
                <div className="filter-field">
                  <label htmlFor="workplace-filter">
                    Workplace type
                  </label>

                  <select
                    id="workplace-filter"
                    value={workplaceType}
                    onChange={(e) =>
                      setWorkplaceType(e.target.value)
                    }
                  >
                    <option value="Any type">
                      Any type
                    </option>
                    <option value="Remote">
                      Remote
                    </option>
                    <option value="Hybrid">
                      Hybrid
                    </option>
                    <option value="onsite">
                      On-site
                    </option>
                  </select>
                </div>

                <div className="filter-field">
                  <label htmlFor="location-filter">
                    Location
                  </label>

                  <div className="posting-search location-search">
                    <MapPin size={18} />

                    <input
                      id="location-filter"
                      placeholder="City, state, or remote"
                      value={jobLocation}
                      onChange={(e) =>
                        setJobLocation(e.target.value)
                      }
                    />
                  </div>
                </div>

                {/* Min & Max Salary Sliders Side-by-Side */}
                <div className="salary-filters-row">
                  <div className="filter-field slider-filter-field">
                    <label>
                      Min Salary:{" "}
                      <strong>
                        {formatSalaryLabel(minSalary)}
                      </strong>
                    </label>

                    <input
                      type="range"
                      min="30000"
                      max="150000"
                      step="5000"
                      value={minSalary}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setMinSalary(val);

                        if (val > maxSalary) {
                          setMaxSalary(val);
                        }
                      }}
                    />
                  </div>

                  <div className="filter-field slider-filter-field">
                    <label>
                      Max Salary:{" "}
                      <strong>
                        {formatSalaryLabel(maxSalary)}
                      </strong>
                    </label>

                    <input
                      type="range"
                      min="30000"
                      max="150000"
                      step="5000"
                      value={maxSalary}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setMaxSalary(val);

                        if (val < minSalary) {
                          setMinSalary(val);
                        }
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="posting-results-header">
                <h2>Matching jobs</h2>

                <span>
                  {canShowPostings
                    ? filteredAvailableJobs.length
                    : 0}{" "}
                  results
                </span>
              </div>

              <div className="posting-results">
                {canShowPostings &&
                  filteredAvailableJobs.map((job) => (
                    <JobPostingCard
                      key={job.job_id}
                      job={job}
                    />
                  ))}

                {/* JH-021 PR review fix:
                    Distinguish incompatible saved preferences
                    from empty results caused by local filters.
                    Developed with assistance from ChatGPT (OpenAI). */}
                {canShowPostings &&
                  filteredAvailableJobs.length === 0 && (
                    <p className="postings-empty">
                      {user && noCombinedMatches
                        ? "No current postings match all your saved preferences."
                        : "No matching jobs. Try changing your search or filters."}

                      {user && savedSearchPreferences && (
                        <>
                          {" "}Your saved preferences will
                          remain in effect.
                        </>
                      )}
                    </p>
                  )}
              </div>
            </section>
          </section>
        ) : activePage === "Dashboard" ||
          activePage === "Applied Jobs" ? (
          <>
            <section className="page-heading">
              <div>
                <p className="eyebrow">
                  YOUR CAREER WORKSPACE
                </p>

                <h1>
                  {activePage === "Dashboard"
                    ? "Dashboard"
                    : "Applied Jobs"}
                </h1>

                <p className="page-description">
                  Keep track of your applications and next steps.
                </p>
              </div>
            </section>

            {activePage === "Dashboard" && user && trackingError && (
              <p className="auth-status" role="alert">
                {trackingError}
              </p>
            )}

            {activePage === "Dashboard" && (
              <RecommendedJobs
                signedIn={Boolean(user)}
                authLoading={authLoading}
                onGoToProfile={() => navigate("Profile")}
                onViewJob={setDetailsJobId}
                tracking={tracking}
                onUpdateTracking={updateTracking}
              />
            )}

            <section className="jobs-panel">
              <div className="panel-header">
                <div>
                  <h2>
                    {activePage === "Dashboard"
                      ? "Recent Applications"
                      : "All Applications"}
                  </h2>

                  <p>
                    Review and update your job search progress.
                  </p>
                </div>

                {user && (
                  <span className="results-count">
                    {filteredJobs.length} jobs
                  </span>
                )}
              </div>

              {authLoading ? (
                <p className="empty-state" role="status">
                  Checking your session...
                </p>
              ) : !user ? (
                <p className="empty-state">
                  Sign in to see the jobs you've applied to.
                </p>
              ) : trackingLoading ? (
                <p className="empty-state" role="status">
                  Loading your applied jobs...
                </p>
              ) : trackingError ? (
                <p className="profile-form-error" role="alert">
                  {trackingError}
                </p>
              ) : applications.length === 0 ? (
                <p className="empty-state" role="status">
                  No applied jobs yet
                </p>
              ) : (
              <>
              <div className="table-toolbar">
                <div className="search-box">
                  <Search size={18} />

                  <input
                    aria-label="Search jobs"
                    placeholder="Search company, title or location..."
                    value={search}
                    onChange={(e) =>
                      setSearch(e.target.value)
                    }
                  />
                </div>
              </div>

              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Company / Role</th>
                      <th>Location</th>
                      <th>Applied Date</th>
                      <th>Status</th>
                      <th aria-label="View details" />
                    </tr>
                  </thead>

                  <tbody>
                    {filteredJobs.map((job) => (
                      <JobApplicationRow
                        key={job.id}
                        job={job}
                        onSelect={() => setDetailsJobId(job.id)}
                      />
                    ))}

                    {filteredJobs.length === 0 && (
                      <tr>
                        <td
                          colSpan="5"
                          className="empty-state"
                        >
                          No applications match your search.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <p className="adzuna-attribution">
                Jobs by{" "}
                <a href="https://www.adzuna.com" target="_blank" rel="noreferrer">
                  The Adzuna API
                </a>
              </p>
              </>
              )}
            </section>
          </>
        ) : (
          <section className="placeholder-page">
            <div className="placeholder-icon">
              <UserRound size={28} />
            </div>

            <p className="eyebrow">
              ACCOUNT SETTINGS
            </p>

            <h1>Profile</h1>

            <p>
              Manage your profile and job search preferences.
            </p>

            {user && (
              <>
                <ProfileForm />
                <SearchPreferencesForm />
              </>
            )}
          </section>
        )}
      </main>

      {loginOpen && (
        <LoginForm
          notice={loginNotice}
          onClose={() => {
            setLoginOpen(false);
            setLoginNotice("");
            setReturnPage(null);
          }}
          onLogin={(currentUser) => {
            setUser(currentUser);
            setLoginOpen(false);
            setLoginNotice("");
            setAuthMessage("");
            setActivePage(
              returnPage || DEFAULT_PRIVATE_PAGE
            );
            setReturnPage(null);
          }}
        />
      )}
    </div>
  );
}
