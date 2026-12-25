# DMV Shuffle Circle Digest: Design

Date: 2026-12-25
Status: Approved by owner 2026-12-25

## 1. Goal

When a post goes up on the `dmvshufflecircle` Instagram account:

1. It appears in a public app (web first, then iPhone and Android).
2. Any events it announces are added to the app's calendar automatically (only if that post actually announces
an event. If it does not announce an event, the post should still be added to the app and an email should still
be sent out, there will just not be associated with a date a time on the calendar)
3. Confirmed email subscribers receive one email about it.

The owner controls the Instagram account. Running costs should stay as close to $0 as possible.

### Success criteria

- A single new post is in the app within 15 minutes, and its email is sent within 45 minutes even if date reading fails. Several posts published together take about 10 minutes more each.
- No subscriber is emailed twice about the same post.
- On the test set (section 10), no wrong date or time is published without review, and at least 90% of events are read correctly without the owner's help.
- Every new post reaches the app and subscribers, whether or not it announces an event, unless it is deleted first.
- On the test set, no post without an event adds anything to the calendar.
- A repeat post never adds a duplicate event or changes the date and time already on the calendar.
- Tapping a calendar event opens the post that announced it, or the newest post about it if there are several.

### Not in version 1

User accounts, comments, likes, RSVPs, ticketing, push notifications, posting to Instagram, Instagram Stories, more than one Instagram account, and in-app video playback.

## 2. Stack

| Part | Choice |
|---|---|
| Language | TypeScript throughout |
| App | Expo (React Native) with Expo Router; one codebase for web, iOS and Android |
| Backend | One Cloudflare Worker: public API, scheduled jobs, and hosting for the web app |
| Database | Cloudflare D1 (SQLite) |
| Images | Cloudflare R2 |
| Date reading | Claude Haiku 5.5 (`claude-haiku-5-5`) through the official TypeScript SDK, with structured outputs |
| Email | Resend: broadcasts to subscribers, single emails for confirmations and owner alerts |
| Signup spam protection | Cloudflare Turnstile |

## 3. Structure

```
apps/app/          Expo app (web, iOS, Android)
apps/api/          Cloudflare Worker
  instagram/       Fetches posts, refreshes the token
  extraction/      Calls Claude, applies the publishing rules
  pipeline/        Moves each post through its stages
  email/           Broadcasts, confirmations, owner alerts
  routes/          Public API, review pages, signup pages
packages/shared/   Types and schemas used by both apps
evals/             Real posts with known events, plus the scoring script
scripts/           One-time import of older posts
```

The Instagram, extraction and email modules do not call each other. Only the pipeline connects them, so each can be tested alone.

## 4. Data

| Table | Holds |
|---|---|
| `posts` | Instagram ID, caption, caption hash, permalink, type, posted time, pipeline stage, event result (`pending`, `has_events`, `no_event`, `failed`), attempt count, broadcast ID, hidden flag |
| `post_media` | Post, position, R2 key, dimensions |
| `events` | Title, local date, local start and end time (may be empty), time zone, UTC start, date and time as first read, venue, address, status (`published`, `needs_review`, `rejected`, `hidden`), review reason, edited-by-owner flag |
| `event_posts` | Links events to posts; one event can have several posts |
| `pending_signups` | Email, hashed token, expiry (48 hours) |
| `settings` | Encrypted Instagram token and its expiry, last successful check |

Confirmed subscribers are stored in Resend, not in D1. Dates are stored as local values in `America/New_York`, with UTC computed from them, so daylight saving changes are handled correctly.

## 5. Processing a post

A job runs every 10 minutes. It fetches recent posts, saves any that are new, and advances one unfinished post as far as it can. Each stage is saved on completion, so an interrupted run resumes where it stopped.

`discovered` -> `media_saved` -> `extracted` -> `emailed` (finished)

