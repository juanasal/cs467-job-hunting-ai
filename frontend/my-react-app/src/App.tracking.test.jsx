// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";

import App from "./App";

// JH-046 tracking buttons and Tracked Jobs page.
// apiFetch is replaced by a small fake backend that keeps tracking rows
// in memory, so re-rendering App acts like a page refresh.

const apiFetch = vi.fn();

vi.mock("./api", () => ({
  apiFetch: (...args) => apiFetch(...args),
  setUnauthorizedHandler: vi.fn(),
}));

function mockResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

const JOBS = {
  1: { job_id: 1, source: "adzuna", title: "Data Analyst", company: "Example Corp", location: "Portland, OR" },
  2: { job_id: 2, source: "adzuna", title: "Frontend Developer", company: "Acme", location: "Remote" },
};

let serverTracking;
let failUpdates;

function fakeBackend(path, options = {}) {
  const method = options.method || "GET";

  if (path === "/api/tracking") {
    return mockResponse({
      tracking: Object.entries(serverTracking).map(([jobId, status]) => ({
        user_id: 1,
        job_id: Number(jobId),
        status,
        updated_at: "2026-11-28T12:00:00Z",
      })),
    });
  }

  if (path.startsWith("/api/tracking/")) {
    const jobId = Number(path.split("/").pop());
    if (failUpdates) return mockResponse({ detail: "Server error" }, 500);

    if (method === "PUT") {
      serverTracking[jobId] = JSON.parse(options.body).status;
      return mockResponse({
        job_id: jobId,
        status: serverTracking[jobId],
        updated_at: "2026-11-29T12:00:00Z",
      });
    }
    if (method === "DELETE") {
      delete serverTracking[jobId];
      return mockResponse(null, 204);
    }
  }

  if (path === "/api/recommendations") {
    // Like the backend, dismissed jobs are left out of the feed.
    return mockResponse({
      recommendations: Object.values(JOBS)
        .filter((job) => serverTracking[job.job_id] !== "dismissed")
        .map((job) => ({ job, match: { match_score: 80 } })),
    });
  }

  if (path.startsWith("/api/jobs/")) {
    const job = JOBS[Number(path.split("/").pop())];
    return job ? mockResponse({ job, match: null }) : mockResponse({}, 404);
  }

  return mockResponse({}, 404);
}

function trackingCalls() {
  return apiFetch.mock.calls.filter(([path]) => path.startsWith("/api/tracking/"));
}

async function renderSignedIn() {
  render(<App />);
  await screen.findByText("test@example.com");
}

function card(title) {
  return screen.getByRole("group", { name: `Track ${title}` });
}

