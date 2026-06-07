import { describe, it, expect, vi, beforeEach } from "vitest";
import { CalendarAdapter } from "../src/google/calendar.js";
import type { OAuth2Client } from "google-auth-library";

const mockCalendarListList = vi.fn();
const mockEventsList = vi.fn();
const mockEventsGet = vi.fn();
const mockEventsInsert = vi.fn();
const mockEventsPatch = vi.fn();
const mockEventsUpdate = vi.fn();
const mockFreebusyQuery = vi.fn();

vi.mock("googleapis", () => ({
  google: {
    calendar: vi.fn(() => ({
      calendarList: { list: mockCalendarListList },
      events: {
        list: mockEventsList,
        get: mockEventsGet,
        insert: mockEventsInsert,
        patch: mockEventsPatch,
        update: mockEventsUpdate,
      },
      freebusy: { query: mockFreebusyQuery },
    })),
  },
}));

const fakeAuth = {} as OAuth2Client;

const FAKE_EVENT = {
  id: "ev1",
  summary: "Team meeting",
  start: { dateTime: "2026-06-10T10:00:00Z", timeZone: "UTC" },
  end: { dateTime: "2026-06-10T11:00:00Z", timeZone: "UTC" },
  attendees: [{ email: "alice@example.com", self: true, responseStatus: "accepted" }],
  status: "confirmed",
};

describe("CalendarAdapter.listCalendars", () => {
  beforeEach(() => vi.clearAllMocks());

  it("maps calendar list items", async () => {
    mockCalendarListList.mockResolvedValue({
      data: {
        items: [{ id: "primary", summary: "My Calendar", primary: true, timeZone: "UTC" }],
      },
    });
    const adapter = new CalendarAdapter(fakeAuth);
    const result = await adapter.listCalendars();
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: "primary", summary: "My Calendar", primary: true });
  });

  it("returns empty array when no calendars", async () => {
    mockCalendarListList.mockResolvedValue({ data: {} });
    const adapter = new CalendarAdapter(fakeAuth);
    expect(await adapter.listCalendars()).toEqual([]);
  });
});

describe("CalendarAdapter.listEvents", () => {
  beforeEach(() => vi.clearAllMocks());

  it("maps events and includes calendarId", async () => {
    mockEventsList.mockResolvedValue({ data: { items: [FAKE_EVENT] } });
    const adapter = new CalendarAdapter(fakeAuth);
    const results = await adapter.listEvents("primary");
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("ev1");
    expect(results[0].calendarId).toBe("primary");
  });

  it("passes timeMin/timeMax/query to the API", async () => {
    mockEventsList.mockResolvedValue({ data: {} });
    const adapter = new CalendarAdapter(fakeAuth);
    await adapter.listEvents("primary", {
      timeMin: "2026-01-01T00:00:00Z",
      timeMax: "2026-12-31T23:59:59Z",
      query: "meeting",
    });
    expect(mockEventsList).toHaveBeenCalledWith(
      expect.objectContaining({
        timeMin: "2026-01-01T00:00:00Z",
        timeMax: "2026-12-31T23:59:59Z",
        q: "meeting",
      }),
    );
  });
});

describe("CalendarAdapter.getEvent", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fetches and maps a single event", async () => {
    mockEventsGet.mockResolvedValue({ data: FAKE_EVENT });
    const adapter = new CalendarAdapter(fakeAuth);
    const event = await adapter.getEvent("primary", "ev1");
    expect(event.id).toBe("ev1");
    expect(event.summary).toBe("Team meeting");
    expect(event.attendees?.[0].email).toBe("alice@example.com");
  });
});

describe("CalendarAdapter.createEvent", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls events.insert with the correct body", async () => {
    mockEventsInsert.mockResolvedValue({ data: { ...FAKE_EVENT, id: "new1" } });
    const adapter = new CalendarAdapter(fakeAuth);
    const result = await adapter.createEvent({
      calendarId: "primary",
      summary: "New meeting",
      start: { dateTime: "2026-06-10T10:00:00Z" },
      end: { dateTime: "2026-06-10T11:00:00Z" },
    });
    expect(result.id).toBe("new1");
    expect(mockEventsInsert).toHaveBeenCalledWith(
      expect.objectContaining({ calendarId: "primary" }),
    );
  });
});