- **Overlapping runs:** a run claims a post with a short, expiring lock in D1 before working on it.
- **Media:** images are copied to R2. For videos and reels, only the cover image is saved, and the app links to Instagram for playback.
- **Visibility:** a post appears in the feed once its media is saved. It does not wait for Claude or email.
- **Posts without an event:** these go through the same stages and are emailed as usual. The `extracted` stage records `no_event`, and nothing is added to the calendar.
- **Several posts at once:** one is processed per run, starting with the one that has waited longest since its last attempt, so a failing post cannot block the others.

### Daily job

- Refreshes the Instagram token when fewer than 30 days remain.
- Rechecks the 50 most recent posts. If a caption has changed, events are read again, but no second email is sent. Section 9 covers what happens to the calendar.
- Hides a post after it is missing from Instagram on two daily checks in a row, along with events linked only to that post.
- Deletes expired signups.

### Older posts

A script run once from the owner's computer imports existing posts and marks them `emailed` without sending anything. Unclear events that have already passed are skipped instead of sent for review.

## 6. Reading events

Claude receives the caption, the images (as R2 URLs), the posted time and the time zone. It first decides whether the post announces an upcoming event, then returns zero or more events, each with a title, date, times, venue, address, the exact text supporting the date, and flags for recurring, multi-day, cancelled or rescheduled events.

Captions and images are treated as data. Claude has no tools here, so text in a post cannot trigger any action.

### Posts without an event

Recaps, class clips, general announcements and similar posts are recorded as `no_event`. They create no calendar entry, review request or owner alert. A date mentioned for another reason, such as a recap of a past event, does not make a post an event.

If it is unclear whether a post announces an event, it is treated as a possible event and goes to review. A failed reading is recorded as `failed`, never as `no_event`, so real events are not lost silently.

### Publishing rules

These apply only to posts that announce, or may announce, an event. Code, not Claude's own confidence, decides what is published. An event goes to review if any of these is true:

- It is unclear whether the post announces an event.
- The date is missing, relative without a clear anchor, or conflicts between image and caption.
- A stated weekday does not match the date.
- The date is before the post was published, or more than 12 months after it.
- The post describes a recurring, multi-day, cancelled or rescheduled event.
- Section 9 sends it to review.

Otherwise it is published. If no year is stated, the next occurrence after the posted date is used. A clear date without a time is published as "Time TBA".

### Review

The owner gets an email showing the post, what Claude read and why it was flagged. A private link opens a page to edit, approve or reject the event, to mark the post as not an event, or to enter several dates for a recurring or multi-day one. Links expire after 14 days. Opening a link changes nothing; only pressing a button does, because email scanners often open links automatically.

## 7. Email

### Subscribing

1. A visitor enters an address and passes the Turnstile check.
2. They receive a confirmation link, valid for 48 hours.
3. Pressing the button on that page adds them to the Resend audience.

The form gives the same response whether or not an address is already subscribed. Requests are limited per IP address and per email address.

### Post emails

Every new post is emailed, whether or not it announces an event. Each email contains the first image, caption, links to the app and Instagram, an unsubscribe link and the postal address. The rest depends on the post:

| Post | Event section in the email |
|---|---|
| Event published, or already on the calendar | Title, date, time and venue, as shown on the calendar |
| Event awaiting review | No date; says to see the post for details |
| No event | None, and no mention of a missing date |
| Date reading failed | None |

### Preventing duplicates

The Resend broadcast is created first and its ID saved, then it is sent. If the result of a send is unknown, the job checks that broadcast's status before trying again. If the status cannot be determined, it alerts the owner instead of resending.

## 8. App and API

### Screens

- **Feed:** newest first, loading more on scroll, with the signup form at the top.
- **Calendar:** a month grid with an upcoming-events list below.
- **Post detail:** opened from either page, with all images, the caption, any linked events and a link to Instagram. Posts without an event show no event section.
- **Supporting web pages:** signup confirmation, event review and privacy policy.

Feed and Calendar are the only two main tabs. Each screen has loading, empty and error states. The last loaded data stays available offline.

### Public API