beforeEach(() => {
  vi.clearAllMocks();
  serverTracking = {};
  failUpdates = false;
  apiFetch.mockImplementation(async (...args) => fakeBackend(...args));

  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(mockResponse({ user: { id: 1, email: "test@example.com" } }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("JH-046 tracking buttons", () => {
  it("saves a job through the API and keeps it after a refresh", async () => {
    const user = userEvent.setup();
    await renderSignedIn();

    await screen.findByRole("group", { name: "Track Data Analyst" });
    await user.click(within(card("Data Analyst")).getByRole("button", { name: "Save" }));

    expect(
      await within(card("Data Analyst")).findByRole("button", { name: "Saved" })
    ).toHaveAttribute("aria-pressed", "true");
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/tracking/1",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ status: "saved" }) })
    );

    // Refresh: the status is loaded again from GET /api/tracking.
    cleanup();
    await renderSignedIn();

    expect(
      await screen.findByRole("button", { name: "Saved" })
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the same status on the dashboard and the details page", async () => {
    const user = userEvent.setup();
    await renderSignedIn();

    await screen.findByRole("group", { name: "Track Data Analyst" });
    await user.click(within(card("Data Analyst")).getByRole("button", { name: "Save" }));
    await within(card("Data Analyst")).findByRole("button", { name: "Saved" });

    await user.click(screen.getByRole("button", { name: "View details for Data Analyst" }));
    await screen.findByRole("heading", { name: "Data Analyst" });

    expect(
      within(card("Data Analyst")).getByRole("button", { name: "Saved" })
    ).toHaveAttribute("aria-pressed", "true");

    // Change it on the details page, then check the dashboard card.
    await user.click(within(card("Data Analyst")).getByRole("button", { name: "Mark applied" }));
    await within(card("Data Analyst")).findByRole("button", { name: "Applied" });
    await user.click(screen.getByRole("button", { name: "Back to dashboard" }));

    expect(
      await within(
        await screen.findByRole("group", { name: "Track Data Analyst" })
      ).findByRole("button", { name: "Applied" })
    ).toHaveAttribute("aria-pressed", "true");
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/tracking/1",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ status: "applied" }) })
    );
  });

  it("shows an error and does not mark the job when the update fails", async () => {
    const user = userEvent.setup();
    failUpdates = true;
    await renderSignedIn();

    await screen.findByRole("group", { name: "Track Data Analyst" });
    await user.click(within(card("Data Analyst")).getByRole("button", { name: "Dismiss" }));

    expect(await within(card("Data Analyst")).findByRole("alert")).toHaveTextContent(
      "We couldn't update this job"
    );
    // The card is still shown and nothing is marked.
    expect(within(card("Data Analyst")).getByRole("button", { name: "Dismiss" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(within(card("Data Analyst")).queryByRole("button", { name: "Dismissed" })).toBeNull();
  });

  it("lets a dismissed job be found and restored", async () => {
    const user = userEvent.setup();
    await renderSignedIn();

    await screen.findByRole("group", { name: "Track Data Analyst" });
    await user.click(within(card("Data Analyst")).getByRole("button", { name: "Dismiss" }));

    // Dismissed jobs leave the dashboard.
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Track Data Analyst" })).toBeNull()
    );

    await user.click(screen.getByRole("button", { name: "Tracked Jobs" }));
    await user.click(screen.getByRole("button", { name: "Dismissed" }));

    const dismissed = await screen.findByRole("group", { name: "Track Data Analyst" });
    await user.click(within(dismissed).getByRole("button", { name: "Restore" }));

    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Track Data Analyst" })).toBeNull()
    );
    expect(screen.getByText("No dismissed jobs yet.")).toBeInTheDocument();
    expect(trackingCalls().at(-1)).toEqual([
      "/api/tracking/1",
      expect.objectContaining({ method: "DELETE" }),
    ]);

    // The restored job is back in the recommendations.
    await user.click(screen.getByRole("button", { name: "Dashboard" }));
    expect(await screen.findByRole("group", { name: "Track Data Analyst" })).toBeInTheDocument();
  });

  it("lists saved and applied jobs on their tabs", async () => {
    serverTracking = { 1: "saved", 2: "applied" };
    const user = userEvent.setup();
    await renderSignedIn();

    await user.click(screen.getByRole("button", { name: "Tracked Jobs" }));

    expect(await screen.findByRole("heading", { name: "Data Analyst" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Frontend Developer" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Applied" }));

    expect(await screen.findByRole("heading", { name: "Frontend Developer" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Data Analyst" })).toBeNull();
  });
});

describe("applications table", () => {
  function table() {
    return screen.getByRole("table");
  }

  it("lists applied jobs from the tracking API with their applied date", async () => {
    serverTracking = { 1: "applied", 2: "saved" };
    await renderSignedIn();

    expect(await within(await screen.findByRole("table")).findByText("Example Corp")).toBeInTheDocument();
    expect(within(table()).getByText("Data Analyst")).toBeInTheDocument();
    expect(within(table()).getByText("Portland, OR")).toBeInTheDocument();
    expect(within(table()).getByText("Nov 28, 2026")).toBeInTheDocument();
    expect(within(table()).getByText("Applied")).toBeInTheDocument();
    // Saved jobs are not applications.
    expect(within(table()).queryByText("Acme")).toBeNull();

    // No fake stat cards or status filter.
    expect(screen.queryByText("Total Applications")).toBeNull();
    expect(screen.queryByLabelText("Filter by status")).toBeNull();
  });

  it("adds a job marked applied and opens its details page from Applied Jobs", async () => {
    const user = userEvent.setup();
    await renderSignedIn();

    expect(await screen.findByText("No applied jobs yet")).toBeInTheDocument();

    await screen.findByRole("group", { name: "Track Data Analyst" });
    await user.click(within(card("Data Analyst")).getByRole("button", { name: "Mark applied" }));

    expect(await within(await screen.findByRole("table")).findByText("Example Corp")).toBeInTheDocument();
    expect(within(table()).getByText("Nov 29, 2026")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Applied Jobs" }));
    expect(screen.getByRole("heading", { name: "All Applications" })).toBeInTheDocument();

    await user.click(within(table()).getByRole("button", { name: "View Example Corp application" }));
    expect(await screen.findByRole("heading", { name: "Job Details" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("filters applied jobs with the search box", async () => {
    serverTracking = { 1: "applied", 2: "applied" };
    const user = userEvent.setup();
    await renderSignedIn();

    await within(await screen.findByRole("table")).findByText("Acme");
    await within(table()).findByText("Example Corp");

    await user.type(screen.getByLabelText("Search jobs"), "acme");

    expect(within(table()).getByText("Acme")).toBeInTheDocument();
    expect(within(table()).queryByText("Example Corp")).toBeNull();
  });

  it("asks signed-out users to sign in and has no track button on job postings", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockResponse({}, 401)));
    const user = userEvent.setup();
    render(<App />);

    expect(
      await screen.findByText("Sign in to see the jobs you've applied to.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Job Postings" }));
    expect(screen.queryByRole("button", { name: "Track application" })).toBeNull();
  });
});