describe("CalendarAdapter.updateEvent", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls events.patch with the correct fields", async () => {
    mockEventsPatch.mockResolvedValue({ data: { ...FAKE_EVENT, summary: "Updated" } });
    const adapter = new CalendarAdapter(fakeAuth);
    const result = await adapter.updateEvent({
      calendarId: "primary",
      eventId: "ev1",
      summary: "Updated",
    });
    expect(result.summary).toBe("Updated");
    expect(mockEventsPatch).toHaveBeenCalledWith(
      expect.objectContaining({ calendarId: "primary", eventId: "ev1" }),
    );
  });
});

describe("CalendarAdapter.respondToEvent", () => {
  beforeEach(() => vi.clearAllMocks());

  it("updates the self attendee response status with If-Match protection", async () => {
    mockEventsGet.mockResolvedValue({ data: { ...FAKE_EVENT, etag: '"etag-1"' } });
    mockEventsUpdate.mockResolvedValue({ data: FAKE_EVENT });
    const adapter = new CalendarAdapter(fakeAuth);
    await adapter.respondToEvent({
      calendarId: "primary",
      eventId: "ev1",
      responseStatus: "declined",
    });
    const updateCall = mockEventsUpdate.mock.calls[0][0];
    const selfAttendee = updateCall.requestBody.attendees.find((a: { self?: boolean }) => a.self);
    expect(selfAttendee?.responseStatus).toBe("declined");
    expect(mockEventsUpdate.mock.calls[0][1]).toEqual({
      headers: { "If-Match": '"etag-1"' },
    });
  });
});

describe("CalendarAdapter.suggestTime", () => {
  beforeEach(() => vi.clearAllMocks());

  it("finds a slot before the first busy period", async () => {
    mockFreebusyQuery.mockResolvedValue({
      data: {
        calendars: {
          primary: {
            busy: [{ start: "2026-06-10T11:00:00Z", end: "2026-06-10T12:00:00Z" }],
          },
        },
      },
    });
    const adapter = new CalendarAdapter(fakeAuth);
    const result = await adapter.suggestTime({
      calendarIds: ["primary"],
      durationMinutes: 30,
      rangeStart: "2026-06-10T09:00:00Z",
      rangeEnd: "2026-06-10T17:00:00Z",
    });
    expect(result.suggested).toBeDefined();
    expect(result.suggested?.start).toBe("2026-06-10T09:00:00.000Z");
  });

  it("finds a slot after a busy period", async () => {
    mockFreebusyQuery.mockResolvedValue({
      data: {
        calendars: {
          primary: {
            busy: [{ start: "2026-06-10T09:00:00Z", end: "2026-06-10T12:00:00Z" }],
          },
        },
      },
    });
    const adapter = new CalendarAdapter(fakeAuth);
    const result = await adapter.suggestTime({
      calendarIds: ["primary"],
      durationMinutes: 30,
      rangeStart: "2026-06-10T09:00:00Z",
      rangeEnd: "2026-06-10T17:00:00Z",
    });
    expect(result.suggested).toBeDefined();
    expect(result.suggested?.start).toBe("2026-06-10T12:00:00.000Z");
  });

  it("returns no suggestion when fully booked", async () => {
    mockFreebusyQuery.mockResolvedValue({
      data: {
        calendars: {
          primary: {
            busy: [{ start: "2026-06-10T09:00:00Z", end: "2026-06-10T17:00:00Z" }],
          },
        },
      },
    });
    const adapter = new CalendarAdapter(fakeAuth);
    const result = await adapter.suggestTime({
      calendarIds: ["primary"],
      durationMinutes: 60,
      rangeStart: "2026-06-10T09:00:00Z",
      rangeEnd: "2026-06-10T17:00:00Z",
    });
    expect(result.suggested).toBeUndefined();
    expect(result.message).toContain("No available slot");
  });
});