| Route | Purpose |
|---|---|
| `GET /api/posts?cursor=` | Feed page |
| `GET /api/posts/:id` | One post with its media and events; the event list may be empty |
| `GET /api/events?from=&to=` | Published events in a date range |
| `POST /api/subscribe` | Start a signup |
| `GET`, `POST /subscribe/confirm` | Show, then complete, confirmation |
| `GET`, `POST /review/:token` | Show, then apply, an event review |

### Phone releases

The store versions add "Add to my calendar" and local event reminders. Both work on the device, with no push server. They make the app more useful and strengthen the case for Apple's minimum functionality rule, but approval is not guaranteed.

## 9. Edge cases

**Main rule:** no automatic step changes a date or time already on the calendar. Only the owner can do that, through a review. The one addition allowed is filling in a time that is still "Time TBA". Deleting every post about an event does remove that event, as described under "Edited and deleted posts".

In every case below, the post still appears in the feed and is emailed as usual unless the table says otherwise.

### Posts about an event already on the calendar

| Case | What happens |
|---|---|
| A post refers to a date and time for an event that already exists on the calendar | No change to the calendar date and time slot, and no duplicate. The post is linked to the event, and tapping the event opens the newest linked post |
| Same date and time, but a different venue is stated | Review: it may be a separate event or a venue change |
| Same date, but a different time | Review: it may be a second event or a new time |
| Same date, no time given | Linked to the existing event if it is the only one that day and the venue does not conflict; otherwise review |
| The existing event is "Time TBA" and the post gives a time | The time is filled in if it is the only event that day, the venue does not conflict and the owner has not edited it; otherwise review |
| The post repeats an old date or time that the owner has since corrected | Review, so the old date is not added again as a new event |
| The matching event is still awaiting review | The post is linked to it, and no second review request is sent |
| The owner rejected the matching event earlier | Review |
| The post says an event is cancelled or rescheduled | Review; the calendar stays as it is until the owner decides |

### Dates and times

| Case | What happens |
|---|---|
| "Tonight", "tomorrow" or "this Saturday" | Worked out from the time the post was published, in Eastern time |
| The event runs past midnight, such as 9 PM to 2 AM | One event on the starting date, ending the next day |
| The event lasts several days, or repeats | Review; the owner enters each date |
| The post states a time zone other than Eastern | Review |

### Posts

| Case | What happens |
|---|---|
| The same event appears in both the image and caption, or on several images | One event |
| One post has several events and only some are clear | Clear events are published and shown in the email; the rest go to review |
| The post has no caption | Events are read from the images alone |
| The date appears only inside a video | Not detected. The date must be in the caption or cover image |

### Edited and deleted posts

| Case | What happens |
|---|---|
| An edited caption adds an event | Added under the usual rules; no second email |
| An edited caption changes the event's date, time or venue | Review; the calendar stays as it is until the owner decides |
| An edited caption no longer announces its event | Review; the event stays `published` until the owner decides |
| A post is deleted before its email is sent | No email is sent. The job checks that the post still exists just before sending |
| A post is deleted after its email was sent | Hidden by the daily job, along with any event linked only to it. Links from the email show "This post is no longer available" |
| A deleted post shared its event with other posts | The event stays and opens the newest remaining post |

### Reviews

| Case | What happens |
|---|---|
| A review link expires unanswered | One reminder with a new link, unless the event date has passed. Nothing changes on the calendar without an answer |

## 10. Failures and testing

| Failure | Response |
|---|---|
| Instagram unavailable | Try again next run; alert the owner after 6 hours |
| Token refresh fails | Retry daily and alert the owner each time |
| Claude fails or returns unusable output | Three attempts, then alert the owner and send the email without event details |
| Resend fails | Retry on later runs under the duplicate rules above |
| Post has no event | Not a failure: no retry or alert, and the email is sent as usual |
| A post is stuck for 2 hours | Alert the owner |

Repeated alerts for the same problem are limited to one a day.

### Automated tests

