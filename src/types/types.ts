// Gmail DTOs

export interface EmailAddress {
  name?: string;
  address: string;
}

interface MessagePart {
  mimeType: string;
  body?: string;
}

interface ThreadMessage {
  id: string;
  snippet: string;
  internalDate: number;
  from?: EmailAddress;
  to: EmailAddress[];
  subject?: string;
  parts: MessagePart[];
}

export interface Thread {
  id: string;
  snippet: string;
  messages: ThreadMessage[];
}

export interface ThreadSummary {
  id: string;
  snippet: string;
}

export interface Draft {
  id: string;
  message: {
    id?: string;
    snippet?: string;
    internalDate?: number;
    to: EmailAddress[];
    from?: EmailAddress;
    subject?: string;
  };
}

export interface DraftSummary {
  id: string;
  snippet?: string;
  internalDate?: number;
}

export interface CreateDraftInput {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  mimeType?: "text/plain" | "text/html";
  threadId?: string;
  inReplyTo?: string;
  references?: string[];
}

// Calendar DTOs

export interface Calendar {
  id: string;
  summary: string;
  description?: string;
  primary?: boolean;
  timeZone?: string;
}

interface EventAttendee {
  email: string;
  displayName?: string;
  responseStatus?: "accepted" | "declined" | "tentative" | "needsAction";
  self?: boolean;
}

export interface EventDateTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

export interface CalendarEvent {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  start: EventDateTime;
  end: EventDateTime;
  attendees?: EventAttendee[];
  status?: string;
  htmlLink?: string;
  calendarId: string;
}

export interface CreateEventInput {
  calendarId: string;
  summary: string;
  description?: string;
  location?: string;
  start: EventDateTime;
  end: EventDateTime;
  attendees?: { email: string }[];
}

export interface UpdateEventInput {
  calendarId: string;
  eventId: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: EventDateTime;
  end?: EventDateTime;
  attendees?: { email: string }[];
}

export interface RespondToEventInput {
  calendarId: string;
  eventId: string;
  responseStatus: "accepted" | "declined" | "tentative";
}

interface FreeBusySlot {
  start: string;
  end: string;
}

export interface SuggestTimeInput {
  calendarIds: string[];
  durationMinutes: number;
  rangeStart: string;
  rangeEnd: string;
  timeZone?: string;
}

export interface SuggestTimeResult {
  suggested?: FreeBusySlot;
  message: string;
}