- Unit tests for publishing rules, posts without events, year inference, daylight saving, stage changes and every case in section 9 that is decided by code.
- Integration tests for the pipeline using a local D1 and simulated Instagram, Claude and Resend, including interruptions at each stage.
- Integration test that a post without an event appears in the feed, is emailed once, and creates no calendar entry, review request or alert.
- Integration test that a repeat post leaves the event's date and time unchanged, adds no duplicate, and is emailed once.
- End-to-end web test: open the calendar, tap an event, reach its post.

### Date-reading test set

At least 30 real posts, including at least 10 without events (some mentioning a date for another reason), posts with several events, image-only dates, recurring events, relative dates such as "tomorrow", and repeat posts about one event. The owner confirms the correct answers. Scoring counts false events (an event read from a post without one) and missed events separately. If Haiku misses the targets in section 1, first improve the prompt, then test Claude Sonnet 5.6. Thirty posts is a useful check, not proof, so review rates are also watched after launch.

## 11. Security and privacy

- API keys and the token encryption key are stored as Worker secrets, never in the repository or app.
- Confirmation and review tokens are random and stored only as hashes.
- Subscriber addresses are used only for these emails and never written to logs.
- The privacy policy explains what is collected and how to have it deleted.

## 12. Costs

| Item | Cost |
|---|---|
| Cloudflare | $0 on the free plan; $5/month if the limits are exceeded |
| Claude | Estimated under $1/month |
| Resend | $0 up to 1,000 contacts and 3 domains; next marketing plan $40/month |
| Domain | Typically $10-15/year |
| Apple Developer Program | $99/year, only at the phone release |
| Google Play | $25 once, only at the phone release |

Resend's free plan also limits single emails to 100 a day, which caps signup confirmations and owner alerts combined.

## 13. Assumptions to prove first

These are tested before the rest is built, because each could change the design:

1. **Instagram access:** the owner's posts, captions and images can be read without Meta's app review. Meta's documentation is unclear about captions with Instagram Login; if they are missing, use Facebook Login with a linked Facebook Page.
2. **Cloudflare free plan:** a full run fits within 10 ms of CPU time and 50 outgoing requests. If not, use the $5/month plan.
3. **Claude image access:** Claude can read images from their R2 URLs.
4. **Resend:** the free plan supports creating, sending and checking broadcasts through the API.

## 14. Agent workflow

- **`CLAUDE.md`:** project rules, commands, structure and the rules that must never be broken, such as no duplicate emails and no real sends from tests.
- **`backend` agent:** works in `apps/api` and `scripts`.
- **`app` agent:** works in `apps/app`.
- **`reviewer` agent:** read-only; checks changes against this spec and the tests.
- **`/check` command:** type checks, linting and tests.
- **`/eval` command:** runs the date-reading test set. It makes paid API calls, so it runs only when asked.

Changes to `packages/shared` are made first, by the main session. The backend and app agents can then work in parallel without editing the same files. Deployments, real emails and store submissions always need the owner's approval.

## 15. Build order

Each phase gets its own implementation plan.

1. **Foundation:** repository, agent workflow and the four checks in section 13.
2. **Import and date reading:** pipeline, test set, review pages and older posts.
3. **Web app:** feed, calendar, post detail and public launch.
4. **Subscriber emails:** signup, confirmation and broadcasts.
5. **Phone apps:** device features, testing and store submissions.

Until phase 4 is live, posts finish at `extracted`. Turning email on marks all existing posts `emailed`, so subscribers do not receive a backlog.

## 16. What the owner provides

- **Phase 1:** a Business or Creator Instagram account, plus Meta developer, Cloudflare, Anthropic Console and Resend accounts.
- **Phase 2:** an email address for alerts, and confirmed answers for the test set.
- **Phase 3:** a domain, app name, logo and colors.
- **Phase 4:** a postal address for email footers; a PO box is fine.
- **Phase 5:** Apple and Google developer accounts, and 12 Android testers for 14 days if using a new personal Google account.
